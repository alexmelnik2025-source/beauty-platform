import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { openCourier, openShopSettings } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe(`Polish salon navigation at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('opens hours from the team and settings from the shop', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.goto(app.url);
      const tab = (name: string) => page.getByRole('tab', { name, exact: true });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const heading = (name: string) => page.getByRole('heading', { name, exact: true });
      await tab(pl.navigation.more).click();
      const team = button('Zespół i grafik');
      const label = team.getByText('Zespół i grafik', { exact: true });
      const size = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const original = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await size()).toBeCloseTo(original * 1.3, 1);
      await expectAuditTextFits(label);
      for (const old of [pl.team.open, pl.schedule.teamOpen, pl.businessMenu.shopSettings]) {
        await expect(button(old)).toHaveCount(0);
      }
      await team.click();
      await expect(heading(pl.team.title)).toBeVisible();
      await button(pl.schedule.teamOpen).click();
      await expect(heading(pl.schedule.teamTitle)).toBeVisible();
      await button(pl.schedule.back).click();
      await expect(heading(pl.team.title)).toBeVisible();
      await button(pl.team.back).click();
      await tab('Sklep').click();
      await openShopSettings(page);
      await expect(heading(pl.businessMenu.shopSettings)).toBeVisible();
      await openCourier(page);
      await expect(
        page.getByRole('switch', { name: pl.shipping.enable, exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('textbox', { name: pl.businessMenu.reservationDays }),
      ).toHaveCount(0);
    });
  });
}
