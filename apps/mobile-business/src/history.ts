import { clockOptions, intlLocale } from './american';
import type { AuditLog } from './api';
import { DEFAULT_TIME_ZONE, isScheduleDate, salonFormatter, type DayLocale } from './day';
import { fill, type Dictionary } from './i18n';

/**
 * "Dziennik zmian" in the business app (task 150; in the cabinet — task 23): who changed what in
 * the salon and when, newest first. No React Native here — tested in Vitest (test/history.test.ts).
 * Only the owner sees it; the server refuses everyone else (403).
 */

export type HistoryEntry = AuditLog['items'][number];

/** Only the owner opens the change log (the API says the same). */
export function mayViewHistory(role: 'owner' | 'manager' | 'staff'): boolean {
  return role === 'owner';
}

/** An older page is added below; an entry already shown is not repeated. */
export function appendPage(shown: HistoryEntry[], page: HistoryEntry[]): HistoryEntry[] {
  const seen = new Set(shown.map((e) => e.id));
  const entries = [...shown];
  for (const entry of page) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    entries.push(entry);
  }
  return entries;
}

/** "Zmieniono usługę: Strzyżenie" — an action we do not know yet is shown as it is. */
export function historyTitle(entry: HistoryEntry, t: Dictionary): string {
  const code = typeof entry.action === 'string' ? entry.action.trim() : '';
  const translated = t.history.actions[code];
  const action = typeof translated === 'string' ? translated : code || t.history.otherChange;
  return typeof entry.entityName === 'string' && entry.entityName.trim()
    ? `${action}: ${entry.entityName}`
    : action;
}

export function historyFormatters(locale: DayLocale, timeZone: string) {
  const options = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...clockOptions(locale),
  } as const;
  return {
    timestamp:
      salonFormatter(timeZone, options, intlLocale(locale)) ??
      new Intl.DateTimeFormat(intlLocale(locale), { ...options, timeZone: DEFAULT_TIME_ZONE }),
    exportDate: new Intl.DateTimeFormat(intlLocale(locale), { timeZone: 'UTC' }),
    day: new Intl.DateTimeFormat(intlLocale(locale), {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }),
  };
}

/**
 * "Aleksander · 5 lis 2026, 14:05 · dzień: pt., 7 lis" — who, when (in the salon's time zone)
 * and, for a schedule change, which day it is about.
 */
export function historyLine(
  entry: HistoryEntry,
  t: Dictionary,
  locale: DayLocale,
  timeZone: string,
  formatters = historyFormatters(locale, timeZone),
): string {
  const actor = entry.actor?.name ?? t.history.system;
  const parts = typeof actor === 'string' && actor.trim() ? [actor] : [];
  // Date.parse fills in missing components and rolls impossible dates forward.
  if (
    typeof entry.at === 'string' &&
    /^[Tt ]\d{2}:\d{2}/.test(entry.at.slice(10)) &&
    isScheduleDate(entry.at.slice(0, 10))
  ) {
    const when = Date.parse(entry.at);
    if (Number.isFinite(when)) parts.push(formatters.timestamp.format(when));
  }
  if (entry.date && isScheduleDate(entry.date)) {
    parts.push(fill(t.history.day, { date: formatters.day.format(new Date(entry.date)) }));
  }
  if (entry.visitExport) {
    const { from, to, count } = entry.visitExport;
    const date = formatters.exportDate.format;
    parts.push(
      from === to ? date(new Date(from)) : `${date(new Date(from))} – ${date(new Date(to))}`,
    );
    parts.push(fill(t.history.exportRows, { count: String(count) }));
  }
  return parts.join(' · ');
}
