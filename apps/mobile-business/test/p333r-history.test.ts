import { expect, it } from 'vitest';
import { appendPage, historyLine, historyTitle, type HistoryEntry } from '../src/history';
import { DICTIONARIES } from '../src/i18n';

const t = DICTIONARIES.pl;
const sparse = { id: '1', action: 'service.updated' } as HistoryEntry;

it('keeps the translated action and system attribution when details are missing', () => {
  expect(historyTitle(sparse, t)).toBe(t.history.actions['service.updated']);
  expect(historyLine(sparse, t, 'pl', 'Europe/Warsaw')).toBe(t.history.system);
});

it('omits blank names and invalid dates without leaving separators', () => {
  const entry = {
    ...sparse,
    entityName: '  ',
    actor: { id: 'a', name: 'Ada' },
    at: '',
    date: '2026-02-29',
  };
  expect(historyTitle(entry, t)).toBe(t.history.actions['service.updated']);
  expect(historyLine(entry, t, 'pl', 'Europe/Warsaw')).toBe('Ada');
});

it('keeps the original details when a repeated page contains sparse duplicates', () => {
  const shown = { ...sparse, entityName: 'Cut' };
  const older = { ...sparse, id: '2' };
  const page = [sparse, older, older];
  expect(appendPage(appendPage([shown], page), page)).toEqual([shown, older]);
});
