import { mockBookingSteps } from './booking-steps-fixture';
import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { serveApp } from './mobile-app';
import { openClientTab } from './client-tabs';
import { enlargeText } from './app-audit-client-fixture';
import { settleName } from './visit-checkout';

const preview = useAuditPreview();
const date = '2026-12-19';
const appointment = {
  id: 'visit',
  version: 2,
  date,
  time: '11:00',
  start: date + 'T10:00:00Z',
  end: date + 'T10:30:00Z',
  durationMinutes: 30,
  service: { id: 'cut', name: 'Combo', priceGrosze: 20000, durationMinutes: 30 },
  priceGrosze: 20000,
  discountGrosze: 0,
  staff: { id: 'staff', displayName: 'Anna' },
  customer: { id: 'ewa', name: 'Ewa' },
  status: 'completed',
  paidAt: null,
  tipGrosze: 0,
  autoCompletedAt: date + 'T11:00:00Z',
  paidBonusGrosze: 2000,
};
for (const width of [320, 390]) {
  test.describe('CO1 ' + width, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('settles an automatically completed visit with locked bonuses and card tips', async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      await installAuditSession(page, 'owner');
      const base = '**' + auditBase;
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
      await page.route(path + '/products', (r) =>
        r.fulfill({ json: { sales: [], totalGrosze: 0 } }),
      );
      await page.route(base + '/products', (r) => r.fulfill({ json: { products: [] } }));
      await page.route(path + '/reservations', (r) =>
        r.fulfill({ json: { reservations: [], toHandGrosze: 0 } }),
      );
      const writes: unknown[] = [];
      await page.route(path + '/payment', (r) => {
        writes.push(r.request().postDataJSON());
        return r.fulfill({
          json: {
            ...appointment,
            paidAt: appointment.autoCompletedAt,
            version: 3,
            tipGrosze: 1000,
            tipMethod: 'card',
            paymentMethod: 'card',
            checkoutMethod: 'card',
            tipPaidOut: true,
          },
        });
      });
      const button = (name: string | RegExp) =>
        page.getByRole('button', { name, exact: typeof name === 'string' });
      await page.goto(preview());
      await button(/Ewa · Combo/).click();
      await enlargeText(page.getByText(settleName()), width);
      await expect(page.getByText(/Zakończona automatycznie/)).toBeVisible();
      await button(settleName()).click();
      await expect(page.getByText('Bonusy', { exact: true })).toBeVisible();
      await button('5%').click();
      await button('Karta · terminal').click();
      const pay = button(/190,00.*Rozlicz/);
      await expect(pay).toBeDisabled();
      await expect(page.getByText('Wypłacić Anna gotówką z kasy?')).toBeVisible();
      await button('Tak, teraz').click();
      await expect(pay).toBeInViewport({ ratio: 1 });
      await pay.click();
      await expect(page.getByText(/Napiwki wypłacone z kasy.*Anna.*10\s*zł/)).toBeVisible();
      expect(writes).toEqual([
        {
          version: 2,
          paid: true,
          checkout: {
            method: 'card',
            serviceIds: [],
            discountGrosze: 0,
            tipGrosze: 1000,
            totalGrosze: 19000,
            payTipNow: true,
          },
        },
      ]);
    });
  });
}

test('the client reserves and releases a salon bonus before the visit', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    await page.clock.setFixedTime(new Date('2026-12-18T10:00:00Z'));
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'co1'));
    const visit = {
      ...appointment,
      salon: { name: 'Studio', slug: 'studio', addressLine: 'Prosta', city: 'Warszawa' },
      currency: 'PLN',
      timezone: 'Europe/Warsaw',
      status: 'confirmed',
      canChange: false,
      coupons: [],
      paidBonusGrosze: 0,
      availableBonusGrosze: 2000,
    };
    const path = '/v1/client/appointments/visit';
    const replies: Record<string, unknown> = {
      '/v1/client/me': { id: 'client', email: 'client@example.test', locale: 'pl' },
      '/v1/client/waitlist': { items: [] },
      '/v1/client/appointments?scope=upcoming': { items: [visit] },
      '/v1/client/appointments?scope=past': { items: [] },
      [path]: visit,

      [path + '/photos']: { items: [] },
      [path + '/products']: { reservations: [], available: [], currency: 'PLN', canChange: false },
    };
    const writes: number[] = [];
    await page.route('**/v1/**', (r) => {
      const url = new URL(r.request().url());
      if (url.pathname === path + '/bonus' && r.request().method() === 'PUT') {
        const { amountGrosze } = r.request().postDataJSON();
        writes.push(amountGrosze);
        return r.fulfill({ json: { ...visit, reservedBonusGrosze: amountGrosze } });
      }
      const json = replies[url.pathname + url.search];
      return json ? r.fulfill({ json }) : r.fulfill({ status: 404 });
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await page.getByRole('button', { name: /11:00 Combo, Studio/ }).click();
    const bonus = page.getByRole('switch', { name: /^Moje bonusy.*20\s*zł/ });
    await bonus.click();
    await expect(bonus).toBeChecked();
    await expect(bonus).toBeEnabled();
    await bonus.click();
    await expect.poll(() => writes).toEqual([2000, 0]);
  } finally {
    app.server.close();
  }
});

test('the booking summary reserves only the amount offered for the current hold', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    await page.setViewportSize({ width: 320, height: 800 });
    const wishQuestions = { mood: false, note: false, drinks: [] };
    const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', wishQuestions);
    await page.route('**/v1/public/locations/studio-nz', (r) =>
      r.fulfill({
        json: {
          slug: 'studio-nz',
          name: 'Studio NZ',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          services: [service],
          categories: [],
          staff: [staff, { ...staff, id: 'Jan', displayName: 'Jan' }],
          wishQuestions,
          loyaltyEnabled: true,
        },
      }),
    );
    await page.route('**/v1/client/holds/nz/bonus', (r) => {
      expect(r.request().postDataJSON()).toEqual({ holdToken: 'token' });
      return r.fulfill({ json: { availableGrosze: 2400 } });
    });
    const confirmations: unknown[] = [];
    await page.route('**/v1/client/holds/nz/confirm', (r) => {
      confirmations.push(r.request().postDataJSON());
      return r.fulfill({
        json: {
          manageToken: 'co1',
          appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
        },
      });
    });
    await page.goto(app.url + path);
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    await enlargeText(page.getByRole('heading', { name: 'Wybierz specjalistę' }));
    await button(/^Ola,.*80\s*zł/).click();
    await button(slot.time).click();
    await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
    await page.getByLabel('Telefon', { exact: true }).fill('600100200');
    await button('Dalej').click();
    // The row already says how much can be spent; the choice opens with a tap.
    const row = page.getByTestId('summary-code');
    await expect(row).toContainText(/24\s*zł/);
    await row.click();
    await button(/Zapłać bonusami 24\s*zł/).click();
    await button('Umów wizytę').click();
    await expect
      .poll(() => confirmations)
      .toEqual([expect.objectContaining({ holdToken: 'token', bonusGrosze: 2400 })]);
  } finally {
    app.server.close();
  }
});
