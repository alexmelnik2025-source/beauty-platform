import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu, openBusinessTeamHours } from './mobile-app';
import { expectHours, setHours } from './schedule-form';

const preview = useAuditPreview();
const base = '**' + auditBase;
test.use({ locale: 'pl-PL', viewport: { width: 320, height: 800 }, isMobile: true });

async function restartSettlement(page: Page) {
  const payments: unknown[] = [];
  const shifts: unknown[] = [];
  const paid = () => payments.length > 0;
  const date = '2026-12-22';
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await installAuditSession(page, 'owner');
  await page.route(base + '/appointments/one/payment', (r) => {
    payments.push(r.request().postDataJSON());
    return r.fulfill({ json: { id: 'one', version: 2 } });
  });
  await page.route(base + '/reports/settlement', (r) => {
    shifts.push(r.request().postDataJSON());
    return r.fulfill({ json: {} });
  });
  const w = pl.accounting;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  let changed = false;
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET' && /reports\/|\/payment/.test(req.url())) writes.push(req.url());
  });
  await page.route(base + '/reports/till-close?*', (r) =>
    r.fulfill({
      json: {
        date,
        controlled: true,
        expectedCashGrosze: 0,
        close: changed
          ? {
              closedAt: date + 'T12:05:00Z',
              countedCashGrosze: 2500,
              closedByName: 'Maria',
              note: null,
              fiscal: { totalGrosze: 10000, servicesGrosze: null, productsGrosze: null },
            }
          : null,
      },
    }),
  );
  await page.route(base + '/reports/settlement?*', (r) =>
    r.fulfill({
      json: {
        date,
        controlled: true,
        scope: 'location',
        servicesGrosze: 10000,
        productsGrosze: 0,
        staff: [
          {
            id: 'anna',
            name: 'Anna',
            snapshot: paid() ? 'paid' : 'open',
            settled: shifts.length > 0,
            missing: paid() ? 0 : 1,
            clients: 1,
            totalGrosze: 10000,
            cashGrosze: paid() ? 10250 : 0,
            cardGrosze: 0,
            tipsOutGrosze: 0,
            visits: [
              {
                id: 'one',
                time: '11:00',
                customer: 'Adam',
                version: changed || paid() ? 2 : 1,
                amountGrosze: 10000,
                dueGrosze: 10000,
                bonusGrosze: 0,
                voucherGrosze: 0,
                tipGrosze: paid() ? 250 : 0,
                tipPaidOut: false,
                paid: paid(),
                marked: paid(),
                completed: true,
                method: paid() ? 'cash' : null,
              },
            ],
          },
        ],
      },
    }),
  );
  async function open() {
    await page.goto(preview());
    await page.getByTestId('calendar-summary-action').click();
    await button(pl.day.tillClose).click();
  }
  const cover = button(fill(w.cover, { name: 'Anna' }));
  await open();
  await field(w.counted).fill('13,25');
  await field(w.fiscal).fill('101');
  await button(w.split).click();
  await field(w.services).fill('100');
  await field(w.products).fill('1');
  await cover.click();
  await button(pl.visit.paymentMethods.cash).click();
  await field(pl.checkout.tip).fill('2,50');
  await field(pl.checkout.note).fill('Do rozliczenia');
  await open();
  await expect(field(w.counted)).toHaveValue('13,25');
  await expect(field(w.fiscal)).toHaveValue('101');
  await expect(field(w.services)).toHaveValue('100');
  await expect(field(w.products)).toHaveValue('1');
  await cover.click();
  await expect(field(pl.checkout.tip)).toHaveValue('2,50');
  await expect(field(pl.checkout.note)).toHaveValue('Do rozliczenia');
  expect(writes).toEqual([]);
  return {
    payments,
    shifts,
    button,
    field,
    cover,
    open,
    writes,
    change: () => {
      changed = true;
    },
  };
}

