import { expect, test, type Page } from '@playwright/test';
import type { Calendar, DaySettlement } from '../../mobile-business/src/api';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
const date = '2026-12-17';
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shade = (page: Page) => page.getByTestId('settle-window');
const strip = (page: Page) => page.getByTestId('settle-strip');
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });

type Visit = DaySettlement['staff'][number]['visits'][number];
const visit = (over: Partial<Visit>): Visit => ({
  id: 'one',
  time: '18:00',
  customer: 'Adam',
  version: 1,
  amountGrosze: 8000,
  dueGrosze: 8000,
  bonusGrosze: 0,
  voucherGrosze: 0,
  tipGrosze: 0,
  tipPaidOut: false,
  paid: false,
  marked: false,
  completed: true,
  method: null,
  ...over,
});

async function setup(
  page: Page,
  options: { required?: boolean; role?: 'staff' | 'owner'; countCash?: boolean; visits?: Visit[] },
) {
  const { required = false, role = 'staff', countCash = false } = options;
  let visits = options.visits ?? [visit({})];
  let settled = false;
  let due = true;
  const writes: unknown[] = [];
  await page.clock.install({ time: new Date(date + 'T18:30:00Z') });
  await installAuditSession(page, role);
  await page.route(base, (r) =>
    r.fulfill({
      json: { id: 'loc', currency: 'PLN', settlementMode: required ? 'required' : 'reminder' },
    }),
  );
  await page.route(base + '/calendar?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    const unmarked = visits.filter((v) => !v.marked);
    return r.fulfill({
      json: {
        from: params.get('from')!,
        to: params.get('to')!,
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
        ...(due && !settled && role === 'staff'
          ? {
              settle: {
                date,
                staffId: 'staff',
                required,
                missing: unmarked.length,
                missingGrosze: unmarked.reduce((sum, v) => sum + v.dueGrosze, 0),
              },
            }
          : {}),
      } satisfies Calendar,
    });
  });
  await page.route(base + '/reports/settlement?*', (r) => {
    const cashGrosze = visits.reduce((sum, v) => sum + (v.method === 'cash' ? v.dueGrosze : 0), 0);
    return r.fulfill({
      json: {
        date,
        scope: role === 'staff' ? 'own' : 'location',
        controlled: true,
        countCash,
        servicesGrosze: cashGrosze,
        productsGrosze: 0,
        staff: [
          {
            id: 'staff',
            name: 'Anna',
            snapshot: 'a'.repeat(64),
            settled,
            missing: visits.filter((v) => !v.marked).length,
            clients: visits.length,
            totalGrosze: cashGrosze,
            cashGrosze,
            cardGrosze: 0,
            tipsOutGrosze: 0,
            visits,
          },
        ],
      },
    });
  });
  await page.route(base + '/reports/settlement', (r) => {
    writes.push(r.request().postDataJSON());
    settled = true;
    return r.fulfill({ json: {} });
  });
  await page.route(base + '/reports/till-close?*', (r) =>
    r.fulfill({ json: { date, controlled: countCash, expectedCashGrosze: 8000, close: null } }),
  );
  await page.route(base + '/appointments/one/status', (r) => {
    const { status, version } = r.request().postDataJSON();
    writes.push({ status, version });
    visits = status === 'no_show' ? [] : visits.map((v) => ({ ...v, completed: true, version: 2 }));
    return r.fulfill({ json: { id: 'one', version: 2 } });
  });
  await page.route(base + '/appointments/one/payment', (r) => {
    const { version, checkout } = r.request().postDataJSON();
    writes.push({ version, method: checkout.method });
    visits = visits.map((v) => ({
      ...v,
      version: version + 1,
      paid: true,
      marked: true,
      method: checkout.method,
    }));
    return r.fulfill({ json: { id: 'one' } });
  });
  await page.goto(preview());
  return {
    writes,
    setDue(value: boolean) {
      due = value;
    },
  };
}

