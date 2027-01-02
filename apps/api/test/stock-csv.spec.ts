import { describe, expect, it } from 'vitest';
import { stockCsv, type StockCsvLine } from '../src/booking/stock-csv';

const product: StockCsvLine = {
  name: 'Gel',
  priceGrosze: 1234,
  active: true,
  stockQuantity: 0,
  lowStockAt: null,
  lowStock: false,
  purchasePriceGrosze: 501,
  supplier: null,
  sold30Days: 2,
  barcode: null,
};

describe('stock CSV', () => {
  it('keeps comma-separated fragments in the product and supplier cells when importing with both delimiters', () => {
    const csv = stockCsv([{ ...product, name: 'Gel,=1+1,soft', supplier: 'Hair, Ltd' }], 'en');
    expect(csv.split('\r\n')[1]).toBe('"Gel,=1+1,soft";12.34;yes;0;;yes;5.01;"Hair, Ltd";2;');
  });

  it.each(['=', '+', '-', '@'])('escapes %s and preserves quotes and newlines', (prefix) => {
    const csv = stockCsv([{ ...product, name: `${prefix}Gel, "A";\nB` }], 'pl');
    expect(csv).toContain(`"'${prefix}Gel, ""A"";\nB";12,34;tak;0;;tak;5,01;;2;\r\n`);
  });

  it.each([
    ['uk', 'Товар;Ціна'],
    ['ru', 'Товар;Цена'],
  ] as const)('exports all 3000 rows in %s', (locale, header) => {
    const lines = Array.from({ length: 3000 }, (_, i) => ({
      ...product,
      name: `Gel ${i}`,
      stockQuantity: -1,
      lowStock: true,
    }));
    const rows = stockCsv(lines, locale).trimEnd().split('\r\n');
    expect(rows[0]?.startsWith(`\uFEFF${header};`)).toBe(true);
    expect(rows).toHaveLength(3001);
    expect(rows[3000]).toContain('Gel 2999;12,34;');
    expect(rows[3000]).toContain(';-1;');
  });
});

it('orders fully reserved stock even without a warning level and keeps the physical count in the file', () => {
  const csv = stockCsv([{ ...product, stockQuantity: 5, freeQuantity: 0 }], 'en');
  expect(csv).toContain('Gel;12.34;yes;5;;yes;');
});
