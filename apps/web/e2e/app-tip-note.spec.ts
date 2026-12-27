import { expect, test, type Page } from '@playwright/test';
import type { DaySettlement } from '../../mobile-business/src/api';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
const date = '2026-12-26';
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

type Visit = DaySettlement['staff'][number]['visits'][number];
const visit = (id: string, time: string, customer: string, paid = false): Visit => ({
  id,
  time,
  customer,
  version: 1,
  amountGrosze: 10000,
  dueGrosze: 10000,
  bonusGrosze: 0,
  voucherGrosze: 0,
  tipGrosze: paid ? 1000 : 0,
  tipPaidOut: false,
  paid,
  marked: paid,
  completed: true,
  method: paid ? 'cash' : null,
});

async function open(page: Page, role: 'staff' | 'owner', locale: (typeof LOCALES)[number]) {
  const visits = [visit('one', '11:00', 'Jan', true), visit('two', '11:40', 'Marek')];
  const notes = new Map([['one', 'Paid 80, brings 20 tomorrow']]);
  const writes: unknown[] = [];
  await page.clock.setFixedTime(new Date(date + 'T19:00:00Z'));
  await installAuditSession(page, role);
  if (role === 'staff')
    await page.route(base, (r) => r.fulfill({ json: { id: 'loc', settlementMode: 'reminder' } }));
  await page.route(base + '/reports/settlement?*', (r) =>
    r.fulfill({
      json: {
        date,
        scope: role === 'staff' ? 'own' : 'location',
        controlled: true,
        countCash: false,
        servicesGrosze: 20000,
        productsGrosze: 0,
        tipsGrosze: visits.reduce((sum, v) => sum + v.tipGrosze, 0),
        notes: visits
          .filter((v) => notes.has(v.id))
          .map((v) => ({
            visitId: v.id,
            staffId: 'staff',
            time: v.time,
            customer: v.customer,
            amountGrosze: v.amountGrosze,
            note: notes.get(v.id)!,
          })),
        staff: [
          {
            id: 'staff',
            name: 'Anna',
            snapshot: 'a'.repeat(64),
            settled: false,
            missing: visits.filter((v) => !v.marked).length,
            clients: 2,
            totalGrosze: 20000,
            cashGrosze: 10000,
            cardGrosze: 0,
            tipsOutGrosze: 0,
            visits,
          },
        ],
      } satisfies DaySettlement,
    }),
  );
  await page.route(base + '/reports/till-close?*', (r) =>
    r.fulfill({ json: { date, controlled: false, expectedCashGrosze: 0, close: null } }),
  );
  await page.route(base + '/appointments/two/payment', (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    notes.set('two', body.paymentNote);
    visits[1] = {
      ...visits[1]!,
      paid: true,
      marked: true,
      version: 2,
      method: body.checkout.method,
      tipGrosze: body.checkout.tipGrosze,
    };
    return r.fulfill({ json: { id: 'two' } });
  });
  await page.route(base + '/appointments/one/payment-note', (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    if (body.paymentNote) notes.set('one', body.paymentNote);
    else notes.delete('one');
    return r.fulfill({ json: { id: 'one', ...body } });
  });
  await page.goto(preview());
  await page.getByTestId('calendar-summary-action').click();
  const w = DICTIONARIES[locale].accounting;
  await button(page, (role === 'staff' ? w.myDay : w.summary) + ' · 26.12').click();
  return writes;
}

test.describe('390', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });
  test('a tip and a note are saved with the payment, and a note can be changed later', async ({
    page,
  }) => {
    const writes = await open(page, 'staff', 'pl');
    await expect(page.getByText('Notatki · 1')).toBeVisible();
    await button(page, 'Karta').last().click();
    const tip = page.getByLabel('Napiwek', { exact: true });
    const note = page.getByLabel('Notatka', { exact: true });
    const [a, b] = [(await tip.boundingBox())!, (await note.boundingBox())!];
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
    expect(b.width).toBeGreaterThan(a.width * 1.5);
    await tip.fill('15');
    await note.fill('  Zapłacił za 2 wizyty ');
    // The payout of a tip left on the card is still asked.
    await button(page, 'Nie, z wypłatą').click();
    await page.getByRole('button', { name: /^Rozlicz · 115/ }).click();
    await expect(page.getByText('Notatki · 2')).toBeVisible();
    await expect(page.getByText('Napiwki w tym dniu').locator('..')).toContainText(/25,00/);
    await button(page, 'Zmień notatkę: 11:00 Jan').click();
    await expect(note).toHaveValue('Paid 80, brings 20 tomorrow');
    await note.fill('');
    await button(page, 'Zapisz notatkę').click();
    await expect(page.getByText('Notatki · 1')).toBeVisible();
    await expect(button(page, '+ Notatka: 11:00 Jan')).toBeVisible();
    expect(writes).toEqual([
      {
        version: 1,
        paid: true,
        paymentNote: 'Zapłacił za 2 wizyty',
        checkout: { method: 'card', tipGrosze: 1500, totalGrosze: 11500, payTipNow: false },
      },
      { paymentNote: null },
    ]);
  });

  test('the owner reads the notes and the tips in the report of the day', async ({ page }) => {
    await open(page, 'owner', 'pl');
    await expect(page.getByText('Notatki · 1')).toBeVisible();
    await expect(page.getByText('Paid 80, brings 20 tomorrow')).toBeVisible();
    await expect(page.getByText('Napiwki w tym dniu').locator('..')).toContainText(/10,00/);
    await button(page, '‹ Wróć').click();
    await expect(page.getByText('Notatki · 1')).toBeVisible();
  });
});

