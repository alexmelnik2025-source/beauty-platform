import { ApiError, type BusinessApi, type Locale, type StaffList } from './api';
import { languageNames } from './languageNames';

/**
 * Task 96: "Mój profil" in the business app — the specialist chooses the languages they speak
 * with clients (shown on the booking page and the "Mówi po" filter). No React Native here,
 * so it is tested in Vitest (test/profile.test.ts). The server checks it is their own profile.
 */

export type SpokenLanguage = StaffList[number]['languages'][number];

type SavedLanguages = SpokenLanguage[] | null | undefined;

function languageList(value: SavedLanguages): SpokenLanguage[] {
  return Array.isArray(value) ? value : [];
}

/** In the order clients see them; the names are written in the language itself. */
export const SPOKEN: { code: SpokenLanguage; flag: string; name: string }[] = [
  { code: 'pl', flag: '🇵🇱', name: 'Polski' },
  { code: 'uk', flag: '🇺🇦', name: 'UA · Українська' },
  { code: 'ru', flag: '🇷🇺', name: 'Русский' },
  { code: 'be', flag: '🇧🇾', name: 'Беларуская' },
  { code: 'en', flag: '🇬🇧', name: 'English' },
  { code: 'sq', flag: '🇦🇱', name: 'Shqip' },
  { code: 'ar', flag: '🇸🇦', name: 'العربية' },
  { code: 'hy', flag: '🇦🇲', name: 'Հայերեն' },
  { code: 'az', flag: '🇦🇿', name: 'Azərbaycanca' },
  { code: 'bn', flag: '🇧🇩', name: 'বাংলা' },
  { code: 'bg', flag: '🇧🇬', name: 'Български' },
  { code: 'zh', flag: '🇨🇳', name: '中文' },
  { code: 'hr', flag: '🇭🇷', name: 'Hrvatski' },
  { code: 'cs', flag: '🇨🇿', name: 'Čeština' },
  { code: 'da', flag: '🇩🇰', name: 'Dansk' },
  { code: 'nl', flag: '🇳🇱', name: 'Nederlands' },
  { code: 'et', flag: '🇪🇪', name: 'Eesti' },
  { code: 'fi', flag: '🇫🇮', name: 'Suomi' },
  { code: 'fr', flag: '🇫🇷', name: 'Français' },
  { code: 'ka', flag: '🇬🇪', name: 'ქართული' },
  { code: 'de', flag: '🇩🇪', name: 'Deutsch' },
  { code: 'el', flag: '🇬🇷', name: 'Ελληνικά' },
  { code: 'he', flag: '🇮🇱', name: 'עברית' },
  { code: 'hi', flag: '🇮🇳', name: 'हिन्दी' },
  { code: 'hu', flag: '🇭🇺', name: 'Magyar' },
  { code: 'it', flag: '🇮🇹', name: 'Italiano' },
  { code: 'ja', flag: '🇯🇵', name: '日本語' },
  { code: 'kk', flag: '🇰🇿', name: 'Қазақша' },
  { code: 'ko', flag: '🇰🇷', name: '한국어' },
  { code: 'lv', flag: '🇱🇻', name: 'Latviešu' },
  { code: 'lt', flag: '🇱🇹', name: 'Lietuvių' },
  { code: 'mk', flag: '🇲🇰', name: 'Македонски' },
  { code: 'no', flag: '🇳🇴', name: 'Norsk' },
  { code: 'fa', flag: '🇮🇷', name: 'فارسی' },
  { code: 'pt', flag: '🇵🇹', name: 'Português' },
  { code: 'ro', flag: '🇷🇴', name: 'Română' },
  { code: 'sr', flag: '🇷🇸', name: 'Српски' },
  { code: 'sk', flag: '🇸🇰', name: 'Slovenčina' },
  { code: 'sl', flag: '🇸🇮', name: 'Slovenščina' },
  { code: 'es', flag: '🇪🇸', name: 'Español' },
  { code: 'sv', flag: '🇸🇪', name: 'Svenska' },
  { code: 'th', flag: '🇹🇭', name: 'ไทย' },
  { code: 'tr', flag: '🇹🇷', name: 'Türkçe' },
  { code: 'uz', flag: '🇺🇿', name: 'Oʻzbekcha' },
  { code: 'vi', flag: '🇻🇳', name: 'Tiếng Việt' },
];

/** The language's own name next to its flag, without the country code. */
export function nativeName(name: string): string {
  return name.replace(/^UA · /, '');
}

/** By the language's own name or its name in the app's language: "deu", "нем" → Deutsch. */
export function findLanguages(typed: string, locale: Locale) {
  const text = typed.trim().toLocaleLowerCase();
  return SPOKEN.filter(
    ({ code, name }) =>
      name.toLocaleLowerCase().includes(text) ||
      languageNames[locale][code].toLocaleLowerCase().includes(text),
  );
}

/** Tap a language: on if it was off, off if it was on; always in the clients' order. */
export function toggleLanguage(list: SavedLanguages, code: SpokenLanguage): SpokenLanguage[] {
  const current = languageList(list);
  const next = current.includes(code) ? current.filter((c) => c !== code) : [...current, code];
  return SPOKEN.map((l) => l.code).filter((c) => next.includes(c));
}

/** Only edited checkboxes override a fresh profile when the specialist returns. */
export type LanguageEdits = Partial<Record<SpokenLanguage, boolean>>;

export function selectedLanguages(saved: SavedLanguages, edits: LanguageEdits): SpokenLanguage[] {
  const current = languageList(saved);
  return SPOKEN.map(({ code }) => code).filter((code) => edits[code] ?? current.includes(code));
}

export function toggleLanguageEdit(
  saved: SavedLanguages,
  edits: LanguageEdits,
  code: SpokenLanguage,
): LanguageEdits {
  const savedValue = languageList(saved).includes(code);
  const nextValue = !(edits[code] ?? savedValue);
  const next = { ...edits };
  if (nextValue === savedValue) delete next[code];
  else next[code] = nextValue;
  return next;
}

/** Selections of checkboxes represent distinct values, regardless of order. */
export function sameSelection(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((value) => right.has(value));
}

/** Did anything change compared with what was saved? (Order does not matter.) */
export function languagesChanged(saved: SavedLanguages, chosen: SpokenLanguage[]): boolean {
  return !sameSelection(languageList(saved), chosen);
}

/** "🇵🇱 🇬🇧" for the profile line; "" when none is chosen. */
export function flags(list: SavedLanguages): string {
  const current = languageList(list);
  return SPOKEN.filter((l) => current.includes(l.code))
    .map((l) => l.flag)
    .join(' ');
}

/** Keep the check inside the pending cache entry so a reopened profile waits for it too. */
export async function saveLanguages(
  api: Pick<BusinessApi, 'staff' | 'setStaffLanguages'>,
  org: string,
  location: string,
  staffId: string,
  chosen: SpokenLanguage[],
) {
  try {
    return await api.setStaffLanguages(org, location, staffId, chosen);
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw error;
    const staff = await api.staff(org, location);
    if (!Array.isArray(staff)) throw error;
    const mine = staff.find((row) => row?.id === staffId);
    if (!Array.isArray(mine?.languages) || languagesChanged(mine.languages, chosen)) throw error;
    return mine;
  }
}
