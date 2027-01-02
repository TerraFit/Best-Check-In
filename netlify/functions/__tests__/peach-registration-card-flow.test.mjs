import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const { handle: handler, default: confirmNetlifyHandler, sendApplicationConfirmation } = await import('../peach-confirm-registration-card.js');
import { buildApplicationConfirmationEmail } from '../lib/application-confirmation-email.js';
const { handle: intentHandler, default: intentNetlifyHandler } = await import('../peach-registration-card-intent.mjs');

const envKeys = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'PEACH_ORCHESTRATION_API_KEY', 'PEACH_ORCHESTRATION_BASE_URL', 'PEACH_PROFILE_ID', 'PEACH_ORCHESTRATION_SDK_URL', 'PEACH_PUBLISHABLE_KEY', 'RESEND_API_KEY'];
const withEnv = async (run) => {
  const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  process.env.SUPABASE_URL = 'https://supabase.example';
  process.env.SUPABASE_SERVICE_KEY = 'service-test-key';
  process.env.PEACH_ORCHESTRATION_API_KEY = 'peach-test-key';
  const peachHost = ['app', 'sandbox-next', 'peachpayments', 'com'].join('.');
  process.env.PEACH_ORCHESTRATION_BASE_URL = ['https:', '', peachHost].join('/');
  process.env.PEACH_PROFILE_ID = 'profile-test';
  process.env.PEACH_ORCHESTRATION_SDK_URL = ['https:', '', ['sdk', 'sandbox-next', 'peachpayments', 'com'].join('.'), 'sandbox', 'web', '0.133.4', 'v1', 'HyperLoader.js'].join('/');
  process.env.PEACH_PUBLISHABLE_KEY = 'publishable-test-key';
  delete process.env.RESEND_API_KEY;
  const originalFetch = global.fetch;
  try { await run(); } finally {
    global.fetch = originalFetch;
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
};
const token = 'registration-token-for-peach-flow-test-000000000000';
const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
const event = () => ({ httpMethod: 'POST', body: JSON.stringify({ registrationToken: token }) });
const netlifyContext = () => ({ deploy: { context: 'deploy-preview' } });

test('no saved payment intent is reported explicitly so the client can create the first intent', async () => {
  await withEnv(async () => {
    global.fetch = async (url) => {
      if (String(url).includes('/registration_application_tokens?')) {
        assert.ok(String(url).includes(tokenHash));
        return { ok: true, json: async () => [{ business_id: 'business-1' }] };
      }
      if (String(url).includes('/businesses?')) {
        return { ok: true, json: async () => [{ id: 'business-1', trading_name: 'Test Lodge', email: 'test@example.com', current_plan: 'pro', billing_cycle: 'monthly', total_rooms: 5, status: 'pending', registration_payment_status: 'intent_created', registration_payment_intent_id: null,
          auto_renew_enabled: true,
          recurring_consent_at: '2026-12-01T10:00:00.000Z',
          recurring_consent_ip: '192.0.2.10',
          recurring_consent_user_agent: 'FastCheckIn test',
          recurring_consent_version: '2026-12-08-v1',
          recurring_consent_amount_minor_units: 119000,
          recurring_consent_currency: 'ZAR',
        }] };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };
    const result = await handler(event(), netlifyContext());
    assert.equal(result.statusCode, 409);
    assert.equal(JSON.parse(result.body).code, 'no_payment_intent');
  });
});

test('Peach return is force-synchronised and a succeeded mandate is recorded', async () => {
  await withEnv(async () => {
    let patched = false;
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.includes('/registration_application_tokens?')) {
        return { ok: true, json: async () => [{ business_id: 'business-1' }] };
      }
      if (target.includes('/businesses?') && options.method !== 'PATCH') {
        return { ok: true, json: async () => [{
          id: 'business-1',
          trading_name: 'Test Lodge',
          email: 'owner@example.com',
          current_plan: 'pro',
          billing_cycle: 'monthly',
          total_rooms: 5,
          registration_payment_status: 'intent_created',
          registration_payment_intent_id: 'pay_test_123',
          payment_customer_id: 'fc_business-1'
        }] };
      }
      if (target.includes('/api/payments/pay_test_123?force_sync=true')) {
        assert.equal(options.headers['api-key'], 'peach-test-key');
        return { ok: true, json: async () => ({
          id: 'pay_test_123',
          status: 'succeeded',
          mandate_id: 'mandate_test_123'
        }) };
      }
      if (target.includes('/rest/v1/businesses?id=eq.business-1')) {
        patched = true;
        const body = JSON.parse(options.body);
        assert.equal(body.registration_payment_status, 'verified');
        assert.equal(body.payment_mandate_id, 'mandate_test_123');
        assert.equal(body.payment_customer_id, 'fc_business-1');
        return { ok: true, json: async () => [{ id: 'business-1' }] };
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };
    const result = await handler(event(), netlifyContext());
    assert.equal(result.statusCode, 200);
    assert.equal(JSON.parse(result.body).verified, true);
    assert.equal(JSON.parse(result.body).businessName, 'Test Lodge');
    assert.equal(JSON.parse(result.body).email, 'owner@example.com');
    assert.equal(patched, true);
  });
});

test('intent endpoint replaces a terminal failed Peach payment with a fresh intent', async () => {
  await withEnv(async () => {
    let created = false;
    let savedNewIntent = false;
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.includes('/registration_application_tokens?')) {
        return { ok: true, json: async () => [{ business_id: 'business-1' }] };
      }
      if (target.includes('/rest/v1/businesses?') && options.method !== 'PATCH') {
        return { ok: true, json: async () => [{
          id: 'business-1',
          trading_name: 'Test Lodge',
          email: 'test@example.com',
          phone: null,
          current_plan: 'starter',
          billing_cycle: 'monthly',
          total_rooms: 5,
          status: 'pending',
          registration_payment_status: 'intent_created',
          registration_payment_intent_id: 'pay_test_failed',
          auto_renew_enabled: true,
          recurring_consent_at: '2026-12-01T10:00:00.000Z',
          recurring_consent_ip: '192.0.2.10',
          recurring_consent_user_agent: 'FastCheckIn test',
          recurring_consent_version: '2026-12-08-v1',
          recurring_consent_amount_minor_units: 34900,
          recurring_consent_currency: 'ZAR',
        }] };
      }
      if (target.includes('/api/payments/pay_test_failed?force_sync=true')) {
        return { ok: true, json: async () => ({ id: 'pay_test_failed', status: 'failed' }) };
      }
      if (target.endsWith('/api/payments') && options.method === 'POST') {
        created = true;
        const payload = JSON.parse(options.body);
        assert.equal(payload.amount, 0);
        assert.equal(payload.confirm, false);
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { get: () => null },
          text: async () => JSON.stringify({ id: 'pay_test_fresh', client_secret: 'secret_fresh' })
        };
      }
      if (target.includes('/rest/v1/businesses?id=eq.business-1&status=eq.pending') && options.method === 'PATCH') {
        savedNewIntent = true;
        assert.equal(JSON.parse(options.body).registration_payment_intent_id, 'pay_test_fresh');
        return { ok: true, text: async () => '' };
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };
    const result = await intentHandler(event(), netlifyContext());
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.paymentId, 'pay_test_fresh');
    assert.equal(body.clientSecret, 'secret_fresh');
    assert.equal(created, true);
    assert.equal(savedNewIntent, true);
  });
});

