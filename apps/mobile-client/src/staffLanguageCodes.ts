import type { Dictionary } from './locales/pl';

type Language = keyof Dictionary['spoken'];
/** The five most asked for first, then by the English name; the server keeps the same order. */
export const SPOKEN_ORDER: readonly Language[] = [
  'pl',
  'uk',
  'ru',
  'be',
  'en',
  'sq',
  'ar',
  'hy',
  'az',
  'bn',
  'bg',
  'zh',
  'hr',
  'cs',
  'da',
  'nl',
  'et',
  'fi',
  'fr',
  'ka',
  'de',
  'el',
  'he',
  'hi',
  'hu',
  'it',
  'ja',
  'kk',
  'ko',
  'lv',
  'lt',
  'mk',
  'no',
  'fa',
  'pt',
  'ro',
  'sr',
  'sk',
  'sl',
  'es',
  'sv',
  'th',
  'tr',
  'uz',
  'vi',
];

/** Short labels as clients know them: UA and BY, not the ISO codes. */
export const shortLanguage = (code: Language) =>
  code === 'uk' ? 'UA' : code === 'be' ? 'BY' : code.toUpperCase();

/** In a list to choose from, only the codes everybody knows stay short. */
export const languageChip = (code: Language, t: Dictionary) =>
  SPOKEN_ORDER.indexOf(code) < 5 ? shortLanguage(code) : t.spoken[code];

export function staffLanguageCodes(languages: readonly Language[] | undefined, t: Dictionary) {
  if (!Array.isArray(languages)) return null;
  const selected = SPOKEN_ORDER.filter((code) => languages.includes(code));
  if (!selected.length) return null;
  return {
    text: selected.map(shortLanguage).join(' '),
    label: t.salon.staffSpeaks + ': ' + selected.map((code) => t.spoken[code]).join(', '),
  };
}
