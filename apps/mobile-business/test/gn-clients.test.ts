import { describe, expect, it } from 'vitest';
import type { CustomerList } from '../src/api';
import { appendClients, clientSearchText } from '../src/clients';

describe('client search and overlapping pages', () => {
  it('preserves Polish letters, names and email addresses and compacts phone numbers', () => {
    expect(clientSearchText('  Łukasz Żółć '.normalize('NFD'))).toBe('Łukasz Żółć');
    expect(clientSearchText('+48 (600) 100-200')).toBe('+48600100200');
    expect(clientSearchText('600 100 200')).toBe('600100200');
    expect(clientSearchText('ola+48@example.org')).toBe('ola+48@example.org');
  });

  it('keeps the first row for each id in server order, including repeats within one page', () => {
    const row = (id: string): CustomerList[number] => ({
      id,
      name: id,
      email: null,
      phone: null,
      note: null,
      birthday: null,
      tags: null,
      anonymizedAt: null,
      locale: 'pl',
      version: 1,
      createdAt: '',
    });
    const first = appendClients([], [row('a'), row('a')]);
    expect(appendClients(first, [row('a'), row('c'), row('c'), row('b')]).map((c) => c.id)).toEqual(
      ['a', 'c', 'b'],
    );
    expect(first).toHaveLength(1);
  });
});