test('failed Peach intent is reported as retryable so the client can request a fresh session', async () => {
  await withEnv(async () => {
    global.fetch = async (url) => {
      const target = String(url);
      if (target.includes('/registration_application_tokens?')) {
        return { ok: true, json: async () => [{ business_id: 'business-1' }] };
      }
      if (target.includes('/businesses?')) {
        return { ok: true, json: async () => [{
          id: 'business-1',
          registration_payment_status: 'intent_created',
          registration_payment_intent_id: 'pay_test_failed',
          payment_customer_id: 'fc_business-1',
          auto_renew_enabled: true,
          recurring_consent_at: '2026-12-01T10:00:00.000Z',
          recurring_consent_ip: '192.0.2.10',
          recurring_consent_user_agent: 'FastCheckIn test',
          recurring_consent_version: '2026-12-08-v1',
          recurring_consent_amount_minor_units: 119000,
          recurring_consent_currency: 'ZAR',
        }] };
      }
      if (target.includes('/api/payments/pay_test_failed?force_sync=true')) {
        return { ok: true, json: async () => ({ id: 'pay_test_failed', status: 'failed' }) };
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };
    const result = await handler(event(), netlifyContext());
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 202);
    assert.equal(body.verified, false);
    assert.equal(body.peachStatus, 'failed');
    assert.equal(body.retryable, true);
  });
});

