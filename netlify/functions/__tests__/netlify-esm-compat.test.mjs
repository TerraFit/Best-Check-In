import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

process.env.SUPABASE_URL ??= 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_KEY ??= 'test-service-key';

const functionEntrypoints = [
  'restore-business',
  'super-admin-logout',
  'housekeeping-engine',
  'super-admin-login',
  'upload-housekeeping-issue-photo',
  'employee-login',
  'get-housekeeping-issues',
  'housekeeping-settings',
  'get-analytics-financials',
  'employee-password-reset-confirm',
  'housekeeping-service-settings',
  'housekeeping-service-targets',
  'get-housekeeping-performance',
  'employee-password-reset-request',
];

for (const name of functionEntrypoints) {
  test(`${name} loads as an ES module and exports a Netlify handler`, async () => {
    const loaded = await import(`../${name}.js`);
    assert.equal(typeof loaded.handler, 'function');
  });
}

test('registration consent terms load all canonical JSON locales as ESM', async () => {
  const { getRegistrationConsentTerms } = await import('../lib/registration-consent-terms.js');
  for (const locale of ['af', 'ar', 'de', 'en', 'es', 'fr', 'he', 'it', 'nl', 'pt', 'ru', 'zh']) {
    const terms = getRegistrationConsentTerms(locale);
    assert.equal(terms.locale, locale);
    assert.ok(terms.waiver.trim());
    assert.ok(terms.recurring_billing.trim());
  }
});

test('legacy Netlify handlers retain explicit CommonJS module format', () => {
  assert.equal(typeof require('../generate-housekeeping-tasks.cjs').handler, 'function');
  assert.equal(typeof require('../get-housekeeping-tasks.cjs').handler, 'function');
});
