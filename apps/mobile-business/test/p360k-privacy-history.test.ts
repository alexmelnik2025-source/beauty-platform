import { expect, it, vi } from 'vitest';
import type { CustomerExport } from '../src/api';
import { shareExport } from '../src/clientPrivacy';
import { historyFormatters, historyTitle, type HistoryEntry } from '../src/history';
import { DICTIONARIES } from '../src/i18n';
import { legalBlocks, markValues } from '../src/legalText';

it('skips blank lines and empty table rows without swallowing the next paragraph', () => {
  const empty = ' \t\r\n| Purpose | Basis |\r\n| :--- | ---: |\r\n|   |   |\r\n';
  expect(legalBlocks(empty)).toEqual([]);
  expect(legalBlocks('1. Terms\r\n' + empty + '\r\nPrivacy')).toEqual([
    { kind: 'item', mark: '1.', text: 'Terms' },
    { kind: 'text', text: 'Privacy' },
  ]);
});

it('creates no spans for empty text and ignores blank salon details in foreign text', () => {
  const values = [null, undefined, ' ', '\t'];
  expect(markValues('', values)).toEqual([]);
  expect(markValues('利用 規約', values)).toEqual([{ text: '利用 規約', filled: false }]);
});

const data: CustomerExport = {
  exportedAt: '2026-03-01T10:00:00Z',
  salon: { name: 'Studio' },
  client: {
    id: 'c1',
    name: 'Ada',
    phone: '',
    email: null,
    language: 'sq',
    note: null,
    tags: [],
    birthday: null,
    createdAt: '2026-01-01T09:00:00Z',
  },
  consents: [],
  visits: [],
  loyalty: [],
  vouchers: [],
  voucherOrders: [],
  orders: [],
};

it('shares hidden contacts unchanged and preserves a client language outside the salon UI', async () => {
  const native = vi.fn(async (_payload: { message: string }) => ({ action: 'sharedAction' }));
  await expect(shareExport('c1', data, { native })).resolves.toBe('shared');
  expect(JSON.parse(native.mock.calls[0]![0].message).client).toMatchObject({
    phone: '',
    email: null,
    language: 'sq',
  });
});

it('blocks an export even when both client IDs match but contain only whitespace', async () => {
  const id = ' \t';
  const download = vi.fn();
  const native = vi.fn();
  const anonymous = { ...data, client: { ...data.client, id } };
  await expect(shareExport(id, anonymous, { download, native })).resolves.toBe('failed');
  expect(download).not.toHaveBeenCalled();
  expect(native).not.toHaveBeenCalled();
});

it('shows only the trimmed unknown action when the client name is hidden', () => {
  const entry: HistoryEntry = {
    id: 'event',
    at: '2026-01-01T10:00:00Z',
    action: '  customer.future_event\t',
    entityType: 'customer',
    entityId: 'private-id',
    entityName: null,
    actor: null,
    fields: ['phone', 'email'],
    date: null,
  };
  expect(historyTitle(entry, DICTIONARIES.uk)).toBe('customer.future_event');
});

it('keeps salon time and the UTC schedule day for an unknown saved language', () => {
  const { timestamp, day } = historyFormatters(
    'zz' as Parameters<typeof historyFormatters>[0],
    'Asia/Tokyo',
  );
  const instant = Date.parse('2026-12-31T23:30:00Z');
  expect(timestamp.format(instant)).toContain('2027');
  expect(day.format(instant)).toBe(
    new Intl.DateTimeFormat(undefined, {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(instant),
  );
});