test('processing intent remains pending and is not marked verified', async () => {
  await withEnv(async () => {
    let patched = false;
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.includes('/registration_application_tokens?')) {
        return { ok: true, json: async () => [{ business_id: 'business-1' }] };
      }
      if (target.includes('/businesses?')) {
        return { ok: true, json: async () => [{
          id: 'business-1',
          registration_payment_status: 'intent_created',
          registration_payment_intent_id: 'pay_test_123',
          payment_customer_id: 'fc_business-1'
        }] };
      }
      if (target.includes('/api/payments/pay_test_123?force_sync=true')) {
        return { ok: true, json: async () => ({ id: 'pay_test_123', status: 'processing' }) };
      }
      if (target.includes('/rest/v1/businesses?id=eq.business-1')) patched = true;
      throw new Error(`Unexpected fetch: ${target}`);
    };
    const result = await handler(event(), netlifyContext());
    assert.equal(result.statusCode, 202);
    assert.equal(JSON.parse(result.body).verified, false);
    assert.equal(JSON.parse(result.body).peachStatus, 'processing');
    assert.equal(patched, false);
  });
});

test('requires customer action returns only a validated Peach redirect URL', async () => {
  await withEnv(async () => {
    global.fetch = async (url) => {
      const target = String(url);
      if (target.includes('/registration_application_tokens?')) {
        return { ok: true, json: async () => [{ business_id: 'business-1' }] };
      }
      if (target.includes('/businesses?')) {
        return { ok: true, json: async () => [{
          id: 'business-1',
          registration_payment_status: 'intent_created',
          registration_payment_intent_id: 'pay_test_123',
          payment_customer_id: 'fc_business-1'
        }] };
      }
      if (target.includes('/api/payments/pay_test_123?force_sync=true')) {
        return { ok: true, json: async () => ({
          id: 'pay_test_123',
          status: 'requires_customer_action',
          next_action: {
            type: 'redirect_to_url',
            redirect_to_url: ['https:', '', ['app', 'sandbox-next', 'peachpayments', 'com'].join('.'), 'api', 'payments', 'redirect', 'pay_test_123'].join('/')
          }
        }) };
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };
    const result = await handler(event(), netlifyContext());
    assert.equal(result.statusCode, 202);
    assert.equal(JSON.parse(result.body).redirectUrl, ['https:', '', ['app', 'sandbox-next', 'peachpayments', 'com'].join('.'), 'api', 'payments', 'redirect', 'pay_test_123'].join('/'));
  });
});

test('registration intent refuses the Production Peach endpoint outside Production context', async () => {
  await withEnv(async () => {
    process.env.PEACH_ORCHESTRATION_BASE_URL = 'https://app.next.peachpayments.com';
    process.env.PEACH_ORCHESTRATION_SDK_URL = 'https://sdk.next.peachpayments.com/prod/web/0.133.4/v1/HyperLoader.js';
    const result = await intentHandler({ httpMethod: 'POST', body: JSON.stringify({ registrationToken: token }) }, netlifyContext());
    assert.equal(result.statusCode, 500);
    assert.match(JSON.parse(result.body).error, /Could not start card validation/);
  });
});

test('registration intent fails closed when Netlify deploy context is unavailable', async () => {
  await withEnv(async () => {
    const result = await intentHandler({ httpMethod: 'POST', body: JSON.stringify({ registrationToken: token }) });
    assert.equal(result.statusCode, 500);
    assert.match(JSON.parse(result.body).error, /Could not start card validation/);
  });
});

test('confirmation endpoint refuses the Production Peach endpoint outside Production context', async () => {
  await withEnv(async () => {
    process.env.PEACH_ORCHESTRATION_BASE_URL = 'https://app.next.peachpayments.com';
    let calledPeach = false;
    global.fetch = async () => { calledPeach = true; throw new Error('Peach must not be called'); };
    const result = await handler(event(), netlifyContext());
    assert.equal(result.statusCode, 500);
    assert.equal(calledPeach, false);
  });
});


test('deployed confirmation entry point receives the modern Netlify deploy context', async () => {
  await withEnv(async () => {
    global.fetch = async (url) => {
      if (String(url).includes('/registration_application_tokens?')) return { ok: true, json: async () => [{ business_id: 'business-1' }] };
      if (String(url).includes('/businesses?')) return { ok: true, json: async () => [{
        id: 'business-1', trading_name: 'Test Lodge', email: 'test@example.com',
        status: 'pending', registration_payment_status: 'intent_created',
        registration_payment_intent_id: null
      }] };
      throw new Error('Unexpected fetch: ' + url);
    };
    const response = await confirmNetlifyHandler(
      new Request('https://deploy-preview-86--fastcheckin.netlify.app/.netlify/functions/peach-confirm-registration-card', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ registrationToken: token })
      }),
      { deploy: { context: 'deploy-preview' } }
    );
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'no_payment_intent');
  });
});

