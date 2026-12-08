import { supabaseFetch } from './supabase-rest.js';

const GRACE_ALLOWED = new Set(['overview', 'guest_checkin', 'food_restriction_indicator', 'billing', 'account']);
const RESTRICTED_ALLOWED = new Set(['overview', 'billing', 'account']);

export async function assertSubscriptionAccess(businessId, capability) {
  if (!businessId || typeof businessId !== 'string') {
    return { statusCode: 400, body: { error: 'Business ID required', code: 'BUSINESS_ID_REQUIRED' } };
  }

  let business;
  try {
    const rows = await supabaseFetch(
      `businesses?id=eq.${encodeURIComponent(businessId)}&select=id,status,subscription_status,payment_grace_ends_at&limit=1`
    );
    business = rows?.[0] || null;
  } catch (error) {
    console.error('[subscription-access] Could not resolve subscription:', error?.message || error);
    return { statusCode: 503, body: { error: 'Subscription access could not be verified', code: 'SUBSCRIPTION_STATUS_UNAVAILABLE' } };
  }

  if (!business || String(business.id) !== String(businessId)) {
    return { statusCode: 404, body: { error: 'Business not found', code: 'BUSINESS_NOT_FOUND' } };
  }

  const status = String(business.subscription_status || '').toLowerCase();
  let allowed = true;
  if (status === 'checkin_only' || status === 'past_due') allowed = GRACE_ALLOWED.has(capability);
  if (status === 'restricted') allowed = RESTRICTED_ALLOWED.has(capability);

  if (allowed) return null;
  return {
    statusCode: 403,
    body: {
      error: status === 'restricted'
        ? 'The 60-day recovery period has ended. This operation is paused until billing is restored.'
        : 'This operation is unavailable during the 60-day restricted-access period.',
      code: 'SUBSCRIPTION_RESTRICTED',
      subscriptionStatus: status,
      paymentGraceEndsAt: business.payment_grace_ends_at || null,
    },
  };
}
