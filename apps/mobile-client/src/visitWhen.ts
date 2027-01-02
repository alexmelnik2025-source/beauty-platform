import { todayIn, type ClientAppointment, type Locale } from './api';
import { parseInstant } from './format';
import { fill } from './i18n';
import { pluralForm } from './plural';
import { durationText } from './salon';
import { visitWhenWords } from './visitWhenWords';

type Timed = Pick<ClientAppointment, 'start' | 'date' | 'timezone'>;

/** Days from today to the visit by the salon's calendar; 0 = today (or already going on). */
export function daysUntil(visit: Timed, now = Date.now()): number {
  const today = todayIn(visit.timezone, new Date(now));
  return Math.max(0, Math.round((Date.parse(visit.date) - Date.parse(today)) / 86_400_000));
}

/** "za 3 dni", "jutro", "Dzisiaj, za 1 godz. 20 min"; just "Dzisiaj" once it has started. */
export function whenText(
  visit: Timed,
  locale: Locale,
  units: { h: string; min: string },
  now = Date.now(),
): string {
  const words = visitWhenWords[locale];
  const days = daysUntil(visit, now);
  if (days === 1) return words.tomorrow;
  if (days > 1) {
    const forms: Partial<Record<string, string>> & { other: string } = words.days;
    return fill(forms[pluralForm(locale, days)] ?? forms.other, { n: String(days) });
  }
  const minutes = Math.ceil((parseInstant(visit.start) - now) / 60_000);
  if (!(minutes > 0)) return words.today;
  return `${words.today}, ${fill(words.in, { time: durationText(minutes, units) })}`;
}
