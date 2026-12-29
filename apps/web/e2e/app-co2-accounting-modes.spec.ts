import { expect, test, type Locator } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';
import { forManager, personOf, salonDay, serveDayReport, visitRow } from './day-report-fixture';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
const date = '2026-12-17';
const reports = '**' + auditBase + '/reports/';
const visit = {
  id: 'one',
  time: '11:00',
  customer: 'Adam K.',
  version: 1,
  amountGrosze: 12000,
  dueGrosze: 10000,
  bonusGrosze: 2000,
  voucherGrosze: 0,
  tipGrosze: 0,
  tipPaidOut: false,
  paid: false,
  marked: false,
  completed: true,
  method: null,
};
const person = {
  id: 'anna',
  name: 'Anna',
  snapshot: 'a'.repeat(64),
  settled: false,
  missing: 1,
  visits: [visit],
  clients: 1,
  totalGrosze: 12000,
  cashGrosze: 0,
  cardGrosze: 0,
  tipsOutGrosze: 0,
};
async function fits(control: Locator, width: number) {
  await expect(control).toBeVisible();
  expect(
    await control.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return {
        width: document.documentElement.scrollWidth,
        fits:
          box.left >= -1 &&
          box.right <= innerWidth + 1 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          el.scrollHeight <= el.clientHeight + 1,
      };
    }),
  ).toEqual({ width, fits: true });
}

