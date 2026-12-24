import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { servicePriceText } from '../src/format';
import { pl } from '../src/locales/pl';

it('keeps individual specialist prices out of salon service cards', () => {
  const screen = readFileSync(resolve(__dirname, '../src/screens/SalonScreen.tsx'), 'utf8');
  expect(screen).not.toMatch(/specialistPrices|Ceny specjalistów|priceRows/);
  expect(screen).toContain('chooseStaff: true');
});

it.each<[number, string]>([
  [14500, 'od 120 zł'],
  [12000, 'od 120 zł'],
])('shows the salon price for an upper bound of %i grosze', (priceToGrosze, expected) => {
  const service = { priceFromGrosze: 12000, priceToGrosze };
  expect(servicePriceText(service, 'PLN', 'pl', pl.book.priceFrom).replace(/\s/g, ' ')).toBe(
    expected,
  );
});
