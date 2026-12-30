import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
const date = '2026-12-22';
const base = '**' + auditBase;
test.use({ locale: 'pl', viewport: { width: 320, height: 800 }, isMobile: true });

for (const role of ['staff', 'owner'] as const) {
  test(role + ' retries a stalled day and reconciles one lost payment', async ({ page }) => {
    const t = DICTIONARIES.pl;
    const own = role === 'staff';
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.clock.install({ time: new Date(date + 'T12:00:00Z') });
    await installAuditSession(page, role);
    let writes = 0;
    if (own)
      await page.route(base, (r) => r.fulfill({ json: { id: 'loc', controlledAccounting: true } }));
    await page.route(base + '/reports/till-close?*', (r) =>
      r.fulfill({ json: { date, controlled: true, expectedCashGrosze: 0, close: null } }),
    );
    const settlement = base + '/reports/settlement?*';
    await page.route(settlement, (r) =>
      r.fulfill({
        json: {
          date,
          controlled: true,
          scope: own ? 'own' : 'location',
          servicesGrosze: 10000,
          productsGrosze: 0,
          staff: [
            {
              id: 'anna',
              name: 'Anna',
              snapshot: 'open',
              settled: false,
              missing: writes ? 0 : 1,
              clients: 1,
              totalGrosze: 10000,
              cashGrosze: 0,
              cardGrosze: 0,
              tipsOutGrosze: 0,
              visits: [
                {
                  id: 'one',
                  time: '11:00',
                  customer: 'Adam',
                  version: 1 + writes,
                  amountGrosze: 10000,
                  dueGrosze: 10000,
                  bonusGrosze: 0,
                  voucherGrosze: 0,
                  tipGrosze: 0,
                  tipPaidOut: false,
                  paid: !own || !!writes,
                  marked: !!writes,
                  completed: true,
                  method: writes ? 'cash' : null,
                },
              ],
            },
          ],
        },
      }),
    );
    await page.route(base + '/appointments/one/payment', (r) => {
      writes++;
      expect(!!r.request().postDataJSON().checkout).toBe(own);
      return r.abort('connectionreset');
    });
    let stalled = false;
    await page.route(
      own ? base : settlement,
      () => {
        stalled = true;
      },
      { times: 1 },
    );
    await page.goto(preview());
    await page.getByTestId('calendar-summary-action').click();
    await expect.poll(() => stalled).toBe(true);
    await page.clock.fastForward(16000);
    await button(t.offline.retry).click();
    await button(own ? t.accounting.myDay + ' · 22.12' : t.day.tillClose).click();
    if (!own) {
      await page.getByLabel(t.accounting.counted, { exact: true }).fill('13,25');
      await button(fill(t.accounting.cover, { name: 'Anna' })).click();
    }
    await button(t.visit.paymentMethods.cash).click();
    const pay = page.getByRole('button', { name: new RegExp('^' + t.checkout.settle + ' · ') });
    await pay.click();
    await expect(pay.locator('..')).toContainText(t.error.network);
    await expect(pay).toBeDisabled();
    await button(t.day.refresh).click();
    await expect(button(t.accounting.finish)).toBeEnabled();
    await expect(pay).toHaveCount(0);
    if (!own) {
      await button(t.visit.back).click();
      await expect(page.getByLabel(t.accounting.counted, { exact: true })).toHaveValue('13,25');
    }
    expect(writes).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
}
