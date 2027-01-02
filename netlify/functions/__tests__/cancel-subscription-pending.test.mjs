import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { handler } from '../cancel-subscription.js';

const secret = 'test-only-jwt-secret';

test('business owner can disable recurring billing while the application is pending', async () => {
  const previous = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_KEY: process.env.SUPABASE_SERVICE_KEY,
    SUPABASE_JWT_SECRET: process.env.SUPABASE_JWT_SECRET
  };
  const originalFetch = global.fetch;
  process.env.SUPABASE_URL = 'https://cancel-test.supabase.co';
  process.env.SUPABASE_SERVICE_KEY = 'service-test-key';
  process.env.SUPABASE_JWT_SECRET = secret;
  const token = jwt.sign({
    sub: 'owner-1',
    role: 'authenticated',
    user_metadata: { business_id: 'business-1' }
  }, secret, { issuer: 'fastcheckin', expiresIn: '5m' });
  let patched = null;
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/businesses?id=eq.business-1') && (!options.method || options.method === 'GET')) {
      return { ok: true, json: async () => [{
        id: 'business-1',
        status: 'pending',
        subscription_status: 'pending_approval',
        auto_renew_enabled: true,
        subscription_cancelled_at: null,
        trial_end: null,
        payment_due_date: null,
        next_billing_date: null
      }] };
    }
    if (target.includes('/rest/v1/businesses?id=eq.business-1&auto_renew_enabled=eq.true') && options.method === 'PATCH') {
      patched = JSON.parse(options.body);
      return { ok: true, json: async () => [{ id: 'business-1', ...patched }] };
    }
    throw new Error('Unexpected request: ' + options.method + ' ' + target);
  };

  try {
    const result = await handler({
      httpMethod: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify({ businessId: 'business-1', reason: 'Applicant withdrew recurring billing consent' })
    });
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.success, true);
    assert.match(body.message, /pending application/i);
    assert.ok(patched);
    assert.equal(patched.auto_renew_enabled, false);
    assert.equal(patched.subscription_cancellation_reason, 'Applicant withdrew recurring billing consent');
    assert.ok(patched.subscription_cancelled_at);
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
