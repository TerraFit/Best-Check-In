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
  const businessStatus = String(business.status || '').toLowerCase();
  const isApplicationPending = ['pending', 'pending_approval', 'pending_review'].includes(businessStatus) ||
    ['pending', 'pending_approval', 'pending_review'].includes(status);
  const isNotApproved = businessStatus !== 'approved';
  let allowed = true;

  // Pending applicants may use the dashboard/account and billing surfaces,
  // but cannot invoke operational APIs before administrator approval.
  if (isNotApproved || isApplicationPending) {
    allowed = RESTRICTED_ALLOWED.has(capability);
  } else if (status === 'checkin_only' || status === 'past_due') {
    allowed = GRACE_ALLOWED.has(capability);
  } else if (status === 'restricted') {
    allowed = RESTRICTED_ALLOWED.has(capability);
  }

  if (allowed) return null;
  return {
    statusCode: 403,
    body: {
      error: isApplicationPending
        ? 'Operational access is unavailable until the application has been approved.'
        : status === 'restricted'
          ? 'The 30-day recovery period has ended. This operation is paused until billing is restored.'
          : 'This operation is unavailable during the 30-day restricted-access period.',
      code: isApplicationPending ? 'APPLICATION_PENDING' : 'SUBSCRIPTION_RESTRICTED',
      subscriptionStatus: status,
      paymentGraceEndsAt: business.payment_grace_ends_at || null,
    },
  };
}