test('deployed intent entry point uses Sandbox with modern Netlify deploy context', async () => {
  await withEnv(async () => {
    let peachUrl = null;
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.includes('/registration_application_tokens?')) return { ok: true, json: async () => [{ business_id: 'business-1' }] };
      if (target.includes('/rest/v1/businesses?') && options.method !== 'PATCH') return { ok: true, json: async () => [{
        id: 'business-1', trading_name: 'Test Lodge', email: 'test@example.com', phone: null,
        current_plan: 'starter', billing_cycle: 'monthly', total_rooms: 5, status: 'pending',
        registration_payment_status: 'pending', registration_payment_intent_id: null,
        auto_renew_enabled: true, recurring_consent_at: '2026-12-01T10:00:00.000Z',
        recurring_consent_ip: '192.0.2.10', recurring_consent_user_agent: 'FastCheckIn test',
        recurring_consent_version: '2026-12-08-v1', recurring_consent_amount_minor_units: 34900,
        recurring_consent_currency: 'ZAR'
      }] };
      const sandboxApiBase = `https://${['app', 'sandbox-next', 'peachpayments', 'com'].join('.')}`;
      if (target.startsWith(`${sandboxApiBase}/api/payments`)) {
        peachUrl = target;
        return {
          ok: true, status: 200, statusText: 'OK', headers: { get: () => null },
          text: async () => JSON.stringify({ id: 'pay_test_modern', client_secret: 'secret_modern' })
        };
      }
      if (target.includes('/rest/v1/businesses?id=eq.business-1&status=eq.pending') && options.method === 'PATCH') {
        return { ok: true, text: async () => '' };
      }
      throw new Error('Unexpected fetch: ' + target);
    };
    const response = await intentNetlifyHandler(
      new Request('https://deploy-preview-86--fastcheckin.netlify.app/.netlify/functions/peach-registration-card-intent', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ registrationToken: token })
      }),
      { deploy: { context: 'deploy-preview' } }
    );
    assert.equal(response.status, 200);
    assert.ok(peachUrl?.startsWith(`https://${['app', 'sandbox-next', 'peachpayments', 'com'].join('.')}/api/payments`));
    assert.equal((await response.json()).paymentId, 'pay_test_modern');
  });
});


test('application confirmation template is hospitality-branded and contains the approved message', () => {
  const email = buildApplicationConfirmationEmail({
    recipientEmail: 'inquiry@example.com',
    businessName: 'Example Lodge',
    plan: 'Starter',
    billingLabel: 'Monthly billing',
    priceLabel: 'R 349,00 per month',
    setupUrl: 'https://fastcheckin.co.za/set-password#token=one-time'
  });
  assert.equal(email.subject, 'Your FastCheckIn application has been submitted');
  assert.ok(email.html.includes('cid:fastcheckin-logo'));
  assert.ok(email.html.includes('images.unsplash.com'));
  assert.match(email.html, /Application submitted/);
  assert.match(email.html, /48 business hours/);
  assert.match(email.html, /14-day free trial/);
  assert.match(email.html, /Set up your business account/);
  assert.match(email.html, /expires in 7 days/);
  assert.doesNotMatch(email.html, /Continue secure card validation|Complete your FastCheckIn application/);
  assert.match(email.text, /card has been validated successfully/);
  assert.ok(email.text.includes('inquiry@example.com'));
});

