import { changeInUsa, speakAmerican } from './americanWords';
import { enUS } from './locales/enUS';
import { esUS } from './locales/esUS';
import { importWords } from './screens/importWords';
import type { Locale } from './api';
import { calendarLoadWords } from './locales/calendarLoadWords';
import { en } from './locales/en';
import { de } from './locales/de';
import { es } from './locales/es';
import { fr } from './locales/fr';
import { it } from './locales/it';
import { lt } from './locales/lt';
import { pl, type Dictionary } from './locales/pl';
import { pt } from './locales/pt';
import { lv } from './locales/lv';
import { et } from './locales/et';
import { cs } from './locales/cs';
import { sk } from './locales/sk';
import { nl } from './locales/nl';
import { ro } from './locales/ro';
import { bg } from './locales/bg';
import { hr } from './locales/hr';
import { sl } from './locales/sl';
import { da } from './locales/da';
import { sv } from './locales/sv';
import { fi } from './locales/fi';
import { el } from './locales/el';
import { hu } from './locales/hu';
import { ru } from './locales/ru';
import { uk } from './locales/uk';

function withScreenWords(locale: Locale, words: Dictionary): Dictionary {
  return {
    ...words,
    shop: { ...words.shop, base: { ...words.shop.base, off: importWords[locale].off } },
    week: { ...words.week, open: calendarLoadWords[locale].title },
  };
}

export const DICTIONARIES: Record<Locale, Dictionary> = {
  pl: withScreenWords('pl', pl),
  uk: withScreenWords('uk', uk),
  ru: withScreenWords('ru', ru),
  en: withScreenWords('en', en),
  lt: withScreenWords('lt', lt),
  de: withScreenWords('de', de),
  fr: withScreenWords('fr', fr),
  es: withScreenWords('es', es),
  it: withScreenWords('it', it),
  pt: withScreenWords('pt', pt),
  lv: withScreenWords('lv', lv),
  et: withScreenWords('et', et),
  cs: withScreenWords('cs', cs),
  sk: withScreenWords('sk', sk),
  nl: withScreenWords('nl', nl),
  ro: withScreenWords('ro', ro),
  bg: withScreenWords('bg', bg),
  hr: withScreenWords('hr', hr),
  sl: withScreenWords('sl', sl),
  da: withScreenWords('da', da),
  sv: withScreenWords('sv', sv),
  fi: withScreenWords('fi', fi),
  el: withScreenWords('el', el),
  hu: withScreenWords('hu', hu),
};
/** "Dane osobowe (RODO)" → "Dane osobowe": a salon in the USA is not under the European rules. */
const noLaw = (text = '') => text.replace(/ \([^()\p{Ll}]+\)/u, '');
for (const locale of Object.keys(DICTIONARIES) as Locale[]) {
  const { clientPrivacy, history } = DICTIONARIES[locale];
  changeInUsa(DICTIONARIES, locale, {
    clientPrivacy: {
      title: noLaw(clientPrivacy.title),
      anonymized: noLaw(clientPrivacy.anonymized),
    },
    history: {
      actions: {
        'customer.exported': noLaw(history.actions['customer.exported']),
        'customer.anonymized': noLaw(history.actions['customer.anonymized']),
      },
    },
  });
}
speakAmerican(DICTIONARIES, { en: enUS, es: esUS });

/** The words of an address form: a salon set up in the USA has a ZIP code before it is open. */
export function addressWords(locale: Locale, country: string) {
  const usual = DICTIONARIES[locale].salon;
  const own = { en: enUS.salon, es: esUS.salon }[locale as string];
  const word = (key: 'address' | 'postalCode' | 'badAddress' | 'badPostalCode') =>
    (country === 'US' && own?.[key]) || usual[key];
  return {
    address: word('address'),
    postalCode: word('postalCode'),
    badAddress: word('badAddress'),
    badPostalCode: word('badPostalCode'),
  };
}

export const LOCALES: Locale[] = [
  'pl',
  'uk',
  'ru',
  'en',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
];
/** Each language is named in itself on the switcher. */
export const LANGUAGE_NAMES: Record<Locale, string> = {
  pl: 'Polski',
  uk: 'Українська',
  ru: 'Русский',
  en: 'English',
  lt: 'Lietuvių',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  it: 'Italiano',
  pt: 'Português',
  lv: 'Latviešu',
  et: 'Eesti',
  cs: 'Čeština',
  sk: 'Slovenčina',
  nl: 'Nederlands',
  ro: 'Română',
  bg: 'Български',
  hr: 'Hrvatski',
  sl: 'Slovenščina',
  da: 'Dansk',
  sv: 'Svenska',
  fi: 'Suomi',
  el: 'Ελληνικά',
  hu: 'Magyar',
};

/** Restore only a language explicitly selected in the salon app. */
export function pickLocale(saved?: string | null): Locale {
  return LOCALES.find((locale) => locale === saved) ?? 'pl';
}

const PHONE_LOCALES: Locale[] = [
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
];

/**
 * The first launch, before anyone chose a language: a phone in one of the new languages opens the
 * app in it ("de-AT" → de). Any other phone, Russian, Ukrainian and English too, opens in Polish,
 * as the owner decided for the salons in Poland (test/nq-business-language.jest.ts).
 */
export function firstLocale(
  tag: string | undefined = Intl.DateTimeFormat().resolvedOptions().locale,
): Locale {
  const language = tag?.toLowerCase().split(/[-_]/)[0];
  return PHONE_LOCALES.find((locale) => locale === language) ?? 'pl';
}

/** "Wysłaliśmy kod na {to}." → fills in {to}. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export type { Dictionary };