for (const width of [320, 390]) {
  test.describe('CO2 ' + width, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date(date + 'T13:00:00Z'));
    });
    test('simple totals and a versioned salon setting with fixed automatic completion', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      await page.route(reports + 'settlement?*', (r) =>
        r.fulfill({
          json: {
            date,
            scope: 'location',
            controlled: false,
            staff: [
              { ...person, clients: 8, totalGrosze: 96000 },
              { ...person, id: 'jan', name: 'Jan', clients: 4, totalGrosze: 64000 },
            ],
          },
        }),
      );
      const rows = (id: string, clients: number, price: number) =>
        Array.from({ length: clients }, (_, n) =>
          visitRow(id + n, '11:00', 'Demo ' + id + n, 'Strzyżenie', price, 'cash'),
        );
      const shifts = [
        personOf('anna', 'Anna', rows('a', 8, 12000), undefined),
        personOf('jan', 'Jan', rows('j', 4, 16000), undefined),
      ];
      await serveDayReport(page, salonDay(date, shifts, []));
      const writes: unknown[] = [];
      const location = page.waitForResponse('**' + auditBase).then((r) => r.json());
      await page.route('**' + auditBase, async (r) => {
        if (r.request().method() !== 'PATCH') return r.fallback();
        writes.push(r.request().postDataJSON());
        return r.fulfill({
          json: { ...(await location), version: 2, settlementMode: 'reminder', countCash: true },
        });
      });
      await page.goto(preview());
      await page.getByTestId('calendar-summary-action').click();
      await page.getByTestId('day-top').click();
      const shift = (id: string) => page.getByTestId('day-staff-' + id);
      await expect(shift('anna')).toContainText(/8\sklientów.*960\s*zł/s);
      await expect(shift('jan')).toContainText(/4\sklientów.*640\s*zł/s);
      // Nobody settles in this salon, so nobody is marked as not settled.
      await expect(shift('anna')).not.toContainText('rozliczył');
      await page.getByTestId('day-team-back').click();
      await page.getByTestId('day-summary-back').click();
      await openBusinessMenu(page, 'Ustawienia');
      await page.getByRole('button', { name: 'Kto rozlicza dzień' }).click();
      await enlargeText(page.getByText('Kto rozlicza dzień', { exact: true }), width);
      await expect(page.getByText('Wizyta kończy się sama 30 min po zakończeniu')).toBeVisible();
      await expect(page.getByRole('radio', { name: 'Menedżer lub ja' })).toBeChecked();
      const required = page.getByRole('radio', { name: 'Specjaliści, obowiązkowo' });
      await fits(required, width);
      const control = page.getByRole('radio', { name: 'Specjaliści, z przypomnieniem' });
      await fits(control, width);
      await control.click();
      await expect(control).toBeChecked();
      await page.getByRole('switch', { name: 'Licz gotówkę' }).click();
      await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
      await expect(page.getByText('Zapisano.', { exact: true })).toBeVisible();
      await expect
        .poll(() => writes)
        .toEqual([{ version: 1, settlementMode: 'reminder', countCash: true }]);
    });
    test('simple mode needs no count today and keeps voluntary reconciliation for past days', async ({
      page,
    }) => {
      await installAuditSession(page, 'manager');
      await page.route('**' + auditBase + '/reports?*', (r) => {
        const from = new URL(r.request().url()).searchParams.get('from');
        return r.fulfill({
          json: {
            from,
            to: from,
            location: { currency: 'PLN' },
            scope: 'location',
            totals: { completed: 1, paid: 0, revenueGrosze: 0 },
            payments: [],
            tips: { totalGrosze: 0 },
          },
        });
      });
      await page.route(reports + 'settlement?*', (r) =>
        r.fulfill({
          json: {
            date: new URL(r.request().url()).searchParams.get('date'),
            scope: 'location',
            controlled: false,
            staff: [person],
          },
        }),
      );
      await page.route(reports + 'till-close?*', (r) =>
        r.fulfill({
          json: {
            date: new URL(r.request().url()).searchParams.get('date'),
            controlled: false,
            currency: 'PLN',
            visitsCashGrosze: 0,
            vouchersCashGrosze: 0,
            expectedCashGrosze: 0,
            movements: [],
            otherPayments: [],
            close: null,
            unclosedDay: '2026-12-16',
          },
        }),
      );
      const visits = [visitRow('one', '11:00', 'Adam K.', 'Strzyżenie', 12000, 'cash')];
      const shifts = [personOf('anna', 'Anna', visits, undefined)];
      await serveDayReport(page, forManager(salonDay(date, shifts, [])));
      await page.goto(preview());
      await page.getByTestId('calendar-summary-action').click();
      const count = page.getByRole('button', { name: 'Zamknij kasę', exact: true });
      await expect(page.getByTestId('day-top')).toContainText(/120\s*zł.*1.*klient/s);
      await expect(page.getByTestId('till-reminder')).toHaveCount(0);
      await expect(count).toHaveCount(0);
      await page.getByTestId('day-summary-back').click();
      await stepCalendarDay(page, -1);
      await page.getByTestId('calendar-summary-action').click();
      await fits(count, width);
      await expect(page.getByTestId('till-close-form')).toHaveCount(0);
      await count.click();
      await expect(page.getByTestId('till-close-form')).toBeVisible();
    });
    for (const role of ['staff', 'manager'] as const) {
      test(role + ' settles a shift and only management can count the till', async ({ page }) => {
        await installAuditSession(page, role);
        const own = role === 'staff';
        if (own) {
          await page.route('**' + auditBase, (r) =>
            r.fulfill({ json: { id: 'loc', controlledAccounting: true } }),
          );
        }
        let paid = false,
          settled = false;
        const writes: unknown[] = [];
        const data = () => ({
          date,
          scope: own ? 'own' : 'location',
          controlled: true,
          servicesGrosze: paid ? 10000 : 0,
          productsGrosze: 0,
          staff: [
            {
              ...person,
              settled,
              ...(paid
                ? {
                    missing: 0,
                    cardGrosze: 10000,
                    tipsOutGrosze: 1000,
                    visits: [
                      {
                        ...visit,
                        paid: true,
                        marked: true,
                        version: 2,
                        method: 'card',
                        tipGrosze: 1000,
                        tipPaidOut: true,
                      },
                    ],
                  }
                : {}),
            },
          ],
        });
        await page.route(reports + 'settlement*', (r) => {
          if (r.request().method() === 'PUT') {
            writes.push(r.request().postDataJSON());
            settled = true;
          }
          return r.fulfill({ json: data() });
        });
        await page.route('**' + auditBase + '/appointments/one/payment', (r) => {
          writes.push(r.request().postDataJSON());
          paid = true;
          return r.fulfill({ json: { id: 'one' } });
        });
        let tillReads = 0;
        await page.route(reports + 'till-close*', (r) => {
          const saving = r.request().method() === 'PUT';
          tillReads++;
          if (saving) writes.push(r.request().postDataJSON());
          return r.fulfill({
            json: {
              controlled: true,
              date,
              currency: 'PLN',
              movements: [],
              otherPayments: [],
              expectedCashGrosze: paid ? 54000 : 55000,
              close: saving ? { closedByName: 'Ola' } : null,
            },
          });
        });
        await page.goto(preview());
        await page.getByTestId('calendar-summary-action').click();
        const button = (name: string | RegExp) =>
          page.getByRole('button', { name, exact: typeof name === 'string' });
        const entry = button(own ? 'Mój dzień · 17.12' : 'Zamknij kasę');
        await expect(entry).toBeVisible();
        if (own)
          expect(
            (await page.requests()).filter((r) => r.url().includes('/reports/settlement')),
          ).toHaveLength(0);
        await entry.click();
        await enlargeText(
          page.getByRole('heading', { name: own ? 'Mój dzień · 17.12' : 'Kasa · 17.12' }),
          width,
        );
        if (!own) {
          await expect(button(/Zamknij kasę · czekamy na Anna/)).toBeDisabled();
          await button('Rozlicz za Anna ›').click();
        }
        const finish = button(/Zakończ zmianę · zaznacz 1 wizytę/);
        await expect(finish).toBeDisabled();
        await fits(finish, width);
        await expect(page.getByText(/🔒 Bonusy/).locator('..')).toContainText(/20,00\s*zł/);
        await expect(page.getByRole('textbox', { name: /Bonusy/ })).toHaveCount(0);
        await expect(page.getByText(/🔒 Bonusy/)).toBeVisible();
        for (const name of ['Gotówka', 'Karta', 'BLIK', 'Karta podarunkowa'])
          await fits(button(name), width);
        await button('Karta').click();
        await page.getByLabel('Napiwek', { exact: true }).fill('10');
        await expect(button(/Rozlicz · 110,00/)).toBeDisabled();
        await button('Tak, teraz').click();
        await button(/Rozlicz · 110,00/).click();
        await expect(button('Karta')).toBeDisabled();
        await expect(page.getByText('Gotówki powinno być u mnie').locator('..')).toContainText(
          /-10,00/,
        );
        if (own) {
          await button('Zakończ zmianę').click();
          await expect(button('Zmiana zakończona')).toBeDisabled();
          expect(tillReads).toBe(0);
          await expect(page.getByLabel('Kwota raportu dobowego')).toHaveCount(0);
        } else {
          // The last payment marked for a specialist finishes the shift (owner, 28.12.2026).
          await expect(button('Zmiana zakończona')).toBeDisabled();
          await button(/Wróć/).click();
          await expect(page.getByText('✓ rozliczył')).toBeVisible();
          await page.getByLabel('Ile gotówki jest w kasie?').fill('530');
          await expect(page.getByText('Brakuje').locator('..')).toContainText(/10,00/);
          await page.getByLabel('Kwota raportu dobowego').fill('110');
          await expect(page.getByText('Nadwyżka').locator('..')).toContainText(/10,00/);
          await button('Usługi i kosmetyki osobno').click();
          await page.getByLabel('Usługi', { exact: true }).fill('100');
          await expect(button('Zamknij kasę')).toBeDisabled();
          await page.getByLabel('Kosmetyki', { exact: true }).fill('10');
          await fits(button('Zamknij kasę'), width);
          await button('Zamknij kasę').click();
          await expect(button('Kasa zamknięta')).toBeDisabled();
        }
        expect(writes).toEqual([
          {
            version: 1,
            paid: true,
            checkout: { method: 'card', tipGrosze: 1000, totalGrosze: 11000, payTipNow: true },
          },
          { staffId: 'anna', date, snapshot: person.snapshot },
          ...(own
            ? []
            : [
                {
                  date,
                  countedCashGrosze: 53000,
                  note: null,
                  fiscal: { totalGrosze: 11000, servicesGrosze: 10000, productsGrosze: 1000 },
                },
              ]),
        ]);
      });
    }
  });
}
