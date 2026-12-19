import { expect, it } from '@jest/globals';
import { DICTIONARIES } from '../src/i18n';
import { quantity, fiscalReport, shiftLabel } from '../src/settlement';
import type { Shift } from '../src/api';

it('keeps the shift action precise at one, few and many missing visits', () => {
  const t = DICTIONARIES.pl;
  const row: Shift = {
    id: 'a',
    name: 'Anna',
    snapshot: '1',
    settled: false,
    visits: [],
    missing: 1,
    cashGrosze: 0,
    cardGrosze: 0,
    clients: 1,
    totalGrosze: 0,
    tipsOutGrosze: 0,
  };
  expect(shiftLabel(row, 'pl', t)).toBe('Zakończ zmianę · zaznacz 1 wizytę');
  expect(shiftLabel({ ...row, missing: 2 }, 'pl', t)).toContain('2 wizyty');
  expect(shiftLabel({ ...row, missing: 12 }, 'pl', t)).toContain('12 wizyt');
  expect(shiftLabel({ ...row, missing: 0 }, 'pl', t)).toBe('Zakończ zmianę');
  expect(quantity(8, 'pl', t)).toBe('8 klientów');
  expect(quantity(22, 'uk', DICTIONARIES.uk)).toBe('22 клієнти');
  expect(quantity(21, 'ru', DICTIONARIES.ru)).toBe('21 клиент');
  expect(quantity(1, 'en', DICTIONARIES.en)).toBe('1 client');
});
it('keeps zeroes, validates the optional fiscal breakdown in pennies and drops hidden fields', () => {
  expect(fiscalReport('0', false, '12', '3')).toEqual({ totalGrosze: 0 });
  expect(fiscalReport('1 260,10', true, '1200.1', '60')).toEqual({
    totalGrosze: 126010,
    servicesGrosze: 120010,
    productsGrosze: 6000,
  });
  expect(fiscalReport('1', true, '1', '')).toBeNull();
  expect(fiscalReport('1', true, '1', '0.01')).toBeNull();
  expect(fiscalReport('', false, '', '')).toBeNull();
  expect(fiscalReport('1,001', false, '', '')).toBeNull();
});
