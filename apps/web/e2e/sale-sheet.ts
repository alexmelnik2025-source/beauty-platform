import type { Page } from '@playwright/test';
import type { Locale } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { saleProductsWords } from '../../mobile-business/src/screens/saleProductsWords';
import { usedProductsWords } from '../../mobile-business/src/screens/usedProductsWords';

/** "+ Produkt" on a visit or in the checkout of the business app, and the sheet it opens. */
export function saleSheet(page: Page, locale: Locale = 'pl') {
  const t = DICTIONARIES[locale];
  const sheet = page.getByTestId('sale-picker');
  return {
    sheet,
    open: page
      .getByTestId('visit-products')
      .getByRole('button', { name: saleProductsWords[locale].add, exact: true }),
    /** A name or a barcode; Enter after a whole barcode sells one piece. */
    search: sheet.getByRole('textbox', { name: usedProductsWords[locale].search }),
    close: sheet.getByRole('button', { name: t.visit.close, exact: true }),
    product: (name: string) =>
      sheet.getByRole('button', { name: fill(t.products.addSaleFor, { name }), exact: true }),
  };
}
