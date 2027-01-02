import { stepCalendarDay } from './calendar-day-navigation';
import { seedBusinessLocale } from './business-locale';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { serveApp } from './mobile-app';
import { backInShop, openShopSettings } from './shop-screens';
import { openWeek } from './calendar-panel';

let api: APIRequestContext;
let salon: Awaited<ReturnType<typeof createRoleSalon>>;
let app: Awaited<ReturnType<typeof serveApp>>;

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({
    baseURL: process.env.API_URL ?? 'http://localhost:4000',
    extraHTTPHeaders: freshAddress(),
  });
  salon = await createRoleSalon(api);
  app = await serveApp('mobile-business');
});
test.afterAll(async () => {
  app?.server.close();
  await api?.dispose();
});

for (const locale of ['pl', 'en'] as const) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale });
    const t = DICTIONARIES[locale];
    for (const role of ['owner', 'manager', 'staff'] as const) {
      test(role + ' navigates the salon with its assigned rights', async ({ page }) => {
        const management = role !== 'staff';
        const tokens = await salon.login(role);
        await seedBusinessLocale(page);
        await page.addInitScript(
          (token) => localStorage.setItem('beauty.business.refreshToken', token),
          tokens.refreshToken,
        );
        // Keep the calendar on the fixture day even if the run crosses midnight in Warsaw.
        await page.clock.setFixedTime(new Date(salon.today + 'T12:00:00Z'));
        const [history] = await Promise.all([
          api.get(salon.base + '/audit-log', {
            headers: { Authorization: 'Bearer ' + tokens.accessToken },
          }),
          page.goto(app.url),
        ]);
        expect(history.status()).toBe(role === 'owner' ? 200 : 403);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const tab = (name: string) => page.getByRole('tab', { name, exact: true });
        async function screen(title: string) {
          await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
        }
        await stepCalendarDay(page, 1);
        const ownVisit = page.getByRole('button', { name: /EJ Own Client · EJ Cut( · .+)?$/ });
        const otherVisit = page.getByRole('button', { name: /EJ Other Client · EJ Cut( · .+)?$/ });
        await expect(ownVisit).toBeVisible();
        // A specialist sees colleagues' visits as well (owner 27.12.2026).
        await expect(otherVisit).toBeVisible();
        await ownVisit.click();
        await expect(page.getByText(t.visit.status.confirmed, { exact: true })).toBeVisible();
        await button(t.visit.back).click();
        await button(t.day.actions).click();
        const addBlock = button(t.blocks.add);
        if (management) {
          await addBlock.click();
          await screen(t.blocks.add);
          await expect(page.getByRole('group', { name: t.blocks.who })).toBeVisible();
          await button(t.schedule.back).click();
        } else {
          await expect(addBlock).toHaveCount(0);
          await button(t.day.actions).click();
        }
        await openWeek(page);
        await button(t.week.open).click();
        await openWeek(page);
        await screen(t.week.open);
        await button(t.week.back).click();
        await button(t.day.actions).click();
        await button(t.newVisit.title).click();
        await screen(t.newVisit.title);
        await button(t.newVisit.back).click();
        for (const section of [t.clients, t.shop]) {
          if (management) {
            await tab(section.open).click();
            await screen(section.title);
            if (section === t.clients) {
              const card = button(t.clients.card + ': EJ Own Client');
              await card.click();
              await screen('EJ Own Client');
              await button(t.clients.edit).click();
              const note = 'EJ ' + role + ' ' + locale;
              await page.getByRole('textbox', { name: t.clients.note, exact: true }).fill(note);
              await button(t.clients.save).click();
              await expect(page.getByText(note, { exact: true })).toBeVisible();
              await button(t.clients.back).click();
              await card.click();
              await expect(page.getByText(note, { exact: true })).toBeVisible();
              await button(t.clients.back).click();
            }
            if (section === t.shop) {
              await openShopSettings(page);
              await expect(
                page.getByRole('heading', { name: t.businessMenu.shopSettings, exact: true }),
              ).toBeVisible();
              await backInShop(page);
            }
            await expect(button(section.back)).toHaveCount(0);
            await tab(t.navigation.calendar).click();
          } else {
            await expect(tab(section.open)).toHaveCount(0);
          }
        }
        await tab(t.navigation.more).click();
        const menu = [
          [t.notifications, true],
          [t.services, management],
          [t.happyHours, management],
          [{ ...t.team, open: t.businessMenu.teamAndHours }, management],
          [t.schedule, !management],
          [t.reports, management],
          [t.loyalty, management],
          [t.guard, management],
          [t.reviews, true],
          [t.vouchers, true],
          [t.history, role === 'owner'],
          [t.bookingLink, management],
          [t.messages, management],
          [
            { open: t.navigation.settings, title: t.navigation.settings, back: t.salon.back },
            management,
          ],
          [t.profile, !management],
        ] as const;
        for (const [section, allowed] of menu) {
          await test.step(section.open, async () => {
            if (!allowed) {
              await expect(button(section.open)).toHaveCount(0);
              return;
            }
            await button(section.open).click();
            await screen(section.title);
            if (section.open === t.businessMenu.teamAndHours) {
              await button(t.schedule.teamOpen).click();
              await screen(t.schedule.teamTitle);
              await button(t.schedule.back).click();
              await button(t.navigation.more).click();
              await button(t.rights.open).click();
              await screen(t.rights.title);
              await button(t.rights.back).click();
            }
            if (section === t.vouchers) {
              await expect(button(t.vouchers.check)).toBeEnabled();
              if (management) {
                await button(t.vouchers.newTitle).click();
                await expect(button(t.vouchers.sell)).toBeEnabled();
              } else await expect(button(t.vouchers.sell)).toHaveCount(0);
            }
            await button(section.back).click();
            await expect(tab(t.navigation.more)).toHaveAttribute('aria-selected', 'true');
          });
        }
      });
    }
  });
}