test('reopening restores the till and payment without submitting, then a double tap settles Anna once', async ({
  page,
}) => {
  const { payments, shifts, button } = await restartSettlement(page);
  await page
    .getByRole('button', { name: new RegExp('^' + pl.checkout.settle + ' · ') })
    .evaluate((element: HTMLElement) => {
      element.click();
      element.click();
    });
  await expect(button(pl.accounting.finished)).toBeDisabled();
  expect(payments).toEqual([
    {
      version: 1,
      paid: true,
      checkout: { method: 'cash', tipGrosze: 250, totalGrosze: 10250 },
      paymentNote: 'Do rozliczenia',
    },
  ]);
  expect(shifts).toMatchObject([{ staffId: 'anna', snapshot: 'paid' }]);
});

test('a newer close wins over the old local form; a changed visit asks for the method again', async ({
  page,
}) => {
  const { field, button, cover, open, writes, change } = await restartSettlement(page);
  const w = pl.accounting;
  change();
  await open();
  await expect(field(w.counted)).toHaveValue('25');
  await expect(field(w.fiscal)).toHaveValue('100');
  await expect(field(w.services)).toHaveCount(0);
  await cover.click();
  // The chosen method belongs to the old version of the visit. The typed words are not lost.
  const settle = page.getByRole('button', { name: new RegExp('^' + pl.checkout.settle + ' · ') });
  await expect(button(pl.visit.paymentMethods.cash)).toBeVisible();
  await expect(settle).toHaveCount(0);
  await button(pl.visit.paymentMethods.cash).click();
  await expect(field(pl.checkout.note)).toHaveValue('Do rozliczenia');
  await expect(field(pl.checkout.tip)).toHaveValue('2,50');
  expect(writes).toEqual([]);
});

test('owner changes both rates and sees them again in the team after restart', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const path = base + '/reports/commissions';
  const person = {
    staffId: 'staff',
    displayName: 'Anna',
    active: true,
    commissionPercent: 50,
    productCommissionPercent: 10,
  };
  const writes: unknown[] = [];
  for (const resource of ['members', 'invitations'])
    await page.route('**/v1/organizations/org/' + resource, (r) => r.fulfill({ json: [] }));
  await page.route(path, (r) => r.fulfill({ json: { staff: [person] } }));
  await page.route(path + '/staff', (r) => {
    const data = r.request().postDataJSON();
    writes.push(data);
    Object.assign(person, data);
    return r.fulfill({ json: { staff: [person] } });
  });
  async function team() {
    await page.goto(preview());
    await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  }
  await team();
  await expect(page.getByText('usługi 50% · kosmetyki 10%')).toBeVisible();
  await page.getByRole('button', { name: 'Anna', exact: true }).click();
  await page.getByRole('button', { name: /^Z kosmetyków/ }).click();
  await page.getByRole('textbox', { name: 'Z usług %' }).fill('37,5');
  await page.getByRole('textbox', { name: 'Z kosmetyków %' }).fill('0');
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(page.getByText('37,5%', { exact: true })).toBeVisible();
  await team();
  await expect(page.getByText('usługi 37,5% · kosmetyki 0%')).toBeVisible();
  expect(writes).toEqual([{ commissionPercent: 37.5, productCommissionPercent: 0 }]);
});

test('a saved Monday shift ending at midnight survives reopening the schedule', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const path = base + '/staff/staff';
  let weekly: unknown[] = [];
  await page.route(path + '/time-off', (r) => r.fulfill({ json: [] }));
  await page.route(path + '/working-hours', (r) => {
    if (r.request().method() !== 'GET') weekly = r.request().postDataJSON().days;
    return r.fulfill({ json: { timezone: 'Europe/Warsaw', weekly, overrides: [] } });
  });
  async function schedule() {
    await page.goto(preview());
    await openBusinessTeamHours(page);
    await page.getByRole('button', { name: 'Anna', exact: true }).click();
  }
  await schedule();
  await setHours(page, 'poniedziałek', '16:30', '24:00');
  await page.getByRole('button', { name: pl.schedule.saveWeek, exact: true }).click();
  await expect(page.getByText(pl.schedule.weekSaved, { exact: true })).toBeVisible();
  expect(weekly).toEqual([{ weekday: 1, intervals: [{ start: '16:30', end: '24:00' }] }]);
  await schedule();
  await expectHours(page, 'poniedziałek', '16:30', '24:00');
});
