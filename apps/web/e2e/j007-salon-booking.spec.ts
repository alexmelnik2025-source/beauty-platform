import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { stepCalendarDay } from './calendar-day-navigation';
import { serveApp } from './mobile-app';
import { chosenTime, openNewClient, openOtherTime } from './new-visit';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 800 },
  isMobile: true,
});

for (const outside of [false, true]) {
  test(
    outside ? 'J007: book a free service after work' : 'J007: book and move the same visit',
    async ({ request, page }) => {
      const salon = await createRoleSalon(request);
      const owner = await salon.login('owner');
      const headers = { Authorization: 'Bearer ' + owner.accessToken };
      async function read(path: string) {
        const response = await request.get(path, { headers });
        await expect(response).toBeOK();
        return response.json();
      }
      const [location] = await read(salon.base + '/locations');
      const base = salon.base + '/locations/' + location.id;
      const date = addDays(salon.today, 1);
      const staff = (await read(base + '/staff')).find(
        (s: { displayName: string }) => s.displayName === 'EJ Staff',
      );
      const service = outside ? 'Konsultacja ' + 'J'.repeat(88) : 'EJ Cut';
      if (outside) {
        await expect(
          await request.post(base + '/services', {
            headers,
            data: {
              name: service,
              durationMinutes: 30,
              priceGrosze: 0,
              staffIds: [staff.id],
            },
          }),
        ).toBeOK();
      }
      const customer = 'Mira J007';
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const n = pl.newVisit;
      await seedBusinessLocale(page);
      await page.addInitScript(
        (token) => localStorage.setItem('beauty.business.refreshToken', token),
        owner.refreshToken,
      );
      const app = await serveApp('mobile-business');
      try {
        await page.goto(app.url);
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        await stepCalendarDay(page, 1);
        await expect(button(/EJ Own Client · EJ Cut( · .+)?$/)).toBeVisible();
        await button(pl.day.actions).click();
        await button(n.title).click();
        await button(new RegExp('^' + service + ' ·')).click();
        if (outside) {
          await openOtherTime(page, n);
          await button(n.afterWork).click();
          await expect(chosenTime(page, n, '17:00 · ' + n.outsideWork)).toBeVisible();
        } else {
          await button('EJ Staff').click();
          await button('13:00').click();
        }
        await openNewClient(page, n, customer);
        await page.getByLabel(n.phone, { exact: true }).fill('600100207');
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().endsWith(base + '/appointments') && r.request().method() === 'POST',
          ),
          button(n.save + (outside ? ' · 0 zł' : ' · 80 zł')).click(),
        ]);
        expect(response.status()).toBe(201);
        const { id } = await response.json();
        expect(id).toBeTruthy();
        async function checkCalendar(time: string) {
          const { appointments } = await read(base + '/calendar?from=' + date + '&to=' + date);
          expect(
            appointments.filter(
              (a: { customer: { name: string } | null }) => a.customer?.name === customer,
            ),
          ).toEqual([
            expect.objectContaining({
              id,
              date,
              time,
              customer: expect.objectContaining({ email: null }),
              priceGrosze: outside ? 0 : 8000,
              staff: expect.objectContaining({ id: staff.id }),
              service: expect.objectContaining({ name: service }),
            }),
          ]);
        }
        await checkCalendar(outside ? '17:00' : '13:00');
        if (!outside) {
          await button(pl.visit.move).click();
          await button('14:00').click();
          await button(pl.visit.yes).click();
          await expect(page.getByText(pl.visit.moved)).toBeVisible();
          await checkCalendar('14:00');
        }
        await button(pl.visit.back).click();
        const visit = (time: string) => button(time + ' ' + customer + ' · ' + service);
        await expect(visit(outside ? '17:00' : '14:00')).toBeVisible();
        if (!outside) await expect(visit('13:00')).toHaveCount(0);
      } finally {
        app.server.close();
      }
    },
  );
}
