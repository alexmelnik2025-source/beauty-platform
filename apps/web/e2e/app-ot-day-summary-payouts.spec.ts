import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const date = '2026-12-08';
const anna = {
  id: 'a',
  name: 'Anna',
  services: [{ id: 'cut', name: 'Cut', quantity: 2, amountGrosze: 8000 }],
  productCommissionGrosze: 0,
  productCommissionPercent: 0,
  productsQuantity: 0,
  productsGrosze: 0,
  tipsGrosze: 325,
  totalGrosze: 8000,
  commissionPercent: 42.5,
  commissionGrosze: 3400,
  payoutGrosze: 3725,
};
for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    for (const role of ['owner', 'staff'] as const) {
      test(role + ' reads the day summary at large text', async ({ page }) => {
        await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
        await installAuditSession(page, role, { viewOwnEarnings: true });
        const own = role === 'staff';
        const scope = own ? 'own' : 'location';
        const total = own ? 8000 : 14000;
        await page.route('**' + auditBase + '/reports/day-summary?*', (route) =>
          route.fulfill({
            json: {
              date,
              scope,
              staff: own
                ? [anna]
                : [
                    anna,
                    {
                      ...anna,
                      id: 'b',
                      name: 'Ewa',
                      services: [{ id: 'cut', name: 'Cut', quantity: 1, amountGrosze: 4000 }],
                      productsQuantity: 1,
                      productsGrosze: 1500,
                      tipsGrosze: 0,
                      totalGrosze: 6000,
                      commissionPercent: null,
                      commissionGrosze: 0,
                      payoutGrosze: 0,
                    },
                  ],
              payments: [{ method: 'cash', amountGrosze: total }],
              totalGrosze: total,
              unassignedProductsGrosze: own ? undefined : 500,
              ownerShareGrosze: own ? null : 10600,
            },
          }),
        );
        await page.route('**' + auditBase + '/reports?*', (route) =>
          route.fulfill({
            json: {
              from: date,
              to: date,
              scope,
              location: { currency: 'PLN' },
              payments: [],
              totals: { completed: 1, paid: 1, revenueGrosze: total },
              tips: { totalGrosze: 325 },
            },
          }),
        );
        await page.route('**' + auditBase + '/reports/till-close?*', (route) =>
          route.fulfill({
            json: {
              date,
              currency: 'PLN',
              expectedCashGrosze: total,
              visitsCashGrosze: total,
              vouchersCashGrosze: 0,
              visitsProductsGrosze: 0,
              visitsVoucherGrosze: 0,
              cashInGrosze: 0,
              cashOutGrosze: 0,
              otherPayments: [],
              movements: [],
              close: null,
              unclosedDay: null,
            },
          }),
        );
        await page.goto(preview());
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await page.getByTestId('calendar-summary-action').click();
        const toggle = page.getByRole('button', { name: 'Podsumowanie dnia', exact: true });
        const panel = page.getByTestId('day-money');
        await expect(panel).toContainText('37,25');
        await expectAuditTextFits(panel);
        const share = own
          ? page.getByText(/^Zostaje w salonie/)
          : toggle.locator('..').getByText(/^Zostaje w salonie/);
        const close = page.getByRole('button', { name: 'Zamknij dzień', exact: true });
        if (own) {
          await expectAuditTextFits(panel.getByText(/^37,25/));
          await expect(panel).toContainText('2 wizyty');
          await expect(panel).toContainText('34,00');
          await expect(panel).toContainText(/Napiwki.*3,25/i);
          await expect(panel).not.toContainText('80,00');
          await expect(toggle).toHaveCount(0);
          await expect(page.getByTestId('till')).toHaveCount(0);
          await expect(share).toHaveCount(0);
          await expect(close).toHaveCount(0);
        } else {
          await expect(panel.getByText('Bez specjalisty', { exact: true })).toBeVisible();
          await expect(panel.getByText(/^\+ 5,00/)).toBeVisible();
          await expect(panel.getByText(/^\+ 15,00/)).toBeVisible();
          await expect(panel).toContainText('106,00');
          await panel.getByRole('button', { name: /Ewa/ }).click();
          const detail = page.getByRole('dialog');
          await expect(detail).toContainText('55,00');
          await expect(detail).toContainText('0%');
          await expect(detail).not.toContainText('Anna');
          await expectAuditTextFits(detail);
          await detail.getByRole('button', { name: 'Podsumowanie dnia' }).click();
          await toggle.click();
          const card = page.getByRole('heading', { name: 'Anna', exact: true }).locator('..');
          await expectAuditTextFits(card.getByText(/^Do wypłaty · 37,25/));
          await expect(card).toContainText('Gotówka · 80,00');
          await expect(card).toContainText('Prowizja (42,5%) · 34,00');
          await expect(card).toContainText(/Napiwki.*3,25/i);
          const second = page.getByRole('heading', { name: 'Ewa', exact: true }).locator('..');
          await expect(second).toContainText('Gotówka · 60,00');
          await expect(second).toContainText('Do wypłaty · 0,00');
          await expectAuditTextFits(share);
          await expect(share).toContainText('106,00');
          await expect(page.getByRole('button', { name: 'Zamknij kasę', exact: true })).toHaveCount(
            0,
          );
          await expectAuditTextFits(close);
          const shareBox = (await share.boundingBox())!;
          expect((await close.boundingBox())!.y).toBeGreaterThanOrEqual(
            shareBox.y + shareBox.height,
          );
          await close.click();
          await expect(toggle.locator('..').getByTestId('till-close-form')).toBeVisible();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    }
  });
}

test('a shop order handed over that day is in the total of the day, not at a specialist', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/reports/day-summary?*', (route) =>
    route.fulfill({
      json: {
        date,
        scope: 'location',
        staff: [anna],
        payments: [
          { method: 'cash', amountGrosze: 8000 },
          { method: 'other', amountGrosze: 11470 },
        ],
        totalGrosze: 19470,
        unassignedProductsGrosze: 11470,
        ownerShareGrosze: 16070,
      },
    }),
  );
  await page.goto(preview());
  await page.getByTestId('calendar-summary-action').click();
  const panel = page.getByTestId('day-money');
  await expect(panel.getByText('Bez specjalisty', { exact: true })).toBeVisible();
  await expect(panel.getByText(/^\+ 114,70/)).toBeVisible();
  // 80,00 + 114,70 and the tip of 3,25 still due.
  await expect(panel).toContainText('197,95');
  await expect(panel).toContainText('160,70');
  const toggle = page.getByRole('button', { name: 'Podsumowanie dnia', exact: true });
  await toggle.click();
  const card = page.getByRole('heading', { name: 'Anna', exact: true }).locator('..');
  await expect(card).toContainText('Gotówka · 80,00');
  await expect(card).not.toContainText('114,70');
  await expect(toggle.locator('..')).toContainText('Razem · 194,70');
  await expect(toggle.locator('..')).toContainText('Inna · 114,70');
});
