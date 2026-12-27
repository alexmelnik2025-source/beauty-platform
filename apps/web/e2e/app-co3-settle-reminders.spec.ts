import { expect, test, type Page } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';

const preview = useAuditPreview();
const date = '2026-12-17';
const today = '2026-12-18';
const base = '**' + auditBase;
const shift = {
  id: 'staff',
  name: 'Anna',
  clients: 1,
  settled: false,
  snapshot: 'a'.repeat(64),
  totalGrosze: 12000,
  cashGrosze: 12000,
  cardGrosze: 0,
  tipsOutGrosze: 0,
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function setup(page: Page, role: 'staff' | 'owner', locked: boolean, delayed = false) {
  const time = new Date((locked ? today : date) + (locked ? 'T07:00:00Z' : 'T18:30:00Z'));
  if (delayed) await page.clock.install({ time });
  else await page.clock.setFixedTime(time);
  await installAuditSession(page, role);
  if (delayed)
    await page.route(base, (r) => r.fulfill({ json: { id: 'loc', controlledAccounting: true } }));
  const visits =
    delayed && !locked
      ? [
          {
            id: 'one',
            time: '11:00',
            customer: 'Adam',
            version: 1,
            amountGrosze: 12000,
            dueGrosze: 12000,
            bonusGrosze: 0,
            voucherGrosze: 0,
            tipGrosze: 0,
            tipPaidOut: false,
            paid: false,
            marked: false,
            completed: true,
            method: null,
          },
        ]
      : [];
  const writes: unknown[] = [];
  let hidden = delayed,
    settled = false,
    unlocked = false;
  await page.route(base + '/calendar?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    return r.fulfill({
      json: {
        from: params.get('from'),
        to: params.get('to'),
        location: {
          id: 'loc',
          name: 'Studio DR',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          slotStepMinutes: 15,
        },
        staff: [],
        appointments: [],
        timeOff: [],
        blocks: [],
        settle:
          role === 'staff' && !settled && !hidden
            ? {
                date,
                staffId: 'staff',
                required: locked,
                missing: locked ? 0 : 3,
                missingGrosze: locked ? 0 : 36000,
              }
            : undefined,
      },
    });
  });
  await page.route(base + '/reports/settlement/reminder', (r) => {
    expect(r.request().method()).toBe('PUT');
    const data = r.request().postDataJSON();
    writes.push(data);
    if (data.action === 'unlock') unlocked = true;
    return r.fulfill({ status: 204 });
  });
  await page.route(base + '/reports/settlement?*', (r) =>
    r.fulfill({
      json: {
        date: new URL(r.request().url()).searchParams.get('date'),
        scope: role === 'staff' ? 'own' : 'location',
        controlled: true,
        servicesGrosze: 12000,
        productsGrosze: 0,
        staff: [
          {
            ...shift,
            visits,
            missing: visits.length,
            settled,
            canUnlock: role === 'owner' && !unlocked,
          },
        ],
      },
    }),
  );
  await page.route(base + '/reports/settlement', (r) => {
    expect(r.request().method()).toBe('PUT');
    writes.push(r.request().postDataJSON());
    settled = true;
    return r.fulfill({ json: {} });
  });
  await page.route(base + '/reports/till-close?*', (r) =>
    r.fulfill({
      json: {
        controlled: true,
        date,
        currency: 'PLN',
        movements: [],
        otherPayments: [],
        expectedCashGrosze: 12000,
        close: null,
      },
    }),
  );
  await page.goto(preview());
  return {
    writes,
    expire: () => {
      hidden = false;
    },
  };
}
test.describe('VF7 reminders during the day summary', () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, locale: 'pl-PL' });

  test('opens yesterday’s settlement from a mandatory reminder over the summary', async ({
    page,
  }) => {
    const { expire } = await setup(page, 'staff', true, true);
    await page.getByTestId('calendar-summary-action').click();
    await expect(button(page, 'Mój dzień · 18.12')).toBeVisible();
    expire();
    await page.clock.fastForward(30_000);
    await button(page, 'Zakończ zmianę').click();
    await expect(page.getByRole('heading', { name: 'Mój dzień · 17.12' })).toBeVisible();
    await button(page, 'Zakończ zmianę').click();
    await expect(button(page, 'Zmiana zakończona')).toBeDisabled();
    await button(page, '‹ Wróć').click();
    await page.getByTestId('day-summary-back').click();
    await expect(page.getByTestId('calendar-summary-action')).toBeVisible();
  });

  test('keeps the typed voucher when a reminder arrives during settlement', async ({ page }) => {
    const { expire } = await setup(page, 'staff', false, true);
    await page.getByTestId('calendar-summary-action').click();
    await button(page, 'Mój dzień · 17.12').click();
    await button(page, 'Karta podarunkowa').click();
    const code = page.getByLabel('Kod karty podarunkowej', { exact: true });
    await code.fill('GOOD1234');
    expire();
    const refreshed = page.waitForResponse(base + '/calendar?*');
    await page.clock.fastForward(30_000);
    const calendar = await refreshed;
    expect((await calendar.json()).settle.date).toBe(date);
    await expect(code).toHaveValue('GOOD1234');
    await button(page, '‹ Wróć').click();
    await button(page, 'Rozlicz teraz').click();
    await expect(page.getByRole('heading', { name: 'Mój dzień · 17.12' })).toBeVisible();
  });
});

