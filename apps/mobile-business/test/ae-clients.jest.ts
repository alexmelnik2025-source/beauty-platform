import { expect, it, jest } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { emptyClients } from '../src/screens/ClientsScreen';
import { appendClients } from '../src/clients';
import type { CustomerList } from '../src/api';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

it.each(LOCALES)(
  'distinguishes an empty address book, search and overlapping filters in %s',
  (locale) => {
    const c = DICTIONARIES[locale].clients;
    expect(new Set([c.emptyHint, c.searchHint, c.filtersHint]).size).toBe(3);
    expect(emptyClients(c, { inactiveDays: 0, tag: '', once: false })).toEqual({
      message: c.none,
      hint: c.emptyHint,
    });
    expect(emptyClients(c, { tag: 'VIP' })).toEqual({ message: c.none, hint: c.filtersHint });
    expect(emptyClients(c, { newDays: 30 })).toEqual({
      message: c.newcomersNone,
      hint: c.filtersHint,
    });
    expect(emptyClients(c, { newDays: 30, tag: 'VIP' })).toEqual({
      message: c.none,
      hint: c.filtersHint,
    });
    expect(emptyClients(c, { newDays: 30, search: 'Ada' })).toEqual({
      message: c.none,
      hint: c.searchHint,
    });
  },
);

it('preserves memoized rows when loading an overlapping page after 1000 clients', () => {
  const rows: CustomerList = Array.from({ length: 1050 }, (_, i) => ({
    id: String(i),
    name: 'Anna',
    phone: null,
    email: null,
    note: null,
    birthday: null,
    tags: null,
    anonymizedAt: null,
    locale: 'pl',
    version: 1,
    createdAt: '',
  }));
  const list = appendClients(
    rows.slice(0, 1000),
    rows.slice(990).map((row) => ({ ...row })),
  );
  expect(list).toHaveLength(1050);
  expect(list[999]).toBe(rows[999]);
  expect(list[1049]?.id).toBe('1049');
});

it('refreshes only the changed namesake on overlapping pages of 5000 clients', () => {
  const rows: CustomerList = Array.from({ length: 5000 }, (_, i) => ({
    id: String(i),
    name: 'Anna',
    phone: '+48600100200',
    email: null,
    note: null,
    birthday: null,
    tags: [],
    anonymizedAt: null,
    locale: 'pl',
    version: 1,
    createdAt: '',
  }));
  let list: CustomerList = [];
  for (let i = 0; i < rows.length; i += 50) list = appendClients(list, rows.slice(i, i + 50));
  const updated = { ...rows[4999]!, version: 2, phone: '+48600100201' };
  const result = appendClients(list, [updated, rows[4999]!]);
  expect(result).toHaveLength(5000);
  expect(result[4998]).toBe(rows[4998]);
  expect(result[4999]).toBe(updated);
  expect(list[4999]).toBe(rows[4999]);
});
