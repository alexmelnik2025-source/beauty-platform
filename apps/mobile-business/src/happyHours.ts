import { columnWeekday } from './day';
import type { HappyHourRule, HappyHours, Locale } from './api';

/**
 * "Happy hours" in the business app (task 99): cheaper hours of the salon — the list, a new
 * rule and removing one. The server keeps the whole list and replaces it at once. No React
 * Native here — tested in Vitest (test/happyHours.test.ts).
 */

export type Rule = HappyHours['rules'][number];

/** The replace-list endpoint accepts at most twenty rules for one location. */
export function canAddPromotion(rules: Rule[] | null): boolean {
  return rules !== null && rules.length < 20;
}

const INTL_LOCALE = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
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
} as const;

/** Short weekday names, Monday (1) to Sunday (7): "pon.", "wt."… */
export function shortWeekday(weekday: number, locale: Locale): string {
  // 2026-11-02 is a Monday.
  return columnWeekday(
    new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: 'UTC', weekday: 'short' }).format(
      new Date(Date.UTC(2026, 10, 1 + weekday, 12)),
    ),
    locale,
  );
}

/** "Codziennie" for all seven days, else the days in order: "wt., czw." */
export function daysText(weekdays: number[], locale: Locale, everyDay: string): string {
  const days = [...new Set(weekdays)].filter((day) => WEEKDAYS.includes(day)).sort((a, b) => a - b);
  if (days.length === 7) return everyDay;
  return days.map((d) => shortWeekday(d, locale)).join(', ');
}

/** Names for the ids of a rule; empty list = everyone (`all`). Use a separate label for missing entries when supplied. */
export function namesText(
  ids: string[],
  names: Map<string, string> | null,
  all: string,
  missing?: string,
): string {
  if (ids.length === 0) return all;
  if (!names) return '…';
  const known = ids.map((id) => names.get(id) || missing).filter((n): n is string => !!n);
  return known.length > 0 ? known.join(', ') : all;
}

/** "9:00" → "09:00", "24:00" is valid only as an end; null when it is not a time of day on a 5-minute mark. */
export function parseClock(text: string, endpoint: 'start' | 'end' = 'end'): string | null {
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(text.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 24 || m > 59 || (h === 24 && (m !== 0 || endpoint === 'start')) || m % 5 !== 0)
    return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export type RuleProblem = 'days' | 'clock' | 'hours' | 'percent';

/** Checks the "Dodaj" form; staff are optional (none = everyone). */
export function newRule(form: {
  weekdays: number[];
  start: string;
  end: string;
  percent: string;
  staffIds: string[];
}): { ok: true; rule: HappyHourRule } | { ok: false; problem: RuleProblem } {
  if (
    form.weekdays.length === 0 ||
    form.weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
  ) {
    return { ok: false, problem: 'days' };
  }
  const start = parseClock(form.start, 'start');
  const end = parseClock(form.end);
  if (!start || !end) return { ok: false, problem: 'clock' };
  if (start >= end) return { ok: false, problem: 'hours' };
  const percent = discountPercent(form.percent);
  if (percent === null) return { ok: false, problem: 'percent' };
  return {
    ok: true,
    rule: {
      weekdays: [...new Set(form.weekdays)].sort((a, b) => a - b),
      start,
      end,
      discountPercent: percent,
      staffIds: form.staffIds,
      serviceIds: [],
    },
  };
}

export function newLastMinuteRule(form: {
  hours: string;
  percent: string;
  staffIds: string[];
}): { ok: true; rule: HappyHourRule } | { ok: false; problem: 'lastMinuteHours' | 'percent' } {
  const lastMinuteHours = Number(form.hours.trim());
  if (!/^\d+$/.test(form.hours.trim()) || lastMinuteHours < 1 || lastMinuteHours > 72) {
    return { ok: false, problem: 'lastMinuteHours' };
  }
  const percent = discountPercent(form.percent);
  if (percent === null) return { ok: false, problem: 'percent' };
  return {
    ok: true,
    rule: {
      kind: 'lastMinute',
      lastMinuteHours,
      discountPercent: percent,
      staffIds: form.staffIds,
      serviceIds: [],
    },
  };
}

function discountPercent(text: string): number | null {
  const digits = text.trim().replace(/%$/, '').trimEnd();
  if (!/^\d+$/.test(digits)) return null;
  const amount = Number(digits);
  return amount >= 1 && amount <= 90 ? amount : null;
}

/** The list to save: what the server has (without its ids), optionally minus one, plus a new one. */
export function rulesToSave(
  current: Rule[],
  change: { remove?: string; add?: HappyHourRule },
): HappyHourRule[] {
  const kept = current
    .filter((r) => r.id !== change.remove)
    .map((r) => ({
      weekdays: promotionWeekdays(r),
      start: r.start,
      end: r.end,
      discountPercent: r.discountPercent,
      // Task Q7: a "Last Minute" rule stays one when the list is saved again.
      kind: r.kind,
      lastMinuteHours: r.lastMinuteHours,
      staffIds: r.staffIds,
      serviceIds: r.serviceIds,
    }));
  return change.add ? [...kept, change.add] : kept;
}

// Only Last Minute can omit its schedule. Some responses echo [] for all days,
// but the replace-list endpoint requires at least one weekday when supplied.
function promotionWeekdays(rule: HappyHourRule) {
  return rule.kind === 'lastMinute' && !rule.weekdays?.length ? [...WEEKDAYS] : rule.weekdays;
}

function promotionKey(rule: HappyHourRule) {
  const lastMinute = rule.kind === 'lastMinute';
  return JSON.stringify([
    rule.kind ?? 'hours',
    rule.lastMinuteHours ?? null,
    [...(promotionWeekdays(rule) ?? [])].sort(),
    rule.start ?? (lastMinute ? '00:00' : null),
    rule.end ?? (lastMinute ? '24:00' : null),
    rule.discountPercent,
    [...rule.staffIds].sort(),
    [...rule.serviceIds].sort(),
  ]);
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

/** The server recreates every id on PUT. Match the original contents after a concurrent edit. */
export function mergePromotion(current: Rule[], change: { add: HappyHourRule } | { remove: Rule }) {
  if ('add' in change) {
    const key = promotionKey(change.add);
    if (current.some((rule) => promotionKey(rule) === key)) return null;
    return rulesToSave(current, change);
  }
  const key = promotionKey(change.remove);
  const matches = current.filter((rule) => promotionKey(rule) === key);
  const target = matches.find((rule) => rule.id === change.remove.id) ?? matches[0];
  return target ? rulesToSave(current, { remove: target.id }) : null;
}
