import af from '../../../src/i18n/translations/af.json' with { type: 'json' };
import ar from '../../../src/i18n/translations/ar.json' with { type: 'json' };
import de from '../../../src/i18n/translations/de.json' with { type: 'json' };
import en from '../../../src/i18n/translations/en.json' with { type: 'json' };
import es from '../../../src/i18n/translations/es.json' with { type: 'json' };
import fr from '../../../src/i18n/translations/fr.json' with { type: 'json' };
import he from '../../../src/i18n/translations/he.json' with { type: 'json' };
import it from '../../../src/i18n/translations/it.json' with { type: 'json' };
import nl from '../../../src/i18n/translations/nl.json' with { type: 'json' };
import pt from '../../../src/i18n/translations/pt.json' with { type: 'json' };
import ru from '../../../src/i18n/translations/ru.json' with { type: 'json' };
import zh from '../../../src/i18n/translations/zh.json' with { type: 'json' };
const supported = new Set(['af', 'ar', 'de', 'en', 'es', 'fr', 'he', 'it', 'nl', 'pt', 'ru', 'zh']);
const translations = {
  af,
  ar,
  de,
  en,
  es,
  fr,
  he,
  it,
  nl,
  pt,
  ru,
  zh,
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
