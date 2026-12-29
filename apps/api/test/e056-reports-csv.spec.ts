import { expect, it } from 'vitest';
import { productsCsv } from '../src/reports/products-csv';
import { stockHistoryCsv } from '../src/reports/stock-history-csv';
import { visitsCsv, type CsvVisit } from '../src/reports/visits-csv';

const when = { date: '2026-03-29', time: '03:15' };
const visit: CsvVisit = {
  ...when,
  staff: 'Anna',
  service: 'Cut',
  client: 'Jan',
  status: 'completed',
  cancelledBy: null,
  online: true,
  priceGrosze: 1234,
  discountGrosze: 101,
  paid: true,
  method: 'cash',
  tipGrosze: 25,
  category: null,
  cancelledAt: null,
  tierDiscountGrosze: 0,
  happyHourGrosze: 0,
  commissionGrosze: null,
  productsGrosze: 0,
  voucherGrosze: 0,
};

it('keeps comma-separated fragments in visit text cells without quoting decimal amounts', () => {
  const csv = visitsCsv(
    [
      {
        ...visit,
        staff: 'Anna, Jr',
        service: 'Cut,=1+2,wash',
        client: 'Jan, Kowalski',
        category: 'A,B',
      },
    ],
    'pl',
  );
  expect(csv).toContain(';"Anna, Jr";"Cut,=1+2,wash";"Jan, Kowalski";');
  expect(csv).toContain(';12,34;1,01;11,33;tak;gotówka;0,25;"A,B";');
});

it('keeps product and seller names together and sums the prices and negative margins', () => {
  const line = {
    ...when,
    staff: 'Anna, Jr',
    product: 'Gel,=1+2,soft',
    quantity: 2,
    unitPriceGrosze: 1200,
    unitCostGrosze: 1250,
    vatGrosze: 0,
  };
  const csv = productsCsv([line, { ...line, quantity: 1 }], 'en', true);
  expect(csv).toContain(';"Anna, Jr";"Gel,=1+2,soft";2;12.00;24.00;12.50;-1.00\r\n');
  expect(csv).toContain('Total;;;;3;;36.00;;-1.50\r\n');
});

it('keeps stock notes, names and products in one cell each with both import separators', () => {
  const csv = stockHistoryCsv(
    [
      {
        ...when,
        product: 'Oil, 50 ml',
        kind: 'write_off',
        change: -1,
        quantityAfter: 0,
        byName: 'Anna, Jr',
        note: 'Damage,=1+2,return',
      },
    ],
    'ru',
  );
  expect(csv).toContain(';"Oil, 50 ml";Списание;-1;0;"Anna, Jr";"Damage,=1+2,return"\r\n');
});

it.each([' =', '  +', '\n-', '\uFEFF@'])(
  'protects formula prefixes after whitespace (%j) without losing line breaks or quotes',
  (prefix) => {
    const client = prefix + '1, "two";\r\nthree';
    expect(visitsCsv([{ ...visit, client }], 'en')).toContain(
      `;"'${prefix}1, ""two"";\r\nthree";Completed;`,
    );
  },
);

it.each([
  ['pl', 'Data;Godzina', 'Cena;Rabat', 'Produkt;Ilość', 'Kto;Powód'],
  ['uk', 'Дата;Час', 'Ціна;Знижка', 'Товар;Кількість', 'Хто;Причина'],
  ['ru', 'Дата;Время', 'Цена;Скидка', 'Товар;Количество', 'Кто;Причина'],
  ['en', 'Date;Time', 'Price;Discount', 'Product;Quantity', 'By;Reason'],
] as const)(
  'uses the requested %s headers in all three exports',
  (locale, start, prices, products, reason) => {
    const files = [visitsCsv([], locale), productsCsv([], locale), stockHistoryCsv([], locale)];
    for (const file of files) expect(file.startsWith('\uFEFF' + start + ';')).toBe(true);
    expect(files[0]).toContain(prices);
    expect(files[1]).toContain(products);
    expect(files[2]).toContain(reason);
  },
);

it('exports 20,000 visits in order with the full discounted revenue', () => {
  const visits = Array.from({ length: 20_000 }, (_, i) => ({ ...visit, client: 'Client ' + i }));
  const rows = visitsCsv(visits, 'en').trimEnd().split('\r\n').slice(1);
  expect(rows).toHaveLength(visits.length);
  const revenue = rows.reduce((total, row, i) => {
    const cells = row.split(';');
    if (cells[4] !== visits[i]!.client) throw new Error('Unexpected visit at row ' + i);
    return total + Number(cells[9]!.replace('.', ''));
  }, 0);
  expect(revenue).toBe(20_000 * 1133);
});
