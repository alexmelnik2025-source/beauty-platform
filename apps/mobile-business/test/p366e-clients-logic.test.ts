import { expect, it } from 'vitest';
import type { CustomerList } from '../src/api';
import { appendClients, clientSearchText } from '../src/clients';

const client: CustomerList[number] = {
  id: 'a',
  name: 'Ївга Коваль',
  locale: 'uk',
  phone: '+380671234567',
  email: 'ivha@example.org',
  birthday: '03-15',
  note: 'VIP',
  tags: ['VIP'],
  anonymizedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  version: 3,
};

it('handles an empty first page and keeps loaded clients on an empty final page', () => {
  expect(appendClients([], [])).toEqual([]);
  expect(appendClients([client], [])).toEqual([client]);
});

it.each(['Łucja Żak-Górska', 'Ївга Лук’яненко-Коваль'])(
  'recomposes %s without losing name punctuation or spaces',
  (name) => {
    expect(clientSearchText('  ' + name.normalize('NFD') + '  ')).toBe(name);
  },
);

it.each([
  ['+380671234567', '+380671234567'],
  ['+38 (067) 123‐45‒67', '+380671234567'],
  ['(067)\u202f123–45–67', '0671234567'],
  ['00 380 67 123 45 67', '00380671234567'],
  ['+38 (067) 123-45-67 доб. 2', '+38 (067) 123-45-67 доб. 2'],
])('only compacts a standalone phone and keeps its prefix in %s', (input, expected) => {
  expect(clientSearchText(input)).toBe(expected);
});

it('hides omitted fields without replacing known details with an unversioned duplicate', () => {
  const partial = {
    id: client.id,
    name: 'Old name',
    phone: '000',
    tags: ['old'],
  } as CustomerList[number];
  const current = { ...client };
  const result = appendClients([current], [partial, client]);
  expect(result).toEqual([{ ...client, email: null, birthday: null, note: null }]);
  expect(current).toEqual(client);
});

it('keeps the first position and newest version across interleaved duplicates on one page', () => {
  const other = { ...client, id: 'b' };
  const latest = { ...client, version: 5, name: 'Ївга Лисенко' };
  const stale = { ...client, version: 4, phone: null };
  expect(appendClients([], [client, other, latest, stale, other])).toEqual([latest, other]);
});