for (const width of [320, 390]) {
  test.describe('CO3 ' + width, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('shows how much is unmarked, can be put off and opens the correct shift', async ({
      page,
    }) => {
      const { writes } = await setup(page, 'staff', false);
      const heading = page.getByRole('heading', { name: 'Rozlicz swój dzień' });
      await enlargeText(heading, width);
      await expectAuditTextFits(heading);
      await expect(page.getByText('3 wizyty', { exact: true })).toBeVisible();
      await expect(page.getByText(/^360\s*zł$/)).toBeVisible();
      const later = button(page, 'Zamknij, zrobię to później');
      await expectAuditTextFits(later);
      await expectAuditTextFits(button(page, 'Rozlicz teraz'));
      await later.click();
      await expect(heading).toHaveCount(0);
      const strip = page.getByText('17.12 nierozliczony · 3', { exact: true });
      await expectAuditTextFits(strip);
      expect(writes).toEqual([]);
      await page.reload();
      await expect(heading).toBeVisible();
      await button(page, 'Rozlicz teraz').click();
      await expect(page.getByRole('heading', { name: 'Mój dzień · 17.12' })).toBeVisible();
    });
    test('covers the calendar and restores booking after confirming yesterday', async ({
      page,
    }) => {
      const { writes } = await setup(page, 'staff', true);
      const heading = page.getByRole('heading', { name: 'Rozlicz 17 grudnia' });
      await enlargeText(heading, width);
      await expectAuditTextFits(heading);
      const actions = button(page, 'Działania kalendarza');
      const create = button(page, 'Nowa wizyta');
      await expect(actions).toHaveCount(0);
      await expect(create).toHaveCount(0);
      const settle = button(page, 'Zakończ zmianę');
      await expectAuditTextFits(settle);
      await settle.click();
      await expect(page.getByRole('heading', { name: 'Mój dzień · 17.12' })).toBeVisible();
      await button(page, 'Zakończ zmianę').click();
      await expect(button(page, 'Zmiana zakończona')).toBeDisabled();
      expect(writes).toEqual([{ date, staffId: 'staff', snapshot: shift.snapshot }]);
      await button(page, '‹ Wróć').click();
      await expect(heading).toHaveCount(0);
      await actions.click();
      await expect(create).toBeEnabled();
      await expect(create).toBeVisible();
    });
    test('the owner can release yesterday’s schedule without closing the till', async ({
      page,
    }) => {
      const { writes } = await setup(page, 'owner', true);
      await page.getByTestId('calendar-summary-action').click();
      await expect(button(page, 'Zamknij kasę')).toBeVisible();
      await page.getByTestId('day-summary-back').click();
      await stepCalendarDay(page, -1);
      await page.getByTestId('calendar-summary-action').click();
      await button(page, 'Zamknij kasę').click();
      const release = button(page, 'Odblokuj grafik · Anna');
      await enlargeText(page.getByRole('heading', { name: 'Kasa · 17.12' }), width);
      await expectAuditTextFits(release);
      await release.click();
      await expect(release).toHaveCount(0);
      await expect(page.getByText('✕ nie rozliczył')).toBeVisible();
      expect(writes).toEqual([{ date, staffId: 'staff', action: 'unlock' }]);
      await expect(
        page.getByRole('button', { name: /Zamknij kasę · czekamy na Anna/ }),
      ).toBeDisabled();
    });
  });
}
