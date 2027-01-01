import { clockText, intlLocale } from './american';
import type { Locale } from './api';
import { addDays } from './day';
import { fill } from './i18n';
import { pluralForm } from './plural';
import type { SettingsWords } from './locales/settingsWords';

/**
 * «Правила записи» (owner 01.01.2027): four rows that explain themselves with an example.
 * No React Native here — tested in Vitest (test/booking-rules.test.ts).
 */
type Words = SettingsWords['rules'];
export type RuleUnit = 'minute' | 'hour' | 'day';
export const UNIT_MINUTES: Record<RuleUnit, number> = { minute: 1, hour: 60, day: 1440 };
export const WEEK_MINUTES = 7 * 1440;

/** The form after "przed" / "за" / "на" — the accusative. */
const units: Record<Locale, Record<RuleUnit, { one: string; few?: string; many: string }>> = {
  pl: {
    minute: { one: 'minutę', few: 'minuty', many: 'minut' },
    hour: { one: 'godzinę', few: 'godziny', many: 'godzin' },
    day: { one: 'dzień', few: 'dni', many: 'dni' },
  },
  uk: {
    minute: { one: 'хвилину', few: 'хвилини', many: 'хвилин' },
    hour: { one: 'годину', few: 'години', many: 'годин' },
    day: { one: 'день', few: 'дні', many: 'днів' },
  },
  ru: {
    minute: { one: 'минуту', few: 'минуты', many: 'минут' },
    hour: { one: 'час', few: 'часа', many: 'часов' },
    day: { one: 'день', few: 'дня', many: 'дней' },
  },
  en: {
    minute: { one: 'minute', many: 'minutes' },
    hour: { one: 'hour', many: 'hours' },
    day: { one: 'day', many: 'days' },
  },
  lt: {
    minute: { one: 'minutę', few: 'minutes', many: 'minučių' },
    hour: { one: 'valandą', few: 'valandas', many: 'valandų' },
    day: { one: 'dieną', few: 'dienas', many: 'dienų' },
  },
  de: {
    minute: { one: 'Minute', few: 'Minuten', many: 'Minuten' },
    hour: { one: 'Stunde', few: 'Stunden', many: 'Stunden' },
    day: { one: 'Tag', few: 'Tage', many: 'Tage' },
  },
  fr: {
    minute: { one: 'minute', few: 'minutes', many: 'minutes' },
    hour: { one: 'heure', few: 'heures', many: 'heures' },
    day: { one: 'jour', few: 'jours', many: 'jours' },
  },
  es: {
    minute: { one: 'minuto', few: 'minutos', many: 'minutos' },
    hour: { one: 'hora', few: 'horas', many: 'horas' },
    day: { one: 'día', few: 'días', many: 'días' },
  },
  it: {
    minute: { one: 'minuto', few: 'minuti', many: 'minuti' },
    hour: { one: 'ora', few: 'ore', many: 'ore' },
    day: { one: 'giorno', few: 'giorni', many: 'giorni' },
  },
  pt: {
    minute: { one: 'minuto', few: 'minutos', many: 'minutos' },
    hour: { one: 'hora', few: 'horas', many: 'horas' },
    day: { one: 'dia', few: 'dias', many: 'dias' },
  },
  lv: {
    minute: { one: 'minūti', few: 'minūtes', many: 'minūtes' },
    hour: { one: 'stundu', few: 'stundas', many: 'stundas' },
    day: { one: 'dienu', few: 'dienas', many: 'dienas' },
  },
  et: {
    minute: { one: 'minut', few: 'minutit', many: 'minutit' },
    hour: { one: 'tund', few: 'tundi', many: 'tundi' },
    day: { one: 'päev', few: 'päeva', many: 'päeva' },
  },
  cs: {
    minute: { one: 'minutu', few: 'minuty', many: 'minut' },
    hour: { one: 'hodinu', few: 'hodiny', many: 'hodin' },
    day: { one: 'den', few: 'dny', many: 'dní' },
  },
  sk: {
    minute: { one: 'minútu', few: 'minúty', many: 'minút' },
    hour: { one: 'hodinu', few: 'hodiny', many: 'hodín' },
    day: { one: 'deň', few: 'dni', many: 'dní' },
  },
  nl: {
    minute: { one: 'minuut', few: 'minuten', many: 'minuten' },
    hour: { one: 'uur', few: 'uur', many: 'uur' },
    day: { one: 'dag', few: 'dagen', many: 'dagen' },
  },
  ro: {
    minute: { one: 'minut', few: 'minute', many: 'de minute' },
    hour: { one: 'oră', few: 'ore', many: 'de ore' },
    day: { one: 'zi', few: 'zile', many: 'de zile' },
  },
  bg: {
    minute: { one: 'минута', few: 'минути', many: 'минути' },
    hour: { one: 'час', few: 'часа', many: 'часа' },
    day: { one: 'ден', few: 'дни', many: 'дни' },
  },
  hr: {
    minute: { one: 'minutu', few: 'minute', many: 'minuta' },
    hour: { one: 'sat', few: 'sata', many: 'sati' },
    day: { one: 'dan', few: 'dana', many: 'dana' },
  },
  sl: {
    minute: { one: 'min', few: 'min', many: 'min' },
    hour: { one: 'h', few: 'h', many: 'h' },
    day: { one: 'dan', few: 'dni', many: 'dni' },
  },
  da: {
    minute: { one: 'minut', few: 'minutter', many: 'minutter' },
    hour: { one: 'time', few: 'timer', many: 'timer' },
    day: { one: 'dag', few: 'dage', many: 'dage' },
  },
  sv: {
    minute: { one: 'minut', many: 'minuter' },
    hour: { one: 'timme', many: 'timmar' },
    day: { one: 'dag', many: 'dagar' },
  },
  fi: {
    minute: { one: 'minuutti', few: 'minuuttia', many: 'minuuttia' },
    hour: { one: 'tunti', few: 'tuntia', many: 'tuntia' },
    day: { one: 'päivä', few: 'päivää', many: 'päivää' },
  },
  el: {
    minute: { one: 'λεπτό', few: 'λεπτά', many: 'λεπτά' },
    hour: { one: 'ώρα', few: 'ώρες', many: 'ώρες' },
    day: { one: 'ημέρα', few: 'ημέρες', many: 'ημέρες' },
  },
  hu: {
    minute: { one: 'perc', few: 'perc', many: 'perc' },
    hour: { one: 'óra', few: 'óra', many: 'óra' },
    day: { one: 'nap', few: 'nap', many: 'nap' },
  },
};

