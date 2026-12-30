import { expect, it } from 'vitest';
import {
  appendPage,
  historyFormatters,
  historyLine,
  historyTitle,
  type HistoryEntry,
} from '../src/history';
import { DICTIONARIES } from '../src/i18n';

function entry(id: string): HistoryEntry {
  return {
    id,
    action: 'service.updated',
    at: '2026-12-28T23:25:00Z',
    actor: null,
    entityType: 'service',
    entityId: null,
    entityName: null,
    fields: null,
    date: null,
  };
}

it.each([50, 100])('keeps all distinct changes across full pages of %i', (size) => {
  const page = (start: number) => Array.from({ length: size }, (_, i) => entry(String(start + i)));
  const first = page(0);
  const older = page(size - 1);
  older[0]!.entityName = 'Older copy';
  const combined = appendPage(first, older);
  expect(combined).toEqual([...first, ...older.slice(1)]);
  expect(combined).toHaveLength(2 * size - 1);
  expect(appendPage(combined, older)).toEqual(combined);
  expect(appendPage(combined, [])).toEqual(combined);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'omits empty names and stray separators in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const change = entry('1');
    const zone = 'Europe/Warsaw';
    const timestamp = historyFormatters(locale, zone).timestamp.format(new Date(change.at));
    expect(historyLine({ ...change, actor: { id: 'a', name: '  ' } }, t, locale, zone)).toBe(
      timestamp,
    );
    expect(historyTitle({ ...change, entityName: '  ' }, t)).toBe(historyTitle(change, t));
  },
);
