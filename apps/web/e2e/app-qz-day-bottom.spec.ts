import { expect, test } from '@playwright/test';
import { installAuditSession, openAuditSalon } from './audit-business';
import { refreshCalendarDay } from './calendar-day-navigation';
import { serveApp } from './mobile-app';
test.use({ isMobile: true, hasTouch: true, locale: 'pl-PL' });
let preview: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  preview = await serveApp('mobile-business');
});
test.afterAll(() => preview?.server.close());
for (const width of [320, 390])
  test('Day overview and actions at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await installAuditSession(page, 'owner');
    await openAuditSalon(page, preview.url);
    await expect(page.getByRole('button', { name: /wolne okna dziś/ })).toBeVisible();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    const windows = page.getByRole('button', { name: '0 · wolne okna dziś' });
    await windows.click();
    await expect(page.getByText('Brak wolnych okien')).toBeVisible();
    await Promise.all([
      page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/calendar')),
      refreshCalendarDay(page),
    ]);
    for (const label of ['Pracują', 'Udostępnij plan dnia'])
      await expect(page.getByText(label, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Działania kalendarza' }).click();
    for (const name of ['Nowa wizyta', 'Zablokuj czas', 'Wyślij plan dnia'])
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Działania kalendarza' }).click();
    await page.getByRole('button', { name: /^Powiadomienia/ }).click();
    await expect(page.getByText('Powiadomienia', { exact: true }).first()).toBeVisible();
  });
