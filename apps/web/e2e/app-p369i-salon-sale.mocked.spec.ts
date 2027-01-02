import { expect, test } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { saleProductsWords } from '../../mobile-business/src/screens/saleProductsWords';
import { auditBase, useAuditPreview } from './audit-business';
import { counterSalon, NAMES } from './counter-sale-fixture';
import { visitCheckout } from './visit-checkout';

const preview = useAuditPreview();
const path = '**' + auditBase + '/appointments/visit';
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

for (const [payment, status] of [
  ['cash', 500],
  ['card', 401],
  ['mixed', 409],
] as const) {
  test(`discounted visit and product: double tap, disconnect and ${status} on ${payment} retry`, async ({
    page,
  }) => {
    const salon = await counterSalon(page, 'owner');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const { open, method, pay } = visitCheckout(page);
    await page.goto(preview());
    const detail = page.waitForResponse(path);
    await page
      .getByRole('button', { name: /Adam · / })
      .first()
      .press('Enter');
    const visit = await (await detail).json();
    await expect(open).toContainText('80');
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await button(saleProductsWords.pl.sale).click();
    await button(fill(counterSaleWords.pl.more, { name: NAMES.pl.paste })).click();
    await page.getByTestId('visit-sale-sheet').getByRole('button', { name: /120/ }).click();
    await expect(page.getByTestId('bill-sale')).toContainText(NAMES.pl.paste);
    await expect(open).toContainText('200');
    await open.click();
    await button(pl.checkout.discount).click();
    const discount = page.getByRole('textbox', { name: pl.checkout.discount });
    await discount.fill('12,50');
    await method(payment).click();
    if (payment === 'mixed') {
      await page.getByRole('textbox', { name: pl.visit.paymentMethods.cash }).fill('50');
      await expect(page.getByText(/137,50/)).toBeVisible();
    }
    await expect(pay).toContainText('187,50');
    await expect(pay).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );

    // Only a new visit version may change the checkout key and amount.
    const expected = (version: number, totalGrosze: number) => ({
      key: `checkout-visit-${version}`,
      body: {
        version,
        paid: true,
        checkout: {
          method: payment,
          serviceIds: [],
          discountGrosze: 1250,
          tipGrosze: 0,
          totalGrosze,
          ...(payment === 'mixed' ? { cashGrosze: 5000 } : {}),
        },
      },
    });
    const first = expected(1, 18750);
    const current = status === 409 ? { ...visit, version: 2, priceGrosze: 9000 } : visit;
    const paid = {
      ...current,
      version: current.version + 1,
      paidAt: visit.end,
      discountGrosze: 1250,
      productsGrosze: 12000,
      checkoutMethod: payment,
      paymentMethod: payment === 'mixed' ? 'card' : payment,
      splitCashGrosze: payment === 'mixed' ? 5000 : 0,
      checkoutServices: [],
    };
    const writes: unknown[] = [];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let refreshes = 0;
    await page.route('**/v1/auth/refresh', (route) => {
      refreshes++;
      return route.fallback();
    });
    await page.route(path + '/payment', async (route) => {
      const request = route.request();
      writes.push({ key: request.headers()['idempotency-key'], body: request.postDataJSON() });
      if (writes.length === 1) {
        await pending;
        return route.abort('connectionreset');
      }
      if (writes.length === 2) {
        // Another device corrected the service price before our retry.
        if (status === 409) await page.route(path, (r) => r.fulfill({ json: current }));
        const code =
          status === 409 ? 'VERSION_CONFLICT' : status === 401 ? 'UNAUTHORIZED' : 'INTERNAL_ERROR';
        return route.fulfill({ status, json: { error: { code } } });
      }
      return route.fulfill({ json: paid });
    });

    try {
      await pay.dblclick();
      await expect(pay).toBeDisabled();
      await expect.poll(() => writes).toEqual([first]);
    } finally {
      release();
    }
    await expect(page.getByTestId('offline-banner')).toContainText(pl.offline.title);
    await expect(discount).toHaveValue('12,50');
    await expect(method(payment)).toHaveAttribute('aria-pressed', 'true');
    await expect(pay).toContainText('187,50');
    await pay.click();
    // A 401 renews the session automatically. The other failures require confirmation.
    if (status !== 401) {
      await expect(
        page.getByText(status === 409 ? pl.visit.conflict : pl.error.generic),
      ).toBeVisible();
      await expect(pay).toContainText(status === 409 ? '197,50' : '187,50');
      if (status === 409) await expect(page.getByText(/147,50/)).toBeVisible();
      expect(writes).toEqual([first, first]);
      await pay.click();
    }
    const label = payment === 'mixed' ? pl.checkout.mixed : pl.visit.paymentMethods[payment];
    await expect(page.getByText('✓ ' + pl.visit.paid + ' · ' + label.toLowerCase())).toBeVisible();
    await expect(open).toHaveCount(0);
    await expect(pay).toHaveCount(0);
    expect(refreshes).toBe(status === 401 ? 1 : 0);
    expect(writes).toEqual([first, first, status === 409 ? expected(2, 19750) : first]);
    expect(salon.atVisit).toEqual([{ productId: 'paste', quantity: 1 }]);
  });
}
