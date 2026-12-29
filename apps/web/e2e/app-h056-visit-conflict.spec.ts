import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { stepCalendarDay } from './calendar-day-navigation';
import { serveApp } from './mobile-app';

const v = pl.visit;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const action of ['move', 'cancel'] as const) {
  test(`two phones: a stale ${action} confirmation cannot overwrite a colleague's move`, async ({
    browser,
    playwright,
  }) => {
    const api = await playwright.request.newContext({
      baseURL: process.env.API_URL ?? 'http://localhost:4000',
      extraHTTPHeaders: freshAddress(),
    });
    const app = await serveApp('mobile-business');
    const phone = () =>
      browser.newPage({
        viewport: { width: 320, height: 740 },
        isMobile: true,
        locale: 'pl-PL',
        timezoneId: 'Europe/Warsaw',
      });
    const pages = await Promise.all([phone(), phone()]);
    try {
      const salon = await createRoleSalon(api);
      async function prepare(page: Page, role: 'owner' | 'manager', time: string) {
        const tokens = await salon.login(role);
        await seedBusinessLocale(page);
        await page.addInitScript(
          (token) => localStorage.setItem('beauty.business.refreshToken', token),
          tokens.refreshToken,
        );
        await page.clock.setFixedTime(new Date(salon.today + 'T12:00:00Z'));
        await page.goto(app.url);
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        await stepCalendarDay(page, 1);
        await page.getByRole('button', { name: /EJ Own Client · EJ Cut$/ }).click();
        if (role === 'manager' && action === 'cancel') {
          await button(page, v.cancel).click();
          await page.getByRole('textbox', { name: v.reason }).fill('Na prośbę klienta');
          await button(page, v.cancel).click();
          await expect(button(page, v.cancelYes)).toBeVisible();
        } else {
          await button(page, v.move).click();
          await button(page, time).click();
          await expect(button(page, v.yes)).toBeVisible();
        }
      }
      const [owner, manager] = pages;
      await Promise.all([prepare(owner, 'owner', '13:00'), prepare(manager, 'manager', '15:00')]);
      async function confirm(page: Page, cancel = false) {
        const path = cancel ? '/cancel' : '/reschedule';
        const response = page.waitForResponse(
          (r) => r.url().endsWith(path) && r.request().method() === 'POST',
        );
        await button(page, cancel ? v.cancelYes : v.yes).click();
        return { page, response: await response };
      }
      // Race both moves. For cancellation, let the move finish with the other confirmation still open.
      const results =
        action === 'move'
          ? await Promise.all([confirm(owner), confirm(manager)])
          : [await confirm(owner), await confirm(manager, true)];
      expect(results.map((r) => r.response.status()).sort()).toEqual([200, 409]);
      const winner = results.find((r) => r.response.ok())!;
      const loser = results.find((r) => !r.response.ok())!;
      const visitUrl = winner.response.url().replace(/\/reschedule$/, '');
      expect(loser.response.url()).toBe(visitUrl + (action === 'move' ? '/reschedule' : '/cancel'));
      expect(await loser.response.json()).toMatchObject({ error: { code: 'VERSION_CONFLICT' } });
      const saved = await winner.response.json();
      const version = winner.response.request().postDataJSON().version;
      expect(loser.response.request().postDataJSON().version).toBe(version);
      expect(saved.version).toBe(version + 1);
      expect(saved.time).toBe(winner.page === owner ? '13:00' : '15:00');
      await expect(winner.page.getByText(v.moved)).toBeVisible();
      await expect(loser.page.getByText(v.conflict)).toBeVisible();
      await expect(button(loser.page, action === 'move' ? v.yes : v.cancelYes)).toHaveCount(0);
      await expect(loser.page.getByText(v.conflict)).toBeInViewport();
      await expect(loser.page.getByRole('heading', { name: saved.time + '–' })).toBeInViewport();
      for (const page of pages) {
        await expect(page.getByText(saved.time + '–')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      }
      const current = await api.get(visitUrl, {
        headers: { Authorization: 'Bearer ' + salon.ownerAccessToken },
      });
      await expect(current).toBeOK();
      expect(await current.json()).toMatchObject({
        start: saved.start,
        version: saved.version,
        status: 'confirmed',
      });
      if (action === 'cancel') {
        await button(manager, v.cancel).click();
        await expect(manager.getByRole('textbox', { name: v.reason })).toHaveValue(
          'Na prośbę klienta',
        );
        await expect(button(manager, v.cancelYes)).toHaveCount(0);
      } else {
        await button(loser.page, v.move).click();
        await expect(button(loser.page, loser.page === owner ? '13:00' : '15:00')).toBeVisible();
        await expect(button(loser.page, v.yes)).toHaveCount(0);
      }
    } finally {
      await Promise.all(pages.map((page) => page.close()));
      app.server.close();
      await api.dispose();
    }
  });
}