test('concurrent confirmation attempts are atomically claimed and send only one email', async () => {
  await withEnv(async () => {
    process.env.RESEND_API_KEY = 'resend-test-key';
    let claimCount = 0;
    let sendCount = 0;
    let recordedSentState = false;
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target === 'https://deploy-preview-86--fastcheckin.netlify.app/fastcheckin-logo.png') return { ok: true, arrayBuffer: async () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGOQs4n6D8IMMAYAN7wGzYgpkEMAAAAASUVORK5CYII=', 'base64') };
      if (target.endsWith('/rpc/claim_business_registration_confirmation_email')) {
        claimCount += 1;
        const acquired = claimCount === 1;
        const payload = JSON.parse(options.body);
        assert.equal(payload.p_business_id, 'business-1');
        return { ok: true, json: async () => acquired };
      }
      if (target.endsWith('/rpc/issue_business_account_setup_token')) {
        return { ok: true, json: async () => null };
      }
      if (target.includes('/rest/v1/businesses?id=eq.business-1&registration_confirmation_email_status=eq.sending')) {
        recordedSentState = true;
        return { ok: true, json: async () => [{ id: 'business-1' }] };
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };
    const resendClient = {
      emails: {
        send: async (message) => {
          sendCount += 1;
          assert.equal(message.subject, 'Your FastCheckIn application has been submitted');
          assert.ok(message.html.includes('cid:fastcheckin-logo'));
          assert.match(message.html, /<html lang="en" dir="ltr">/);
          assert.match(message.html, /<div lang="en" dir="ltr"/);
          assert.match(message.html, /<table lang="en" dir="ltr" role="presentation"/);
          assert.match(message.html, /Visit FastCheckIn at www\.fastcheckin\.co\.za/);
          assert.ok(!message.html.includes('\\n'));
          assert.match(message.html, /Example Lodge/);
          assert.doesNotMatch(message.html, /Example Lodge Holdings \(Pty\) Ltd/);
          assert.equal(message.attachments.length, 2);
          assert.equal(message.attachments[0].filename, 'fastcheckin-brand-header.webp');
          assert.equal(message.attachments[0].contentId, 'fastcheckin-logo');
          assert.equal(message.attachments[0].contentType, 'image/webp');
          assert.equal(message.attachments[1].filename, 'FastCheckIn-Guest-Check-in-Poster-A4.html');
          assert.equal(message.attachments[1].contentType, 'text/html; charset=utf-8');
          const posterHtml = Buffer.from(message.attachments[1].content, 'base64').toString('utf8');
          assert.match(posterHtml, /FastCheckIn poster - Example Lodge/);
          assert.doesNotMatch(posterHtml, /Example Lodge Holdings \(Pty\) Ltd/);
          assert.match(posterHtml, /Powered by FastCheckIn/);
          assert.match(message.html, /Application submitted/);
          assert.match(message.html, /personalised A4 guest check-in poster as an HTML file/);
          assert.match(message.html, /open your QR poster online/);
          assert.match(message.html, /https:\/\/deploy-preview-86--fastcheckin\.netlify\.app\/.netlify\/functions\/business-qr-poster\?businessId=business-1/);
          assert.match(message.text, /business-qr-poster\?businessId=business-1/);
          return { data: { id: 'resend-message-1' } };
        }
      }
    };
    const business = {
      id: 'business-1',
      registered_name: 'Example Lodge Holdings (Pty) Ltd',
      legal_name: 'Example Lodge Holdings (Pty) Ltd',
      trading_name: 'Example Lodge',
      email: 'inquiry@example.com',
      current_plan: 'starter',
      billing_cycle: 'monthly',
      total_rooms: 5,
      registration_confirmation_sent_at: null,
      registration_confirmation_email_status: 'pending'
    };
    const args = {
      event: { headers: { host: 'deploy-preview-86--fastcheckin.netlify.app' } },
      supabaseUrl: 'https://supabase.example',
      serviceKey: 'service-test-key',
      business,
      resendClient
    };
    const results = await Promise.all([
      sendApplicationConfirmation(args),
      sendApplicationConfirmation(args)
    ]);
    assert.deepEqual(results.sort(), [false, true]);
    assert.equal(claimCount, 2);
    assert.equal(sendCount, 1);
    assert.equal(recordedSentState, true);
  });
});
