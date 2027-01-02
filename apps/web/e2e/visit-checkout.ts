import { expect, type Page } from '@playwright/test';
import type { Locale } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { finishWords } from '../../mobile-business/src/screens/finishWords';

/** The button of a visit says what is to be paid once the products on its bill are known. */
export const settleName = (locale: Locale = 'pl') =>
  new RegExp(`^${DICTIONARIES[locale].checkout.settle}( · .+)?$`);

/** "Rozlicz" on a visit of the business app: products, vouchers, tips and the payment itself. */
export function visitCheckout(page: Page, locale: Locale = 'pl') {
  const t = DICTIONARIES[locale];
  const w = t.checkout;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const open = page.getByRole('button', { name: settleName(locale) });
  const names = {
    cash: t.visit.paymentMethods.cash,
    card: w.terminal,
    blik: 'BLIK',
    transfer: t.visit.paymentMethods.transfer,
    voucher: w.voucher,
    mixed: `${w.mixed} (${w.mixedHint})`,
    other: t.visit.paymentMethods.other,
    bonus: t.visit.paymentMethods.bonusy,
  };
  return {
    open,
    close: button(t.visit.close),
    add: button(w.add),
    method: (method: keyof typeof names) => button(names[method]),
    /** The way to use a gift voucher for a part of the sum. */
    voucher: button(w.partVoucher),
    pay: page.getByRole('button', { name: new RegExp(' · ' + w.settle + '$') }),
    /** N10: once a visit of today is paid, photos and a note are offered; "Pomiń" leaves them. */
    skip: button(finishWords[locale].skip),
    async openProducts() {
      await open.click();
      await button(w.add).click();
    },
    async openVoucher() {
      await open.click();
      await button(w.voucher).click();
      await button(w.partVoucher).click();
      // The code field of a whole payment gives way to the form a moment later.
      await expect(
        page
          .getByRole('textbox', { name: w.code, exact: true })
          .and(page.locator(':not([data-testid="visit-voucher-code"])')),
      ).toHaveCount(0);
    },
  };
}
