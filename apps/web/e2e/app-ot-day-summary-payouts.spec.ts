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
        const panel = page.getByTestId('day-money');
        const close = page.getByRole('button', { name: 'Zamknij kasę', exact: true });
        if (own) {
          await expect(panel).toContainText(/Do wypłaty\s*37,25/);
          await expectAuditTextFits(panel);
          await expect(page.getByTestId('day-summary-screen')).toContainText(/2\susługi/);
          await expect(panel).toContainText(/Dla specjalisty, 42,5%\s*34\s*zł/);
          await expect(panel).toContainText(/Napiwki\s*3,25/);
          // The person's own revenue is shown, the salon's part of it is not.
          await expect(panel).toContainText(/80\s*zł/);
          await expect(panel).not.toContainText(/46\s*zł|salon/i);
          await expect(page.getByTestId('day-top')).toHaveCount(0);
          await expect(page.getByTestId('till')).toHaveCount(0);
          await expect(close).toHaveCount(0);
        } else {
          const top = page.getByTestId('day-top');
          await expect(top).toContainText(/Zostaje w salonie\s*106\s*zł/);
          await expectAuditTextFits(panel);
          await expectAuditTextFits(close);
          await top.click();
          const team = page.getByTestId('day-team-screen');
          await expect(team.getByText('Bez specjalisty', { exact: true })).toBeVisible();
          await expect(page.getByTestId('day-sale-card')).toContainText(/5\s*zł/);
          await expect(page.getByTestId('day-staff-b')).toContainText(/55\s*zł/);
          await expectAuditTextFits(team);
          await page.getByTestId('day-staff-a').click();
          const person = page.getByTestId('day-person-screen');
          await expect(person).not.toContainText('Ewa');
          await expect(person).toContainText(/Do wypłaty\s*37,25/);
          await expect(person).toContainText(/Gotówka\s*80\s*zł/);
          await expect(person).toContainText(/Dla specjalisty, 42,5%\s*−\s34\s*zł/);
          await expect(person).toContainText(/Napiwki\s*3,25/);
          await expectAuditTextFits(person);
          await page.getByTestId('day-person-back').click();
          await page.getByTestId('day-staff-b').click();
          await expect(person).toContainText(/Przychód\s*55\s*zł/);
          // The bill of 60 holds a product nobody is credited with: no methods beside 55.
          await expect(person).not.toContainText('Gotówka');
          await expect(person).toContainText(/Dla specjalisty\s*0\s*zł/);
          await expect(person).not.toContainText(/Do wypłaty|Napiwki/);
          await page.getByTestId('day-person-back').click();
          await page.getByTestId('day-team-back').click();
          await close.click();
          await expect(page.getByTestId('till-close-form')).toBeVisible();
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
  // 80 + 114.70; the tip of 3.25 is not the salon's revenue.
  await expect(panel).toContainText(/Przychód[\s›]*194,70/);
  await expect(panel).toContainText(/Zostaje w salonie\s*160,70/);
  await expect(panel).toContainText(/Inaczej\s*114,70/);
  await page.getByTestId('day-top').click();
  await expect(page.getByText('Bez specjalisty', { exact: true })).toBeVisible();
  await expect(page.getByTestId('day-sale-card')).toContainText('114,70');
  await expect(page.getByTestId('day-staff-a')).not.toContainText('114,70');
  await page.getByTestId('day-staff-a').click();
  await expect(page.getByTestId('day-person-screen')).toContainText(/Gotówka\s*80\s*zł/);
  await expect(page.getByTestId('day-person-screen')).not.toContainText('114,70');
});
