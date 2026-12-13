import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const supported = new Set(['af', 'ar', 'de', 'en', 'es', 'fr', 'he', 'it', 'nl', 'pt', 'ru', 'zh']);
const translations = {
  af: require('../../../src/i18n/translations/af.json'),
  ar: require('../../../src/i18n/translations/ar.json'),
  de: require('../../../src/i18n/translations/de.json'),
  en: require('../../../src/i18n/translations/en.json'),
  es: require('../../../src/i18n/translations/es.json'),
  fr: require('../../../src/i18n/translations/fr.json'),
  he: require('../../../src/i18n/translations/he.json'),
  it: require('../../../src/i18n/translations/it.json'),
  nl: require('../../../src/i18n/translations/nl.json'),
  pt: require('../../../src/i18n/translations/pt.json'),
  ru: require('../../../src/i18n/translations/ru.json'),
  zh: require('../../../src/i18n/translations/zh.json'),
};

export function getRegistrationConsentTerms(language) {
  const normalized = String(language || 'en').toLowerCase().split(/[-_]/)[0];
  const locale = supported.has(normalized) ? normalized : 'en';
  const source = translations[locale];
  const waiver = source?.reg_waiver_terms;
  const recurringBilling = source?.reg_recurring_consent_terms;
  if (typeof waiver !== 'string' || !waiver.trim() ||
      typeof recurringBilling !== 'string' || !recurringBilling.trim()) {
    throw new Error('Canonical registration consent terms are unavailable');
  }
  return { locale, waiver, recurring_billing: recurringBilling };
}
