import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from '../process-peach-webhook-events.js';

const envKeys = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'PEACH_PROFILE_ID'];
async function withEnv(run) {
  const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = global.fetch;
  process.env.SUPABASE_URL = 'https://staging.supabase.co';
  process.env.SUPABASE_SERVICE_KEY = 'staging-service-role-key';
  process.env.PEACH_PROFILE_ID = 'sandbox-profile';
  try { await run(); } finally {
    global.fetch = originalFetch;
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}
function response(body) {
  return { ok: true, json: async () => body, text: async () => JSON.stringify(body) };
}

test('registration and unrelated successful Peach payments cannot activate a subscription', async () => {
  await withEnv(async () => {
    let businessPatched = false;
    let eventStatus = null;
    const event = {
      id: 11,
      webhook_id: 'evt-registration',
      event_type: 'payment.succeeded',
      event_status: 'succeeded',
      payload: {
        content: {
          id: 'pay-registration',
          status: 'succeeded',
          metadata: {
            purpose: 'fastcheckin_registration_card_mandate',
            business_id: 'business-1'
          }
        }
      },
      processing_status: 'received',
      processing_attempts: 0,
    };
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || 'GET';
      if (target.includes('/rest/v1/peach_webhook_events?') && method === 'GET') return response([event]);
      if (target.includes('/rest/v1/peach_webhook_events?id=eq.11') && method === 'PATCH') {
        const patch = JSON.parse(options.body);
        eventStatus = patch.processing_status;
        if (patch.processing_status === 'processing') return response([{ id: 11 }]);
        return response([]);
      }
      if (target.includes('/rest/v1/businesses') && method === 'PATCH') {
        businessPatched = true;
        return response([]);
      }
      throw new Error(`Unexpected fetch: ${method} ${target}`);
    };

    const result = await handler();
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.results[0].status, 'ignored');
    assert.equal(body.results[0].reason, 'unrelated_payment_purpose');
    assert.equal(eventStatus, 'ignored');
    assert.equal(businessPatched, false);
  });
});

test('a recurring success updates only its matching persisted payment attempt', async () => {
  await withEnv(async () => {
    let attemptStatus = 'processing';
    let businessStatus = 'trial';
    let eventStatus = null;
    const event = {
      id: 12,
      webhook_id: 'evt-recurring',
      event_type: 'payment.succeeded',
      event_status: 'succeeded',
      payload: {
        content: {
          id: 'pay-recurring-1',
          status: 'succeeded',
          amount: 34900,
          currency: 'ZAR',
          profile_id: 'sandbox-profile',
          metadata: {
            purpose: 'fastcheckin_subscription_recurring_charge',
            business_id: 'business-1',
            payment_attempt_id: 'attempt-1'
          }
        }
      },
      processing_status: 'received',
      processing_attempts: 0,
    };
    const attempt = {
      id: 'attempt-1',
      business_id: 'business-1',
      billing_period_start: '2026-12-01T00:00:00',
      amount: 34900,
      currency: 'ZAR',
      provider_payment_id: null,
      status: 'processing',
      attempt_number: 1,
      idempotency_key: 'test-idempotency-key',
    };
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || 'GET';
      if (target.includes('/rest/v1/peach_webhook_events?') && method === 'GET') return response([event]);
      if (target.includes('/rest/v1/peach_webhook_events?id=eq.12') && method === 'PATCH') {
        const patch = JSON.parse(options.body);
        eventStatus = patch.processing_status;
        if (patch.processing_status === 'processing') return response([{ id: 12 }]);
        return response([]);
      }
      if (target.includes('/rest/v1/subscription_payment_attempts?') && method === 'GET') return response([attempt]);
      if (target.includes('/rest/v1/subscription_payment_attempts?id=eq.attempt-1') && method === 'PATCH') {
        Object.assign(attempt, JSON.parse(options.body));
        attemptStatus = attempt.status;
        return response([attempt]);
      }
      if (target.includes('/rest/v1/businesses?id=eq.business-1') && method === 'GET') return response([{ id: 'business-1', billing_cycle: 'monthly' }]);
      if (target.includes('/rest/v1/businesses?id=eq.business-1') && method === 'PATCH') {
        const patch = JSON.parse(options.body);
        businessStatus = patch.subscription_status;
        return response([]);
      }
      throw new Error(`Unexpected fetch: ${method} ${target}`);
    };

    const result = await handler();
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.results[0].status, 'processed');
    assert.equal(body.results[0].reason, 'recurring_payment_succeeded');
    assert.equal(eventStatus, 'processed');
    assert.equal(attemptStatus, 'succeeded');
    assert.equal(attempt.provider_payment_id, 'pay-recurring-1');
    assert.equal(businessStatus, 'active');
  });
});

