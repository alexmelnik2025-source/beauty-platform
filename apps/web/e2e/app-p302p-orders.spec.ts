import { expect, test, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });

async function checkTarget(control: Locator) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect.soft(box.width).toBeGreaterThanOrEqual(44);
  expect.soft(box.height).toBeGreaterThanOrEqual(44);
  expect.soft(box.x).toBeGreaterThanOrEqual(0);
  expect.soft(box.x + box.width).toBeLessThanOrEqual(320);
}

test('Market orders have touch targets, localized shipping details and a reliable empty state', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    let empty = false;
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'p302p'));
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await page.route('**/v1/client/me', (r) =>
      r.fulfill({ json: { email: 'jan@example.test', locale: 'pl' } }),
    );
    for (const path of ['favorites', 'appointments?*'])
      await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
    await page.route('**/v1/client/shop/orders', (r) =>
      r.fulfill({
        json: {
          orders: empty
            ? []
            : [
                {
                  id: 'abcd1234',
                  salonName: 'Studio P',
                  status: 'shipped',
                  carrier: 'other',
                  trackingNumber: 'PL12345',
                  currency: 'PLN',
                  totalGrosze: 3500,
                  items: [{ name: 'Serum', quantity: 1, unitPriceGrosze: 3500 }],
                },
              ],
        },
      }),
    );
    await page.goto(app.url);
    await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
    const orders = visitCopy.pl.ordersTab + ' (1)';
    await page.getByRole('button', { name: orders, exact: true }).click();
    const tab = page.getByRole('tab', { name: orders });
    await checkTarget(tab);
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    const row = page.getByRole('button', { name: /^Studio P,/ });
    await expect(row).toHaveAccessibleName(new RegExp(t.shipping.shipped));
    await row.click();
    const summary = page.getByRole('button', { name: /^1 produkt ·/, expanded: false });
    await checkTarget(summary);
    const carrier = page.getByText(/PL12345/);
    await expect(carrier).toHaveText(t.shipping.other + ' PL12345');
    await summary.click();
    await expect(page.getByRole('button', { name: /^1 produkt ·/, expanded: true })).toBeVisible();
    await page.getByRole('button', { name: '‹ ' + visitCopy.pl.ordersTab }).click();
    const scale = await tab.evaluate((element) => {
      const label = element.firstElementChild!;
      const fontSize = () => parseFloat(getComputedStyle(label).fontSize);
      const original = fontSize();
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const key of ['font-size', 'line-height']) {
            const size = rule.style.getPropertyValue(key);
            if (size.endsWith('px')) rule.style.setProperty(key, 2 * parseFloat(size) + 'px');
          }
        }
      return fontSize() / original;
    });
    expect(scale).toBeCloseTo(2);
    await checkTarget(tab);
    await checkTarget(row);
    empty = true;
    await page.getByRole('button', { name: t.visits.refresh }).click();
    await expect(page.getByText(orderWords.pl.empty, { exact: true })).toBeVisible();
    await expect(row).toHaveCount(0);
  } finally {
    app.server.close();
  }
});
