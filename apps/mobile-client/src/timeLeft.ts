import { todayIn, type ClientAppointment, type Locale } from './api';
import { fill } from './i18n';
import { timeLeftWords } from './locales/timeLeftWords';
import { pluralForm } from './plural';
import { durationText } from './salon';

/**
 * "in 3 days", "tomorrow" or "today, in 1 h 20 min", by the salon's calendar. Lower case, to go on
 * in a sentence; null once the visit has started.
 */
export function timeLeft(
  visit: Pick<ClientAppointment, 'start' | 'date' | 'timezone'>,
  locale: Locale,
  units: { h: string; min: string },
  now = Date.now(),
): string | null {
  const left = Date.parse(visit.start) - now;
  if (!(left > 0)) return null;
  let today: string;
  try {
    today = todayIn(visit.timezone, new Date(now));
  } catch {
    return null;
  }
  const days = Math.round((Date.parse(visit.date) - Date.parse(today)) / 86_400_000);
  if (!Number.isFinite(days)) return null;
  const words = timeLeftWords[locale];
  if (days < 1)
    return `${words.today}, ${fill(words.soon, { time: durationText(Math.ceil(left / 60_000), units) })}`;
  if (days === 1) return words.tomorrow;
  const form = pluralForm(locale, days);
  return fill(words.days[form === 'many' ? 'other' : form], { days: String(days) });
}

/** "In 3 days": the same on its own. */
export function startsUpper(text: string, locale: Locale) {
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}
