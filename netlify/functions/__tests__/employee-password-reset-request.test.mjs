import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { handler } = require('../employee-password-reset-request.js');

const envKeys = [
  'SUPABASE_URL', 'SUPABASE_SERVICE_KEY',
  'ESMS_AFRICA_API_URL', 'ESMS_AFRICA_API_KEY', 'ESMS_AFRICA_SENDER_ID'
];

async function withEnv(run) {
  const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = global.fetch;
  process.env.SUPABASE_URL = 'https://sms-test.supabase.co';
  process.env.SUPABASE_SERVICE_KEY = 'service-role-test-key';
  process.env.ESMS_AFRICA_API_URL = 'https://sms.example.test/api/messages/send';
  process.env.ESMS_AFRICA_API_KEY = 'sms-test-key';
  process.env.ESMS_AFRICA_SENDER_ID = 'FASTCI';
  try { await run(); } finally {
    global.fetch = originalFetch;
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

const employee = {
  id: 'employee-1',
  business_id: 'business-1',
  phone_number: '0821234567',
  status: 'Active',
  active: true
};
const ok = (body = [], status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body)
});

function mockFetch({ providerStatus = 200, employees = [employee] } = {}) {
  const state = { providerCalls: [], resetInserted: false, resetDeleted: false, payload: null };
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    const method = options.method || 'GET';
    if (target.includes('/rest/v1/employees?') && method === 'GET') return ok(employees);
    if (target.includes('/rest/v1/employee_password_resets?select=id') && method === 'GET') return ok([]);
    if (target.endsWith('/rest/v1/employee_password_resets') && method === 'POST') {
      state.resetInserted = true;
      state.payload = JSON.parse(options.body);
      return ok([]);
    }
    if (target.includes('/rest/v1/employee_password_resets?employee_id=') && method === 'DELETE') {
      state.resetDeleted = true;
      return ok([]);
    }
    if (target === process.env.ESMS_AFRICA_API_URL && method === 'POST') {
      state.providerCalls.push({ headers: options.headers, body: JSON.parse(options.body) });
      return ok({ accepted: providerStatus === 200 }, providerStatus);
    }
    throw new Error(`Unexpected fetch: ${method} ${target}`);
  };
  return state;
}

const request = () => ({
  httpMethod: 'POST',
  body: JSON.stringify({ phone: '+27821234567', business_id: 'business-1' })
});

test('SMS recovery fails closed when endpoint, API key, sender ID or HTTPS configuration is missing/invalid', async () => {
  await withEnv(async () => {
    const invalidConfigs = [
      { key: 'ESMS_AFRICA_API_URL', value: undefined },
      { key: 'ESMS_AFRICA_API_URL', value: 'http://sms.example.test/send' },
      { key: 'ESMS_AFRICA_API_KEY', value: undefined },
      { key: 'ESMS_AFRICA_SENDER_ID', value: undefined }
    ];
    for (const config of invalidConfigs) {
      const previous = process.env[config.key];
      if (config.value === undefined) delete process.env[config.key];
      else process.env[config.key] = config.value;
      const state = mockFetch();
      const result = await handler(request());
      assert.equal(result.statusCode, 503);
      assert.equal(JSON.parse(result.body).diagnostic, 'ESMS_CONFIG_MISSING');
      assert.equal(state.resetInserted, true);
      assert.equal(state.resetDeleted, true);
      assert.equal(state.providerCalls.length, 0);
      if (previous === undefined) delete process.env[config.key];
      else process.env[config.key] = previous;
    }
  });
});

test('SMS recovery sends the configured FASTCI sender ID and returns generic success', async () => {
  await withEnv(async () => {
    const state = mockFetch();
    const result = await handler(request());
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.success, true);
    assert.equal(body.expires_in_seconds, 600);
    assert.equal(state.resetInserted, true);
    assert.equal(state.resetDeleted, false);
    assert.equal(state.providerCalls.length, 1);
    assert.equal(state.providerCalls[0].headers.Authorization, 'Bearer sms-test-key');
    assert.equal(state.providerCalls[0].body.sender_id, 'FASTCI');
    assert.equal(state.providerCalls[0].body.to, '+27821234567');
    assert.match(state.providerCalls[0].body.text, /expires in 10 minutes/);
  });
});

test('provider rejection removes the unused reset and returns a diagnostic', async () => {
  await withEnv(async () => {
    const state = mockFetch({ providerStatus: 403 });
    const result = await handler(request());
    assert.equal(result.statusCode, 503);
    assert.equal(JSON.parse(result.body).diagnostic, 'ESMS_AUTH_FAILED');
    assert.equal(state.resetInserted, true);
    assert.equal(state.resetDeleted, true);
    assert.equal(state.providerCalls.length, 1);
  });
});

test('unknown or ambiguous employee matches remain generic and do not send SMS', async () => {
  await withEnv(async () => {
    const state = mockFetch({ employees: [] });
    const result = await handler(request());
    assert.equal(result.statusCode, 200);
    assert.equal(JSON.parse(result.body).success, true);
    assert.equal(state.resetInserted, false);
    assert.equal(state.providerCalls.length, 0);
  });
});
