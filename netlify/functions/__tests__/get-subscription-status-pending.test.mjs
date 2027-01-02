import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.SUPABASE_URL = 'https://subscription-status-test.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'service-test-key';
process.env.SUPABASE_JWT_SECRET = 'subscription-status-test-secret';
process.env.FASTCHECKIN_JWT_ISSUER = 'fastcheckin';

const { handler } = await import('../get-subscription-status.js?pending-status-test');

const token = jwt.sign({
  sub: 'owner-1',
  role: 'authenticated',
  user_metadata: { business_id: 'business-1' }
}, process.env.SUPABASE_JWT_SECRET, { issuer: 'fastcheckin', expiresIn: '5m' });

const makeEvent = () => ({
  httpMethod: 'GET',
  headers: { authorization: 'Bearer ' + token },
  queryStringParameters: { businessId: 'business-1' }
});

async function withBusiness(business, run) {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/rest/v1/businesses?')) {
      return { ok: true, text: async () => JSON.stringify([business]) };
    }
    if (target.includes('/rest/v1/entitlements?')) {
      return { ok: true, text: async () => '[]' };
    }
    throw new Error('Unexpected request: ' + target);
  };
  try { await run(); } finally { global.fetch = originalFetch; }
}

test('pending applicants can cancel automatic renewal from Billing', async () => {
  await withBusiness({
    id: 'business-1',
    status: 'pending',
    subscription_tier: 'starter',
    current_plan: 'starter',
    subscription_status: 'pending_approval',
    billing_cycle: 'monthly',
    total_rooms: 5,
    auto_renew_enabled: true,
    subscription_cancelled_at: null
  }, async () => {
    const result = await handler(makeEvent());
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.applicationPending, true);
    assert.equal(body.canCancel, true);
    assert.match(body.message, /pending review/i);
  });
});

test('pending applicants who cancelled recurring billing cannot cancel twice or be approved', async () => {
  const cancelledAt = '2027-01-02T05:00:00.000Z';
  await withBusiness({
    id: 'business-1',
    status: 'pending',
    subscription_tier: 'starter',
    current_plan: 'starter',
    subscription_status: 'pending_approval',
    billing_cycle: 'monthly',
    total_rooms: 5,
    auto_renew_enabled: false,
    subscription_cancelled_at: cancelledAt
  }, async () => {
    const result = await handler(makeEvent());
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.applicationPending, true);
    assert.equal(body.canCancel, false);
    assert.equal(body.cancellationEffectiveAt, cancelledAt);
    assert.match(body.message, /fresh consent and card validation/i);
  });
});
