import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
for (const width of [320, 1280]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('private reviews have no public reply action', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route('**' + auditBase + '/reviews', (route) =>
        route.fulfill({
          json: {
            enabled: true,
            count: 2,
            average: 5,
            unanswered: 2,
            items: [true, false].map((flag) => ({
              id: String(flag),
              rating: 5,
              text: flag ? 'Tylko salon' : 'Publiczna',
              private: flag,
              customerName: flag ? 'Anna' : 'Jan',
              staffName: 'Ola',
              serviceName: 'Cięcie',
              reply: null,
            })),
            nextBefore: null,
          },
        }),
      );
      await page.goto(app.url);
      await openBusinessMenu(page, pl.reviews.open);
      const privateRow = page.getByRole('group', { name: /Anna/ });
      await expect(privateRow.getByText(pl.reviews.privateMessage)).toBeVisible();
      await expect(privateRow.getByRole('button')).toHaveCount(0);
      await expect(
        page.getByRole('group', { name: /Jan/ }).getByRole('button', { name: pl.reviews.reply }),
      ).toBeVisible();
    });
    test('day receipts match the till and a failed menu save preserves the new name', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      await page.route('**' + auditBase + '/reports?*', (route) => {
        const date = new URL(route.request().url()).searchParams.get('from');
        return route.fulfill({
          json: {
            scope: 'location',
            from: date,
            to: date,
            location: { currency: 'PLN' },
            totals: { completed: 1, paid: 1, revenueGrosze: 12345 },
            tips: { totalGrosze: 5 },
            payments: [],
          },
        });
      });
      await page.route('**' + auditBase + '/reports/day-summary?*', (route) =>
        route.fulfill({
          json: {
            scope: 'location',
            staff: [
              {
                id: 'one',
                name: 'Anna',
                services: [{ id: 'cut', name: 'Strzyżenie', quantity: 1, amountGrosze: 12000 }],
                productsQuantity: 1,
                productsGrosze: 345,
                tipsGrosze: 5,
                totalGrosze: 12345,
              },
            ],
            totalGrosze: 12345,
            payments: [{ method: 'card', amountGrosze: 12345 }],
          },
        }),
      );
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await page.getByTestId('calendar-summary-action').click();
      const money = page.getByTestId('day-money');
      await expect(page.getByTestId('day-top')).toContainText('123,45');
      await expect(money).toContainText(/Karta\s*123,45/);
      await expect(money).toContainText(/Usługi\s*120\s*zł/);
      await expect(money).toContainText(/Produkty\s*3,45/);
      await page.getByTestId('day-summary-back').click();
      await openBusinessMenu(page, pl.navigation.settings);
      await button(pl.salon.questions).click();
      await page.getByRole('switch', { name: pl.settings.questions.drinks, exact: true }).click();
      await button(pl.salon.addDrink).click();
      const field = page.getByRole('textbox', { name: pl.salon.drinkName, exact: true });
      await field.fill('Matcha');
      const chooser = page.waitForEvent('filechooser');
      await button(pl.settings.questions.addPhoto).click();
      const image = await page.evaluate(
        () => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]!,
      );
      await (
        await chooser
      ).setFiles({
        name: 'matcha.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from(image, 'base64'),
      });
      await expect(button(pl.salon.changeDrinkPhoto)).toBeVisible();
      await button(pl.settings.done).click();
      const tile = button(pl.settings.questions.drink + ': Matcha');
      let uploads = 0;
      await page.route('**' + auditBase + '/photos/drinks/matcha', (route) => {
        expect(route.request().method()).toBe('PUT');
        if (++uploads === 1) return route.abort();
        return route.fulfill({ json: { url: '/v1/public/photos/matcha' } });
      });
      let writes = 0;
      await page.route('**' + auditBase, async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        expect(route.request().postDataJSON().drinkMenu).toEqual([{ name: 'Matcha' }]);
        if (++writes === 1) return route.abort();
        const saved = await page.evaluate(async (path) => (await fetch(path)).json(), auditBase);
        await route.fulfill({
          json: {
            ...saved,
            version: 2,
            askDrink: true,
            drinkMenu: [{ id: 'matcha', name: 'Matcha', photoUrl: null }],
          },
        });
      });
      await button(pl.salon.save).click();
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(tile).toBeVisible();
      await button(pl.salon.save).click();
      await expect.poll(() => uploads).toBe(1);
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(tile).toBeVisible();
      await button(pl.salon.save).click();
      await expect(page.getByText(pl.salon.saved, { exact: true })).toBeVisible();
      expect(writes).toBe(2);
      expect(uploads).toBe(2);
      const bounds = await button(pl.salon.addDrink).boundingBox();
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      expect(bounds!.width).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    });
  });
}
