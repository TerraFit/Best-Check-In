import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://unit-test.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'test';

const { assertSubscriptionAccess } = await import('../lib/subscriptionAccess.js');

function withBusiness(business) {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    text: async () => JSON.stringify([business]),
  });
  return () => { global.fetch = originalFetch; };
}

test('pending applicant cannot invoke housekeeping operations before approval', async () => {
  const restore = withBusiness({
    id: 'business-1',
    status: 'pending',
    subscription_status: 'pending_approval',
  });
  try {
    const result = await assertSubscriptionAccess('business-1', 'housekeeping');
    assert.equal(result.statusCode, 403);
    assert.equal(result.body.code, 'APPLICATION_PENDING');
  } finally {
    restore();
  }
});

test('pending applicant can still access the dashboard overview', async () => {
  const restore = withBusiness({
    id: 'business-1',
    status: 'pending',
    subscription_status: 'pending_approval',
  });
  try {
    assert.equal(await assertSubscriptionAccess('business-1', 'overview'), null);
  } finally {
    restore();
  }
});

test('pending applicant can still access billing and account surfaces', async () => {
  const restore = withBusiness({
    id: 'business-1',
    status: 'pending',
    subscription_status: 'pending_approval',
  });
  try {
    assert.equal(await assertSubscriptionAccess('business-1', 'billing'), null);
    assert.equal(await assertSubscriptionAccess('business-1', 'account'), null);
  } finally {
    restore();
  }
});

test('approved business retains normal operational access while active', async () => {
  const restore = withBusiness({
    id: 'business-1',
    status: 'approved',
    subscription_status: 'active',
  });
  try {
    assert.equal(await assertSubscriptionAccess('business-1', 'housekeeping'), null);
  } finally {
    restore();
  }
});

test('approved business retains guest check-in during the 30-day recovery period', async () => {
  const restore = withBusiness({
    id: 'business-1',
    status: 'approved',
    subscription_status: 'checkin_only',
    payment_grace_ends_at: '2026-12-30T00:00:00.000Z',
  });
  try {
    assert.equal(await assertSubscriptionAccess('business-1', 'guest_checkin'), null);
    const denied = await assertSubscriptionAccess('business-1', 'housekeeping');
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.body.code, 'SUBSCRIPTION_RESTRICTED');
  } finally {
    restore();
  }
});

test('approved business cannot check in new guests after the 30-day recovery period', async () => {
  const restore = withBusiness({
    id: 'business-1',
    status: 'approved',
    subscription_status: 'restricted',
  });
  try {
    const denied = await assertSubscriptionAccess('business-1', 'guest_checkin');
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.body.code, 'SUBSCRIPTION_RESTRICTED');
    assert.equal(await assertSubscriptionAccess('business-1', 'overview'), null);
  } finally {
    restore();
  }
});

test('pending application cannot inherit guest check-in access from a recovery status', async () => {
  const restore = withBusiness({
    id: 'business-1',
    status: 'pending',
    subscription_status: 'checkin_only',
  });
  try {
    const denied = await assertSubscriptionAccess('business-1', 'guest_checkin');
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.body.code, 'APPLICATION_PENDING');
  } finally {
    restore();
  }
});
