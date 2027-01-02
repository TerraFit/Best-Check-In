import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.SUPABASE_JWT_SECRET = 'approval-cancelled-consent-test-secret';
process.env.SUPABASE_URL = 'https://approval-test.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'service-test-key';
process.env.SUPER_ADMIN_JWT_ISSUER = 'fastcheckin';
process.env.SUPER_ADMIN_JWT_AUDIENCE = 'super-admin';

const { handler } = await import('../approve-business.js');

const superAdminToken = jwt.sign({
  sub: 'super-admin-test',
  role: 'super_admin',
  iss: 'fastcheckin',
  aud: 'super-admin'
}, process.env.SUPABASE_JWT_SECRET, { expiresIn: '5m' });

test('SuperAdmin approval is blocked when the applicant cancelled recurring billing', async () => {
  const originalFetch = global.fetch;
  let rpcCalled = false;
  global.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/rest/v1/businesses?')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{
          id: 'business-cancelled',
          trading_name: 'Test Lodge',
          email: 'owner@example.com',
          status: 'pending',
          registration_payment_status: 'verified',
          payment_mandate_id: 'mandate-test',
          auto_renew_enabled: false,
          subscription_cancelled_at: '2027-01-02T05:00:00.000Z'
        }]
      };
    }
    if (target.includes('/rpc/approve_business_if_review_clear')) rpcCalled = true;
    throw new Error('Unexpected request: ' + target);
  };

  try {
    const result = await handler({
      httpMethod: 'POST',
      headers: { authorization: 'Bearer ' + superAdminToken },
      body: JSON.stringify({ businessId: 'business-cancelled' })
    });
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 409);
    assert.match(body.error, /cancelled recurring billing/i);
    assert.equal(rpcCalled, false);
  } finally {
    global.fetch = originalFetch;
  }
});
