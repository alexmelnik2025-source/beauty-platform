import { profileWords } from '../../mobile-client/src/screens/profile/words';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, LOCALES, fill } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function fits(item: Locator, min = 0) {
  await expect(item).toBeVisible();
  const problems = await item.evaluate((el, size) => {
    const box = el.getBoundingClientRect();
    const clipped = [el, ...el.querySelectorAll('*')].filter(
      (node) =>
        node.clientWidth &&
        (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1),
    );
    return {
      small: box.width < size || box.height < size,
      outside:
        box.left < -1 ||
        box.right > innerWidth + 1 ||
        document.documentElement.scrollWidth > innerWidth,
      clipped: clipped.map((node) => node.textContent),
    };
  }, min);
  expect(problems, item.toString()).toEqual({ small: false, outside: false, clipped: [] });
}

for (const locale of LOCALES) {
  const t = DICTIONARIES[locale];
  for (const width of [320, 390]) {
    test.describe(`AQ · ${locale} · ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 740 }, isMobile: true });
      test('profile sign-in errors and empty lists at 130%', async ({ page }) => {
        const email = 'aleksandra.kowalska-wisniewska@example.test';
        const person = { email, locale, id: 'aq' };
        let attempts = 0;
        await page.route('**/v1/**', (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path.endsWith('/auth/code'))
            return route.fulfill({
              json: { codeExpiresAt: new Date(Date.now() + 60000).toISOString() },
            });
          if (path.endsWith('/auth/verify')) {
            attempts++;
            if (attempts <= 2)
              return route.fulfill({
                status: 400,
                json: {
                  error:
                    attempts === 1
                      ? { code: 'VALIDATION_ERROR', details: [{ path: 'code' }] }
                      : { code: 'INVALID_CODE' },
                },
              });
            return route.fulfill({ json: { person, token: 'aq' } });
          }
          if (path.endsWith('/client/me')) return route.fulfill({ json: person });
          return route.fulfill({ json: { items: [], total: 0 } });
        });
        await page.goto(app.url);
        await openClientTab(page, 'profile');
        const panel = page.getByRole('tabpanel');
        const button = (name: string) => panel.getByRole('button', { name, exact: true });
        const alert = panel.getByRole('alert');
        async function fieldError(field: Locator, message: string) {
          await expect(alert).toHaveText('! ' + message);
          await expect(field).toBeFocused();
          await expect(field).toHaveAttribute('aria-invalid', 'true');
          await expect(field).toHaveAccessibleDescription('! ' + message);
          await fits(alert);
        }
        await enlargeText(panel.getByText(t.discovery.emailCode), width);
        const input = panel.getByLabel(t.signIn.email, { exact: true });
        await fits(input, 44);
        await input.fill('bad@');
        await fits(button(t.signIn.sendCode), 44);
        await button(t.signIn.sendCode).click();
        await fieldError(input, t.signIn.badEmail);
        await input.fill(email);
        await expect(alert).toHaveCount(0);
        await button(t.signIn.sendCode).click();
        await fits(panel.getByText(fill(t.signIn.sent, { email })));
        const code = panel.getByLabel(t.signIn.code, { exact: true });
        const confirm = button(t.signIn.confirm);
        for (const control of [code, confirm, button(t.signIn.resend), button(t.signIn.otherEmail)])
          await fits(control, 44);
        for (const digits of ['123456', '123457']) {
          await code.fill(digits);
          await expect(alert).toHaveCount(0);
          await confirm.click();
          await fieldError(code, t.signIn.badCode);
          await expect(confirm).toBeDisabled();
        }
        await code.fill('123458');
        await confirm.click();
        await expect(code).toHaveCount(0);
        await openClientTab(page, 'profile');
        await fits(button(t.discovery.settings), 44);
        await button(t.discovery.settings).click();
        await fits(panel.getByRole('switch', { name: profileWords[locale].summary }), 44);
        await fits(button(t.visits.downloadData), 44);
        for (const section of [t.favorites, t.bonuses]) {
          const tab = panel.getByRole('tab', { name: section.tab, exact: true });
          await fits(tab, 44);
          await tab.click();
          const empty = panel.getByRole('status').filter({ hasText: section.empty });
          await fits(empty);
          await expect(empty).toHaveAttribute('aria-live', 'polite');
          await fits(button(t.catalog.title), 44);
        }
      });
      test('favorite actions and large bonus transactions at 130%', async ({ page }) => {
        const name = 'Studio Aleksandra Kowalska-Wiśniewska';
        const salon = {
          slug: 'aq',
          name,
          city: 'Warszawa',
          addressLine: 'Aleja Komisji Edukacji Narodowej 123',
          bookable: true,
          timezone: 'Europe/Warsaw',
          todayHours: [],
        };
        const serviceName = 'Koloryzacja wielotonowa i modelowanie';
        const points = 12345678.99;
        const card = {
          organization: { id: 'aq', name },
          enabled: true,
          currency: 'PLN',
          balance: points,
          lifetimeEarned: points,
          bonuses: [],
          coupons: [],
          bookingSlug: salon.slug,
          history: [
            { id: 'aq', type: 'earn', points, serviceName, createdAt: '2026-12-17T12:00:00Z' },
          ],
        };
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'aq'));
        await page.route('**/v1/**', (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path.endsWith('/client/me'))
            return route.fulfill({ json: { email: 'aq@example.test', locale } });
          if (path.endsWith('/client/favorites'))
            return route.fulfill({ json: { items: [salon] } });
          if (path.endsWith('/client/loyalty')) return route.fulfill({ json: { items: [card] } });
          return route.fulfill({ json: { items: [], total: 0 } });
        });
        await page.goto(app.url);
        await openClientTab(page, 'profile');
        const panel = page.getByRole('tabpanel');
        await enlargeText(panel.getByText('aq@example.test'), width);
        await panel.getByRole('tab', { name: t.favorites.tab, exact: true }).click();
        const favorite = panel.getByRole('article', { name });
        await favorite.getByRole('button', { name: t.catalog.more }).click();
        for (const action of [t.salon.book, t.favorites.open, t.favorites.remove])
          await fits(favorite.getByRole('button', { name: action + ': ' + name, exact: true }), 44);
        await fits(favorite);
        await panel.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
        const region = panel.getByRole('region', { name });
        await fits(region.getByRole('button', { name: t.bonuses.book + ': ' + name }), 44);
        await fits(region);
        const show = region.getByRole('button', { name: t.bonuses.showHistory });
        await fits(show, 44);
        await show.click();
        const history = panel.getByRole('region', { name: t.bonuses.history });
        const service = history.getByText(serviceName, { exact: false });
        await expect(service).toBeVisible();
        expect((await service.boundingBox())!.width).toBeGreaterThanOrEqual(100);
        await fits(history);
      });
    });
  }
}
