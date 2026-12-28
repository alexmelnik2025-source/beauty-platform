import type { Dictionary } from './locales/pl';

type Language = keyof Dictionary['spoken'];
export const SPOKEN_ORDER: readonly Language[] = ['pl', 'uk', 'ru', 'be', 'en'];

export function staffLanguageCodes(languages: readonly Language[] | undefined, t: Dictionary) {
  if (!Array.isArray(languages)) return null;
  const selected = SPOKEN_ORDER.filter((code) => languages.includes(code));
  if (!selected.length) return null;
  return {
    text: selected
      .map((code) => (code === 'uk' ? 'UA' : code === 'be' ? 'BY' : code.toUpperCase()))
      .join(' '),
    label: t.salon.staffSpeaks + ': ' + selected.map((code) => t.spoken[code]).join(', '),
  };
}
