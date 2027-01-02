import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from '../register-business.js';
import { getRegistrationConsentTerms } from '../lib/registration-consent-terms.js';

const savedEnv = {};
const envKeys = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'RESEND_API_KEY'];
async function withSetup(run) {
  for (const key of envKeys) savedEnv[key] = process.env[key];
  process.env.SUPABASE_URL = 'https://consent-test.supabase.co';
  process.env.SUPABASE_SERVICE_KEY = 'service-test-key';
  delete process.env.RESEND_API_KEY;
  const originalFetch = global.fetch;
  try { await run(); } finally {
    global.fetch = originalFetch;
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  }
}
const business = (overrides = {}) => ({
  email: 'owner@example.com',
  legal_name: 'Example Lodge (Pty) Ltd',
  trading_name: 'Example Lodge',
  mobile_phone: '+27123456789',
  total_rooms: 1,
  plan: 'starter',
  billing_cycle: 'monthly',
  consent_language: 'en',
  agreement_terms_snapshot: {
    waiver: 'Full waiver text shown to the applicant.',
    recurring_billing: 'Recurring billing terms shown to the applicant.'
  },
  ...overrides
});
const event = (value) => ({
  httpMethod: 'POST',
  headers: { 'x-nf-client-connection-ip': '198.51.100.10', 'user-agent': 'FastCheckIn consent test' },
  requestContext: { identity: { sourceIp: '198.51.100.10' } },
  body: JSON.stringify({ business: value })
});
const response = (body = []) => ({ ok: true, json: async () => body, text: async () => JSON.stringify(body) });

test('registration rejects the request when the single agreement and subscription consent is absent', async () => {
  await withSetup(async () => {
    let fetchCalled = false;
    global.fetch = async () => { fetchCalled = true; throw new Error('Database must not be called'); };
    const result = await handler(event(business()));
    assert.equal(result.statusCode, 400);
    assert.match(JSON.parse(result.body).error, /Waiver \/ Agreement \/ Subscription/);
    assert.equal(fetchCalled, false);
  });
});

test('registration rejects an unsupported billing cycle instead of silently treating it as monthly', async () => {
  await withSetup(async () => {
    let fetchCalled = false;
    global.fetch = async () => { fetchCalled = true; throw new Error('Database must not be called'); };
    const result = await handler(event(business({ registration_consent_accepted: true, billing_cycle: 'weekly' })));
    assert.equal(result.statusCode, 400);
    assert.match(JSON.parse(result.body).error, /valid billing cycle/);
    assert.equal(fetchCalled, false);
  });
});

test('registration does not accept a spoofable forwarded-for header as consent IP evidence', async () => {
  await withSetup(async () => {
    let fetchCalled = false;
    global.fetch = async () => { fetchCalled = true; throw new Error('Database must not be called'); };
    const request = event(business({ registration_consent_accepted: true }));
    request.requestContext.identity.sourceIp = null;
    request.headers = { 'x-forwarded-for': '198.51.100.10', 'user-agent': 'FastCheckIn consent test' };
    const result = await handler(request);
    assert.equal(result.statusCode, 400);
    assert.match(JSON.parse(result.body).error, /Consent evidence could not be recorded/);
    assert.equal(fetchCalled, false);
  });
});

test('registration records both consent facts without sending a card-validation email', async () => {
  await withSetup(async () => {
    process.env.RESEND_API_KEY = 'resend-test-key';
    let consentRow = null;
    let resendCalled = false;
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.includes('api.resend.com')) {
        resendCalled = true;
        return response({ id: 'unexpected-email' });
      }
      const method = options.method || 'GET';
      if (target.includes('/rest/v1/businesses?email=') && method === 'GET') return response([]);
      if (target.endsWith('/rest/v1/businesses') && method === 'POST') return response([{ id: 'business-test' }]);
      if (target.endsWith('/rest/v1/registration_consent_records') && method === 'POST') {
        consentRow = JSON.parse(options.body)[0];
        return response([]);
      }
      if (target.endsWith('/rest/v1/registration_application_tokens') && method === 'POST') return response([]);
      if (target.includes('/rest/v1/registration_application_tokens?token_hash=') && method === 'PATCH') return response([]);
      throw new Error(`Unexpected fetch: ${method} ${target}`);
    };
    const result = await handler(event(business({ registration_consent_accepted: true, subscription_amount: 1, currency: 'USD' })));
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.success, true);
    assert.equal(resendCalled, false);
    assert.equal(body.applicationEmailSent, undefined);
    assert.ok(consentRow);
    assert.equal(consentRow.agreement_accepted, true);
    assert.equal(consentRow.recurring_billing_accepted, true);
    assert.equal(consentRow.checkbox_label, 'Waiver / Agreement / Subscription');
    assert.equal(consentRow.checkbox_text, 'I accept the full registration agreement and waiver, and consent to recurring subscription billing in accordance with the selected subscription plan and its applicable terms.');
    assert.equal(consentRow.plan_id, 'starter');
    assert.equal(consentRow.billing_cycle, 'monthly');
    assert.equal(consentRow.amount_minor_units, 34900);
    assert.equal(consentRow.currency, 'ZAR');
    assert.equal(consentRow.accepted_ip, '198.51.100.10');
    assert.equal(consentRow.user_agent, 'FastCheckIn consent test');
    assert.equal(consentRow.terms_snapshot.waiver, getRegistrationConsentTerms('en').waiver);
    assert.equal(consentRow.terms_snapshot.recurring_billing, getRegistrationConsentTerms('en').recurring_billing);
    assert.notEqual(consentRow.terms_snapshot.waiver, 'Full waiver text shown to the applicant.');
    assert.equal(consentRow.terms_snapshot.locale, 'en');
    assert.match(consentRow.terms_sha256, /^[a-f0-9]{64}$/);
  });
});

test('registration consent uses the approved translated terms rather than browser-supplied text', async () => {
  await withSetup(async () => {
    let consentRow = null;
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || 'GET';
      if (target.includes('/rest/v1/businesses?email=') && method === 'GET') return response([]);
      if (target.endsWith('/rest/v1/businesses') && method === 'POST') return response([{ id: 'business-fr' }]);
      if (target.endsWith('/rest/v1/registration_consent_records') && method === 'POST') {
        consentRow = JSON.parse(options.body)[0];
        return response([]);
      }
      if (target.endsWith('/rest/v1/registration_application_tokens') && method === 'POST') return response([]);
      if (target.includes('/rest/v1/registration_application_tokens?token_hash=') && method === 'PATCH') return response([]);
      throw new Error(`Unexpected fetch: ${method} ${target}`);
    };
    const result = await handler(event(business({
      registration_consent_accepted: true,
      consent_language: 'fr-FR',
      agreement_terms_snapshot: { waiver: 'ATTACKER MODIFIED TERMS', recurring_billing: 'NO REAL CONSENT' }
    })));
    assert.equal(result.statusCode, 200);
    assert.equal(consentRow.terms_snapshot.locale, 'fr');
    assert.equal(consentRow.terms_snapshot.waiver, getRegistrationConsentTerms('fr').waiver);
    assert.notEqual(consentRow.terms_snapshot.waiver, 'ATTACKER MODIFIED TERMS');
  });
});
