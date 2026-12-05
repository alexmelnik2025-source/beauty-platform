import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { reportMoney } from '../src/reports';
import { ProductSalesHeading } from '../src/screens/ProductSalesSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('distinguishes a free sale from an empty visit in %s', (locale) => {
  const labels = DICTIONARIES[locale].products;
  const money = reportMoney('PLN', locale);
  const sale = {
    id: 'a',
    productId: 'p',
    name: 'Sample',
    unitPriceGrosze: 0,
    quantity: 1,
    totalGrosze: 0,
  };
  for (const sales of [[], [sale]]) {
    const html = renderToStaticMarkup(
      createElement(ProductSalesHeading, {
        sales: { sales, totalGrosze: 0 },
        money,
        labels,
      }),
    );
    expect(html).toContain(
      sales.length ? fill(labels.soldTotal, { amount: money(0) }) : labels.sold.toUpperCase(),
    );
  }
});
