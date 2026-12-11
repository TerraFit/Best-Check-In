import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from '../process-subscription-lifecycle.js';

const envKeys = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_KEY',
  'PEACH_ORCHESTRATION_API_KEY',
  'PEACH_PROFILE_ID',
  'PEACH_ORCHESTRATION_BASE_URL',
  'CONTEXT',
  'RESEND_API_KEY',
];

async function withEnv(run) {
  const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = global.fetch;
  process.env.SUPABASE_URL = 'https://staging.supabase.co';
  process.env.SUPABASE_SERVICE_KEY = 'staging-service-role-key';
  process.env.PEACH_ORCHESTRATION_API_KEY = 'peach-sandbox-key';
  process.env.PEACH_PROFILE_ID = 'peach-sandbox-profile';
  const sandboxHost = ['app', 'sandbox-next', 'peachpayments', 'com'].join('.');
  process.env.PEACH_ORCHESTRATION_BASE_URL = ['https:', '', sandboxHost].join('/');
  process.env.CONTEXT = 'deploy-preview';
  delete process.env.RESEND_API_KEY;
  try {
    await run();
  } finally {
    global.fetch = originalFetch;
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function dueTrial(overrides = {}) {
  return {
    id: 'business-1',
    trading_name: 'Test Lodge',
    email: 'billing@example.com',
    status: 'approved',
    current_plan: 'starter',
    subscription_tier: 'starter',
    billing_cycle: 'monthly',
    total_rooms: 5,
    subscription_status: 'trial',
    trial_start: '2026-11-24T00:00:00.000Z',
    trial_end: '2026-12-01T00:00:00.000Z',
    payment_due_date: null,
    next_billing_date: null,
    auto_renew_enabled: true,
    recurring_consent_at: '2026-11-23T12:00:00.000Z',
    recurring_consent_amount_minor_units: 34900,
    recurring_consent_currency: 'ZAR',
    subscription_cancelled_at: null,
    payment_restricted_at: null,
    payment_grace_ends_at: null,
    payment_failure_count: 0,
    payment_customer_id: 'fc_business-1',
    payment_mandate_id: 'mandate_test_1',
    ...overrides,
  };
}

function makeFetch({ business, peachResponse, existingAttempts = [], peachGetResponse = null }) {
  const attempts = [...existingAttempts];
  const patches = [];
  const peachCalls = [];
  const peachGets = [];
  const mock = async (url, options = {}) => {
    const target = String(url);
    const method = options.method || 'GET';

    if (target.includes('/rest/v1/businesses?') && method === 'GET') return response([business]);
    if (target.includes('/rest/v1/subscription_payment_attempts?') && method === 'GET') return response(attempts);
    if (target.endsWith('/rest/v1/subscription_payment_attempts') && method === 'POST') {
      const row = JSON.parse(options.body)[0];
      const created = { id: `attempt-${attempts.length + 1}`, ...row };
      attempts.unshift(created);
      return response([created]);
    }
    if (target.includes('/rest/v1/subscription_payment_attempts?id=') && method === 'PATCH') {
      const patch = JSON.parse(options.body);
      patches.push({ table: 'attempt', patch });
      const id = decodeURIComponent(target.split('id=eq.')[1].split('&')[0]);
      const row = attempts.find((item) => item.id === id);
      if (row) Object.assign(row, patch);
      return response(row ? [row] : []);
    }
    if (target.includes('/rest/v1/businesses?id=') && method === 'PATCH') {
      const patch = JSON.parse(options.body);
      patches.push({ table: 'business', patch });
      Object.assign(business, patch);
      return response([]);
    }
    if (target.endsWith('/api/payments') && method === 'POST') {
      peachCalls.push(JSON.parse(options.body));
      return response(peachResponse);
    }
    if (target.includes('/api/payments/') && method === 'GET') {
      peachGets.push(target);
      return response(peachGetResponse || peachResponse);
    }
    throw new Error(`Unexpected fetch: ${method} ${target}`);
  };
  return { mock, attempts, patches, peachCalls, peachGets };
}

test('trial-end charge persists attempt before Peach and activates only on Peach success', async () => {
  await withEnv(async () => {
    const business = dueTrial();
    const state = makeFetch({ business, peachResponse: { id: 'pay_success_1', status: 'succeeded' } });
    global.fetch = state.mock;

    const result = await handler();
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.results[0].action, 'payment_succeeded');
    assert.equal(state.attempts.length, 1);
    assert.equal(state.attempts[0].status, 'succeeded');
    assert.equal(state.peachCalls.length, 1);
    assert.equal(state.peachCalls[0].amount, 34900);
    assert.equal(state.peachCalls[0].recurring_details.mandate_id, 'mandate_test_1');
    assert.equal(state.peachCalls[0].mit_category, 'recurring');
    assert.equal(state.peachCalls[0].off_session, true);
    assert.equal(state.peachCalls[0].connector_request_reference_id.length, 16);
    assert.equal(business.subscription_status, 'active');
    assert.equal(business.payment_status, 'paid');
    assert.ok(business.payment_due_date);
  });
});

test('cancellation prevents the scheduled trial-end debit and starts a 60-day recovery period', async () => {
  await withEnv(async () => {
    const business = dueTrial({
      auto_renew_enabled: false,
      subscription_cancelled_at: '2026-11-30T12:00:00.000Z',
    });
    const state = makeFetch({ business, peachResponse: { id: 'must_not_be_created', status: 'succeeded' } });
    global.fetch = state.mock;

    const result = await handler();
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.results[0].action, 'checkin_only');
    assert.equal(state.peachCalls.length, 0);
    assert.equal(business.subscription_status, 'checkin_only');
    assert.equal(new Date(business.payment_grace_ends_at).getTime() - new Date(business.payment_restricted_at).getTime(), 60 * 86400000);
  });
});

test('a definite Peach decline starts 60-day recovery and schedules a retry', async () => {
  await withEnv(async () => {
    const business = dueTrial();
    const state = makeFetch({ business, peachResponse: { id: 'pay_declined_1', status: 'failed', error_code: 'DO_NOT_HONOR' } });
    global.fetch = state.mock;

    const result = await handler();
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.results[0].action, 'payment_failed');
    assert.equal(state.attempts[0].status, 'failed');
    assert.ok(state.attempts[0].next_retry_at);
    assert.equal(business.subscription_status, 'checkin_only');
    assert.equal(new Date(business.payment_grace_ends_at).getTime() - new Date(business.payment_restricted_at).getTime(), 60 * 86400000);
  });
});

test('an ambiguous Peach result is reconciled instead of submitting a duplicate debit', async () => {
  await withEnv(async () => {
    const business = dueTrial();
    const state = makeFetch({ business, peachResponse: { id: 'pay_pending_1', status: 'processing' }, peachGetResponse: { id: 'pay_pending_1', status: 'processing' } });
    global.fetch = state.mock;

    const first = await handler();
    assert.equal(JSON.parse(first.body).results[0].action, 'reconciliation_required');
    assert.equal(state.peachCalls.length, 1);
    assert.equal(state.attempts[0].status, 'unknown');

    const second = await handler();
    assert.equal(JSON.parse(second.body).results[0].action, 'awaiting_provider');
    assert.equal(state.peachCalls.length, 1);
    assert.equal(state.peachGets.length, 1);
  });
});
