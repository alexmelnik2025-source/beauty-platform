import type { Locale } from './api';
import { LOCALE_TAGS } from './format';

/**
 * "Mój dzień urodzin" (owner 26.12.2026): the client types the day and the month, never the
 * year. The server keeps "MM-DD". No React Native here — tested in Vitest.
 */

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const SQ_MONTHS = [
  'janar',
  'shkurt',
  'mars',
  'prill',
  'maj',
  'qershor',
  'korrik',
  'gusht',
  'shtator',
  'tetor',
  'nëntor',
  'dhjetor',
];

function whole(text: string): number {
  const typed = text.trim();
  return /^\d{1,2}$/.test(typed) ? Number(typed) : NaN;
}

/** "MM-DD" from what was typed, or the field to correct. 29 February is a day. */
export function birthdayFromFields(
  day: string,
  month: string,
): { birthday: string } | { problem: 'day' | 'month' } {
  const m = whole(month);
  const d = whole(day);
  if (!(d >= 1 && d <= 31)) return { problem: 'day' };
  if (!(m >= 1 && m <= 12)) return { problem: 'month' };
  if (d > DAYS_IN_MONTH[m - 1]!) return { problem: 'day' };
  return { birthday: `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

function parts(birthday: string | null | undefined): { day: number; month: number } | null {
  const match = typeof birthday === 'string' ? /^(\d{2})-(\d{2})$/.exec(birthday) : null;
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1]!
    ? { day, month }
    : null;
}

/** What the two fields start with: "10" and "1" for "01-10"; empty when there is no date. */
export function birthdayFields(birthday: string | null | undefined): {
  day: string;
  month: string;
} {
  const saved = parts(birthday);
  return saved ? { day: String(saved.day), month: String(saved.month) } : { day: '', month: '' };
}

/** "10 stycznia" — the day and month in the app's language; null when there is no date. */
export function birthdayText(birthday: string | null | undefined, locale: Locale): string | null {
  const saved = parts(birthday);
  if (!saved) return null;
  // Browsers and some phones have no Albanian month names ("M01 10"): the app's own.
  if (locale === 'sq') return `${saved.day} ${SQ_MONTHS[saved.month - 1]}`;
  // A leap year, so 29 February is shown as itself.
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  }).format(new Date(Date.UTC(2028, saved.month - 1, saved.day)));
}

type Profile = { id: string; birthday?: string | null };
type Edit = {
  id: string;
  profile?: WeakSet<Profile>;
  saved?: string | null;
};

type ProfileState = Edit & {
  original: Profile['birthday'];
  fallback?: string | null;
};

// Reopening the row reuses the same profile. Do not retain the client object.
let current: ProfileState | undefined;
let pending: Edit | undefined;

export function knownBirthday(person: Profile): string | null {
  const { id, birthday } = person;
  const fromProfile = birthday && parts(birthday) ? birthday : null;
  if (typeof id !== 'string' || !id.trim()) {
    current = pending = undefined;
    return fromProfile;
  }

  // A late confirmation can only update the object that initiated the edit.
  if (pending?.id === id && pending.profile?.has(person) && pending.saved !== undefined)
    return pending.saved;

  if (current?.id === id && current.profile?.has(person) && current.original === birthday)
    return current.saved === undefined ? fromProfile : current.saved;

  const prior = current?.id === id ? current : undefined;
  // Older servers omit the field. A partial read can be followed by the
  // original date again. Explicit null and changed dates always supersede it.
  const fallback = birthday === undefined ? prior?.original : undefined;
  const restored = fromProfile && prior?.fallback === fromProfile;
  let saved = restored ? prior.saved : undefined;
  if (birthday === undefined && pending?.id === id && !pending.profile) saved = pending.saved;

  // Drop the previous date on account switch, keeping only a weak identity
  // for a write still in flight.
  pending = current && !prior ? { id: current.id, profile: current.profile } : undefined;
  current = {
    id,
    profile: new WeakSet([person]),
    original: birthday,
    fallback: restored ? fromProfile : fallback,
    saved,
  };
  return saved === undefined ? fromProfile : saved;
}

export function rememberBirthday(personId: string, birthday: string | null): void {
  if (typeof personId !== 'string' || !personId.trim()) return;
  const saved = birthday && parts(birthday) ? birthday : null;
  if (current?.id === personId) current.saved = saved;
  else if (pending?.id === personId) pending.saved = saved;
  else pending = { id: personId, saved };
}
