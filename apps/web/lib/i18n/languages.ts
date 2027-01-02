/**
 * The languages themselves, without their texts: safe for code that runs in the browser.
 * The texts of every language at once are in ./locales (server and tests only).
 */

/**
 * The first four have everything; the rest (tr Turkish, sq Albanian, lt Lithuanian, de German,
 * fr French, es Spanish, it Italian, pt European Portuguese) cover what clients see, and the salon
 * dashboard falls back to English. A new language also goes to next.config.ts, public/embed.js,
 * public/offline.html and public/manifests (checked by e2e/eu-languages.spec.ts).
 */
export const LOCALES = [
  'pl',
  'uk',
  'ru',
  'en',
  'tr',
  'sq',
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
] as const;
export type Locale = (typeof LOCALES)[number];

/** Languages with the whole salon dashboard translated (its language switch offers these). */
export const DASHBOARD_LOCALES: readonly Locale[] = ['pl', 'uk', 'ru', 'en'];

/** Task Q6: the short name of a language on buttons and lists — Ukrainian is "UA" everywhere. */
export function localeCode(locale: string): string {
  return locale === 'uk' ? 'UA' : locale.toUpperCase();
}

/** BCP 47 tags for dates, numbers and money. */
export const LOCALE_TAGS: Record<Locale, string> = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
  tr: 'tr-TR',
  sq: 'sq-AL',
  lt: 'lt-LT',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
};

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}

/** Replaces {name} placeholders. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? `{${key}}`);
}

/** The form of a counted text for `count`: "2 próby", "5 prób". */
export function plural(
  locale: Locale,
  count: number,
  forms: Record<'one' | 'few' | 'many' | 'other', string>,
): string {
  const rule = new Intl.PluralRules(LOCALE_TAGS[locale]).select(count);
  // Slovenian has a form of its own for two; the nearest we keep is the one for 3 and 4.
  if (rule === 'two') return forms.few;
  return rule === 'one' || rule === 'few' || rule === 'many' ? forms[rule] : forms.other;
}

/** First supported language in an Accept-Language header, by quality; Polish otherwise. */
export function pickLocale(header: string | null): Locale {
  const wanted = (header ?? '')
    .split(',')
    .map((part, index) => {
      const [tag = '', ...rest] = part.trim().split(';');
      const [lang = ''] = tag.trim().toLowerCase().split('-');
      const q = rest.map((r) => r.trim()).find((r) => r.startsWith('q='));
      const quality = q ? Number(q.slice(2)) : 1;
      return {
        lang,
        quality: Number.isFinite(quality) ? quality : 0,
        index,
      };
    })
    .filter((w) => w.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  for (const { lang } of wanted) {
    // "ua" is not a language code, but people write it for Ukrainian.
    const code = lang === 'ua' ? 'uk' : lang;
    if (isLocale(code)) return code;
  }
  return 'pl';
}