test('the card of the visit shows the note, and the owner can change it', async ({ page }) => {
  await page.clock.setFixedTime(new Date(date + 'T19:00:00Z'));
  await installAuditSession(page, 'owner');
  const appointment = {
    id: 'visit',
    version: 3,
    date,
    time: '11:00',
    start: date + 'T10:00:00Z',
    end: date + 'T10:30:00Z',
    durationMinutes: 30,
    service: { id: 'cut', name: 'Combo', priceGrosze: 10000, durationMinutes: 30 },
    priceGrosze: 10000,
    discountGrosze: 0,
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'jan', name: 'Jan' },
    status: 'completed',
    paidAt: date + 'T11:00:00Z',
    paymentMethod: 'cash',
    checkoutMethod: 'cash',
    autoCompletedAt: date + 'T11:00:00Z',
    tipGrosze: 0,
    paymentNote: 'Paid 80, brings 20 tomorrow',
  };
  const path = base + '/appointments/visit';
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [appointment],
      },
    }),
  );
  await page.route(path, (r) => r.fulfill({ json: appointment }));
  await page.route(path + '/photos', (r) => r.fulfill({ json: { items: [] } }));
  await page.route(path + '/products', (r) => r.fulfill({ json: { sales: [], totalGrosze: 0 } }));
  await page.route(path + '/payment-note', (r) =>
    r.fulfill({ json: { ...appointment, ...r.request().postDataJSON() } }),
  );
  await page.goto(preview());
  await page.getByRole('button', { name: /Jan · Combo/ }).click();
  await expect(page.getByText('Notatka o płatności')).toBeVisible();
  await expect(page.getByText(appointment.paymentNote)).toBeVisible();
  await button(page, 'Zmień notatkę: 11:00 Jan').click();
  await page.getByLabel('Notatka', { exact: true }).fill('Zapłacone w całości');
  await button(page, 'Zapisz notatkę').click();
  await expect(page.getByText('Zapłacone w całości')).toBeVisible();
  await expect(page.getByText(appointment.paymentNote)).toHaveCount(0);
});

for (const locale of LOCALES)
  for (const width of [320, 360, 390])
    test.describe(`${locale} ${width}`, () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
      test('no payment method breaks inside its name and the fields fit', async ({ page }) => {
        const t = DICTIONARIES[locale];
        await open(page, 'staff', locale);
        const { cash, card, blik } = t.visit.paymentMethods;
        for (const name of [cash, card, blik, t.checkout.voucher])
          expect(
            await button(page, name)
              .last()
              .getByText(name, { exact: true })
              .evaluate((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                const box = el.parentElement!.getBoundingClientRect();
                const text = range.getBoundingClientRect();
                // A name of two words may take two lines, but no word is broken.
                const node = el.firstChild!;
                const lines = [...node.textContent!.matchAll(/\S+/g)].map((word) => {
                  range.setStart(node, word.index);
                  range.setEnd(node, word.index + word[0].length);
                  return range.getClientRects().length;
                });
                return [Math.max(...lines), text.left >= box.left && text.right <= box.right];
              }),
            name,
          ).toEqual([1, true]);
        await button(page, card).last().click();
        const [a, b] = [
          (await page.getByLabel(t.checkout.tip, { exact: true }).boundingBox())!,
          (await page.getByLabel(t.checkout.note, { exact: true }).boundingBox())!,
        ];
        expect(b.y > a.y + a.height).toBe(width === 320);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    });
