import auth from './_auth.cjs';

const headers = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

function supabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error('Supabase server configuration is missing');
  return { url, key };
}

async function request(path, options = {}) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (!response.ok) throw new Error(`Supabase request failed (${response.status})`);
  return response;
}

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });

  const authentication = auth.authenticateRequest(event);
  if (!authentication.ok) return auth.authFailure(authentication, headers);
  const principal = authentication.principal;

  // Subscription cancellation is an account-owner action, not an employee
  // permission that can be delegated to staff.
  if (principal.actorType !== 'business' || principal.role !== 'business_owner') {
    return reply(403, { error: 'Only the business account owner can cancel the subscription.' });
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const requestedBusinessId = body.businessId;
    const tenant = auth.resolveTenant(principal, requestedBusinessId);
    if (!tenant.ok) return auth.authFailure(tenant, headers);

    const businesses = await (await request(
      `businesses?id=eq.${encodeURIComponent(tenant.businessId)}&select=id,status,subscription_status,auto_renew_enabled,subscription_cancelled_at,trial_end,payment_due_date,next_billing_date&limit=1`
    )).json();
    const business = businesses?.[0];
    if (!business) return reply(404, { error: 'Business not found' });
    if (!['approved', 'pending'].includes(String(business.status || '').toLowerCase())) {
      return reply(409, { error: 'Only an active or pending business subscription can be cancelled.' });
    }
    if (business.subscription_status === 'complimentary') return reply(409, { error: 'Complimentary access does not have an automatic subscription charge.' });

    if (business.auto_renew_enabled !== true || business.subscription_cancelled_at) {
      return reply(200, {
        success: true,
        alreadyCancelled: true,
        effectiveAt: business.trial_end || business.payment_due_date || business.next_billing_date || null,
        message: 'Automatic renewal is already disabled.',
      });
    }

    const now = new Date().toISOString();
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : null;
    const update = await request(
      `businesses?id=eq.${encodeURIComponent(tenant.businessId)}&auto_renew_enabled=eq.true`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          auto_renew_enabled: false,
          subscription_cancelled_at: now,
          subscription_cancellation_reason: reason || 'Cancelled by business owner',
          updated_at: now,
        }),
      },
    );
    const updated = await update.json().catch(() => []);
    if (!Array.isArray(updated) || updated.length !== 1) {
      return reply(409, { error: 'The subscription changed before cancellation could be recorded. Refresh and try again.' });
    }

    const pendingApplication = String(business.status || '').toLowerCase() === 'pending';
    const effectiveAt = pendingApplication
      ? now
      : ['checkin_only', 'past_due', 'restricted'].includes(String(business.subscription_status || '').toLowerCase())
        ? now
        : (business.subscription_status === 'trial' || business.subscription_status === 'trialing')
          ? business.trial_end
          : business.payment_due_date || business.next_billing_date || null;

    return reply(200, {
      success: true,
      cancelledAt: now,
      effectiveAt,
      message: pendingApplication
        ? 'Automatic renewal has been disabled for your pending application. No future subscription charge will be submitted. Your application remains under review. Contact FastCheckIn if you want to resume with fresh billing consent and card validation, or if you also want to withdraw the application. A payment already submitted to Peach may still complete.'
        : 'Automatic renewal has been cancelled. No future scheduled subscription charge will be submitted. A payment already submitted to Peach may still complete. Current access continues until the end of the current trial or paid period; the 30-day restricted-access period begins then.',
    });
  } catch (error) {
    console.error('[cancel-subscription] Error:', error?.message || error);
    return reply(500, { error: 'Could not cancel the subscription.' });
  }
};