test('the reminder closes, leaves the strip and comes back in ten minutes or on return', async ({
  page,
}) => {
  await setup(page, {});
  await expect(shade(page)).toContainText('1 wizyta');
  await button(page, 'Zamknij').click();
  await expect(shade(page)).toHaveCount(0);
  await expect(strip(page)).toContainText('17.12 nierozliczony · 1');
  await page.clock.fastForward('09:00');
  await expect(shade(page)).toHaveCount(0);
  await page.clock.fastForward('01:05');
  await expect(shade(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shade(page)).toHaveCount(0);
  // The app goes to the background and is opened again.
  for (const state of ['hidden', 'visible'])
    await page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await expect(shade(page)).toBeVisible();
  await button(page, 'Zamknij, zrobię to później').click();
  await strip(page).getByRole('button', { name: 'Rozlicz' }).click();
  await expect(page.getByRole('heading', { name: 'Mój dzień · 17.12' })).toBeVisible();
});

test('the required window cannot be closed and opens the app after the shift is finished', async ({
  page,
}) => {
  const { writes } = await setup(page, { required: true });
  await expect(shade(page).getByRole('heading', { name: 'Koniec zmiany' })).toBeVisible();
  await expect(button(page, 'Zamknij')).toHaveCount(0);
  await expect(button(page, 'Zamknij, zrobię to później')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(shade(page)).toBeVisible();
  // Nothing behind the window can be reached.
  await expect(button(page, 'Działania kalendarza')).toHaveCount(0);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body ||
          !!document.activeElement!.closest('[data-testid="settle-window"]'),
      ),
    ).toBe(true);
  }
  await expect(button(page, 'Wyloguj się')).toBeVisible();
  await button(page, 'Zaznacz klientów').click();
  await button(page, '‹ Wróć').click();
  await expect(shade(page)).toBeVisible();
  await button(page, 'Zaznacz klientów').click();
  await button(page, 'Gotówka').click();
  await page.getByRole('button', { name: /^Rozlicz · 80/ }).click();
  await expect(page.getByText('Wszyscy klienci zaznaczeni')).toBeVisible();
  await expect(page.getByText('Gotówki w kasie nie trzeba liczyć.')).toBeVisible();
  await button(page, 'Zakończ zmianę').click();
  await expect(button(page, 'Zmiana zakończona')).toBeDisabled();
  await button(page, '‹ Wróć').click();
  await expect(button(page, 'Działania kalendarza')).toBeVisible();
  await expect(shade(page)).toHaveCount(0);
  await expect(strip(page)).toHaveCount(0);
  expect(writes).toEqual([
    { version: 1, method: 'cash' },
    { date, staffId: 'staff', snapshot: 'a'.repeat(64) },
  ]);
});

test('waits until the booking form is left, even when required', async ({ page }) => {
  const { setDue } = await setup(page, { required: true });
  await expect(shade(page)).toBeVisible();
  setDue(false);
  await page.reload();
  await button(page, 'Działania kalendarza').click();
  await button(page, 'Nowa wizyta').click();
  await expect(button(page, '‹ Wróć')).toBeVisible();
  setDue(true);
  const refreshed = page.waitForResponse(base + '/calendar?*');
  await page.clock.fastForward(31_000);
  await refreshed;
  await expect(shade(page)).toHaveCount(0);
  await button(page, '‹ Wróć').click();
  await expect(shade(page)).toBeVisible();
});

test('the last client can be marked right after the visit ends', async ({ page }) => {
  const { writes } = await setup(page, { visits: [visit({ completed: false, ended: true })] });
  await button(page, 'Rozlicz teraz').click();
  await expect(page.getByRole('button', { name: /^Klient nie przyszedł/ })).toBeVisible();
  await button(page, 'Karta').click();
  await page.getByRole('button', { name: /^Rozlicz · 80/ }).click();
  await expect(button(page, 'Zakończ zmianę')).toBeEnabled();
  expect(writes).toEqual([
    { status: 'completed', version: 1 },
    { version: 2, method: 'card' },
  ]);
});

test('a client who did not come leaves nothing to mark', async ({ page }) => {
  const { writes } = await setup(page, { visits: [visit({ completed: false, ended: true })] });
  await button(page, 'Rozlicz teraz').click();
  await page.getByRole('button', { name: /^Klient nie przyszedł/ }).click();
  await expect(button(page, 'Zakończ zmianę')).toBeEnabled();
  expect(writes).toEqual([{ status: 'no_show', version: 1 }]);
});

for (const countCash of [false, true])
  test('the owner settles a shift, counting the cash: ' + countCash, async ({ page }) => {
    await setup(page, {
      role: 'owner',
      countCash,
      visits: [visit({ paid: true, marked: true, method: 'cash' })],
    });
    await page.getByTestId('calendar-summary-action').click();
    await button(page, countCash ? 'Zamknij kasę' : 'Wynik dnia · 17.12').click();
    const counted = page.getByLabel('Ile gotówki jest w kasie?');
    await expect(counted).toHaveCount(countCash ? 1 : 0);
    await button(page, 'Rozlicz za Anna ›').click();
    await button(page, 'Zakończ zmianę').click();
    await expect(page.getByText('✓ rozliczył')).toBeVisible();
    if (!countCash) return;
    await expect(page.getByText('Wszyscy specjaliści zakończyli zmianę')).toBeVisible();
    await counted.fill('60');
    await expect(page.getByText('Brakuje').locator('..')).toContainText(/20/);
    await page.getByLabel('Kwota raportu dobowego').fill('80');
    await expect(page.getByText('Raport', { exact: true }).locator('..')).toContainText(
      'Zgadza się ✓',
    );
  });