test('replayed success repairs business state when payment attempt was already marked succeeded', async () => {
  await withEnv(async () => {
    let businessStatus = 'checkin_only';
    let eventStatus = null;
    const event = {
      id: 13, webhook_id: 'evt-success-replay', event_type: 'payment.succeeded', event_status: 'succeeded',
      payload: { content: { id: 'pay-recurring-replay', status: 'succeeded', amount: 34900, currency: 'ZAR', profile_id: 'sandbox-profile',
        metadata: { purpose: 'fastcheckin_subscription_recurring_charge', business_id: 'business-1', payment_attempt_id: 'attempt-replay' } } },
      processing_status: 'failed', processing_attempts: 1, next_retry_at: null
    };
    const attempt = {
      id: 'attempt-replay', business_id: 'business-1', billing_period_start: '2026-12-01T00:00:00',
      amount: 34900, currency: 'ZAR', provider_payment_id: 'pay-recurring-replay', status: 'succeeded',
      attempt_number: 1, idempotency_key: 'test-idempotency-replay',
      completed_at: '2026-12-05T12:34:56.000Z'
    };
    let lastPaymentDate = null;
    global.fetch = async (url, options = {}) => {
      const target = String(url), method = options.method || 'GET';
      if (target.includes('/rest/v1/peach_webhook_events?') && method === 'GET') return response([event]);
      if (target.includes('/rest/v1/peach_webhook_events?id=eq.13') && method === 'PATCH') {
        const patch = JSON.parse(options.body);
        eventStatus = patch.processing_status;
        if (patch.processing_status === 'processing') {
          event.processing_status = 'processing';
          event.processing_started_at = patch.processing_started_at;
          return response([{ id: 13 }]);
        }
        event.processing_status = patch.processing_status;
        return response([]);
      }
      if (target.includes('/rest/v1/subscription_payment_attempts?') && method === 'GET') return response([attempt]);
      if (target.includes('/rest/v1/businesses?id=eq.business-1') && method === 'GET') return response([{ id: 'business-1', billing_cycle: 'monthly' }]);
      if (target.includes('/rest/v1/businesses?id=eq.business-1') && method === 'PATCH') {
        const patch = JSON.parse(options.body);
        businessStatus = patch.subscription_status;
        lastPaymentDate = patch.last_payment_date;
        return response([]);
      }
      throw new Error(`Unexpected fetch: ${method} ${target}`);
    };
    const result = await handler();
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.results[0].status, 'processed');
    assert.equal(businessStatus, 'active');
    assert.equal(lastPaymentDate, '2026-12-05T12:34:56.000Z');
    assert.equal(eventStatus, 'processed');
  });
});

test('a webhook event abandoned in processing is reclaimed after the stale-claim timeout', async () => {
  await withEnv(async () => {
    let finalStatus = null;
    const event = {
      id: 14,
      webhook_id: 'evt-abandoned',
      event_type: 'payment.succeeded',
      event_status: 'succeeded',
      payload: {
        content: {
          id: 'pay-unrelated',
          status: 'succeeded',
          metadata: { purpose: 'fastcheckin_registration_card_mandate', business_id: 'business-1' }
        }
      },
      processing_status: 'processing',
      processing_attempts: 1,
      processing_started_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      next_retry_at: null
    };
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || 'GET';
      if (target.includes('/rest/v1/peach_webhook_events?') && method === 'GET') {
        assert.match(target, /processing_started_at/);
        assert.match(target, /processing_status\.eq\.processing/);
        return response([event]);
      }
      if (target.includes('/rest/v1/peach_webhook_events?id=eq.14') && method === 'PATCH') {
        const patch = JSON.parse(options.body);
        if (patch.processing_status === 'processing') {
          event.processing_status = 'processing';
          event.processing_started_at = patch.processing_started_at;
          return response([{ id: 14 }]);
        }
        finalStatus = patch.processing_status;
        return response([]);
      }
      throw new Error(`Unexpected fetch: ${method} ${target}`);
    };
    const result = await handler();
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.results[0].status, 'ignored');
    assert.equal(finalStatus, 'ignored');
  });
});

test('a webhook from a different Peach profile is ignored without changing a business', async () => {
  await withEnv(async () => {
    let finalStatus = null;
    let businessPatched = false;
    const event = {
      id: 15,
      webhook_id: 'evt-wrong-profile',
      event_type: 'payment.succeeded',
      event_status: 'succeeded',
      payload: {
        content: {
          id: 'pay-wrong-profile',
          status: 'succeeded',
          profile_id: 'different-profile',
          metadata: {
            purpose: 'fastcheckin_subscription_recurring_charge',
            business_id: 'business-1',
            payment_attempt_id: 'attempt-1'
          }
        }
      },
      processing_status: 'received',
      processing_attempts: 0
    };
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || 'GET';
      if (target.includes('/rest/v1/peach_webhook_events?') && method === 'GET') return response([event]);
      if (target.includes('/rest/v1/peach_webhook_events?id=eq.15') && method === 'PATCH') {
        const patch = JSON.parse(options.body);
        if (patch.processing_status === 'processing') return response([{ id: 15 }]);
        finalStatus = patch.processing_status;
        return response([]);
      }
      if (target.includes('/rest/v1/businesses') && method === 'PATCH') {
        businessPatched = true;
        return response([]);
      }
      throw new Error(`Unexpected fetch: ${method} ${target}`);
    };
    const result = await handler();
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.results[0].status, 'ignored');
    assert.equal(finalStatus, 'ignored');
    assert.equal(businessPatched, false);
  });
});
