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
  missing: 0,
  visits: [],
  clients: 1,
  settled: false,
  snapshot: 'a'.repeat(64),
  totalGrosze: 12000,
  cashGrosze: 12000,
  cardGrosze: 0,
  tipsOutGrosze: 0,
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function setup(page: Page, role: 'staff' | 'owner', locked: boolean) {
  await page.clock.setFixedTime(
    new Date((locked ? today : date) + (locked ? 'T07:00:00Z' : 'T18:30:00Z')),
  );
  await installAuditSession(page, role);
  const writes: unknown[] = [];
  let snoozed = false,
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
        reminder:
          role === 'staff' && !settled && !snoozed
            ? {
                date,
                staffId: 'staff',
                end: '19:00',
                visits: 7,
                missing: locked ? 0 : 3,
                locked,
                canSnooze: !locked && !writes.length,
                ...(locked
                  ? {
                      today,
                      schedule: [
                        { time: '10:00', customer: 'Tomasz' },
                        { time: '11:30', customer: 'Marek' },
                      ],
                    }
                  : {}),
              }
            : undefined,
      },
    });
  });
  await page.route(base + '/reports/settlement/reminder', (r) => {
    expect(r.request().method()).toBe('PUT');
    const data = r.request().postDataJSON();
    writes.push(data);
    if (data.action === 'snooze') snoozed = true;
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
        staff: [{ ...shift, settled, canUnlock: role === 'owner' && !unlocked }],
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
      snoozed = false;
    },
  };
}
for (const width of [320, 390]) {
  test.describe('CO3 ' + width, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('shows the last end and counters, snoozes once and opens the correct shift', async ({
      page,
    }) => {
      const { writes, expire } = await setup(page, 'staff', false);
      const heading = page.getByRole('heading', { name: 'Rozlicz swój dzień' });
      await enlargeText(heading, width);
      await expectAuditTextFits(heading);
      await expect(page.getByText(/Zmiana zakończyła się o 19:00/)).toBeVisible();
      await expect(page.getByText('7', { exact: true })).toBeVisible();
      await expect(page.getByText('3', { exact: true })).toBeVisible();
      const later = button(page, 'Przypomnij za 30 min (jeszcze 1 raz)');
      await expectAuditTextFits(later);
      await expectAuditTextFits(button(page, 'Rozlicz teraz'));
      await later.click();
      await expect(heading).toHaveCount(0);
      expect(writes).toEqual([{ date, staffId: 'staff', action: 'snooze' }]);
      expire();
      await page.reload();
      await expect(heading).toBeVisible();
      await expect(later).toHaveCount(0);
      await button(page, 'Rozlicz teraz').click();
      await expect(page.getByRole('heading', { name: 'Mój dzień · 17.12' })).toBeVisible();
    });
    test('shows only the schedule and restores booking after confirming yesterday', async ({
      page,
    }) => {
      const { writes } = await setup(page, 'staff', true);
      const heading = page.getByRole('heading', { name: 'Najpierw rozlicz 17.12' });
      await enlargeText(heading, width);
      await expectAuditTextFits(heading);
      for (const text of ['10:00', 'Tomasz', '11:30', 'Marek'])
        await expect(page.getByText(text, { exact: true })).toBeVisible();
      const actions = button(page, 'Działania kalendarza');
      const create = button(page, 'Nowa wizyta');
      await expect(actions).toHaveCount(0);
      await expect(create).toHaveCount(0);
      await expect(page.getByText(/zł|Combo|Przypomnij za/)).toHaveCount(0);
      const settle = button(page, 'Rozlicz wczoraj');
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
      await expect(button(page, 'Kasa · 18.12')).toBeVisible();
      await page.getByTestId('day-summary-back').click();
      await stepCalendarDay(page, -1);
      await page.getByTestId('calendar-summary-action').click();
      await button(page, 'Kasa · 17.12').click();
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