/** The largest unit that gives a whole number: 120 → 2 hours, 90 → 90 minutes. */
export function ruleUnit(minutes: number): { n: number; unit: RuleUnit } {
  const unit = minutes % 1440 === 0 ? 'day' : minutes % 60 === 0 ? 'hour' : 'minute';
  return { n: minutes / UNIT_MINUTES[unit], unit };
}

export function countText(n: number, unit: RuleUnit, locale: Locale): string {
  const forms = units[locale][unit];
  const form = pluralForm(locale, n);
  return `${n} ${form === 'one' ? forms.one : form === 'few' ? (forms.few ?? forms.many) : forms.many}`;
}

function period(minutes: number, locale: Locale): string {
  const { n, unit } = ruleUnit(minutes);
  return countText(n, unit, locale);
}

/** "за 1 час" — the value on the right of a row. */
export function beforeText(minutes: number, w: Words, locale: Locale): string {
  return minutes > 0 ? fill(w.before, { n: period(minutes, locale) }) : w.beforeZero;
}

/** "За 1 час до визита" — one of the choices. */
export function beforeVisitText(minutes: number, w: Words, locale: Locale): string {
  return minutes > 0 ? fill(w.beforeVisit, { n: period(minutes, locale) }) : w.visitZero;
}

/** The last moment for a visit at 15:00: "14:00", "15:00 накануне". */
function latest(minutes: number, w: Words, locale: Locale): string {
  const at = 15 * 60 - minutes;
  const days = Math.ceil(-at / 1440);
  const clock = at + Math.max(0, days) * 1440;
  const time = `${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`;
  if (days <= 0) return time;
  return days === 1
    ? fill(w.dayBefore, { time })
    : fill(w.daysBefore, { time, days: countText(days, 'day', locale) });
}

export function leadExample(minutes: number, w: Words, locale: Locale): string {
  return minutes > 0
    ? clockText(fill(w.leadExample, { time: latest(minutes, w, locale) }))
    : w.leadZero;
}

export function deadlineExample(minutes: number, w: Words, locale: Locale): string {
  return minutes > 0
    ? clockText(fill(w.deadlineExample, { time: latest(minutes, w, locale) }))
    : w.deadlineZero;
}

/** Counted from today in the salon: 15 January + 30 days = 14 February. */
export function horizonExample(days: number, today: string, w: Words, locale: Locale): string {
  const last = addDays(today, days);
  const date = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    ...(last.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(new Date(last));
  return fill(w.horizonExample, { date });
}

/** "10:00, 10:05, 10:10…" */
export function stepExample(minutes: number): string {
  const times = [0, 1, 2].map((i) => {
    const at = 600 + i * minutes;
    return `${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`;
  });
  return times.join(', ') + '…';
}

/** A whole number typed for «Другое…», in minutes; null when it is not allowed. */
export function typedMinutes(text: string, unit: RuleUnit): number | null {
  if (!/^\d{1,5}$/.test(text.trim())) return null;
  const minutes = Number(text) * UNIT_MINUTES[unit];
  return minutes <= WEEK_MINUTES ? minutes : null;
}

export function typedDays(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const days = Number(text);
  return days >= 1 && days <= 365 ? days : null;
}
