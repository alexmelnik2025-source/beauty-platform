import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe(width + ' px', () => {
    test.use({ viewport: { width, height: 740 }, locale: 'pl', isMobile: true });
    test('shows each window and the offer deadline in salon time', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const date = '2026-12-05';
      await page.clock.setFixedTime(new Date(date + 'T09:30:00Z'));
      const base = { date, createdAt: date + 'T08:30:00Z', serviceName: 'Strzyżenie' };
      await page.route('**' + auditBase + '/waitlist?*', (route) =>
        route.fulfill({
          json: {
            items: [
              { ...base, id: 'a', name: 'Anna', status: 'waiting' },
              {
                ...base,
                id: 'b',
                name: 'Beata',
                status: 'offered',
                windowFrom: '12:00',
                windowTo: '19:00',
                offerTime: '15:30',
                offerExpiresAt: date + 'T10:45:00Z',
                autoBook: true,
              },
              { ...base, id: 'c', name: 'Celina', status: 'booked' },
            ],
          },
        }),
      );
      await page.goto(app.url);
      await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: pl.waitlist.title, exact: true }).click();
      const list = page.getByLabel(pl.waitlist.title, { exact: true });
      await expect(list.getByText('cały dzień', { exact: true })).toHaveCount(2);
      await expect(list.getByText(/^Czeka/)).toBeVisible();
      await expect(list.getByText('12:00–19:00')).toBeVisible();
      await expectAuditTextFits(list.getByText('Termin 15:30 trzymany do 11:45'));
      await expect(list.getByText('Zarezerwowano z listy')).toBeVisible();
      await expect(list.getByRole('button', { name: pl.waitlist.remove + ': Celina' })).toHaveCount(
        0,
      );
      await expect(list.getByText(pl.waitlist.automaticBooking)).toHaveCount(0);
    });
  });
}
