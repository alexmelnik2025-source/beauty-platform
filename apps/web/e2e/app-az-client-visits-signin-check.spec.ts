import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { auditLocales, enlargeText } from './app-audit-client-fixture';
import { openVisitsSignIn } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function fits(item: Locator, control = true) {
  await expect(item).toBeVisible();
  if (control) await expect(item).toHaveAccessibleName(/\S/);
  expect(
    await item.evaluate((el, target) => {
      const box = el.getBoundingClientRect();
      return (
        (!target || (box.width >= 44 && box.height >= 44)) &&
        box.left >= -1 &&
        box.right <= innerWidth + 1 &&
        [el, ...el.querySelectorAll('*')].every(
          (node) =>
            node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1,
        )
      );
    }, control),
    item.toString(),
  ).toBe(true);
}

for (const locale of auditLocales)
  for (const width of [320, 390]) {
    test.describe(`AZ ${locale} ${width}px`, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      test('130% sign-in errors, keyboard, retry and empty visit lists', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const email = 'az@example.test';
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const tab = (name: string) => page.getByRole('tab', { name, exact: true });
        const alert = page.getByRole('alert');
        await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
        let sent = false;
        await page.route('**/v1/client/auth/code', (r) => {
          if (!sent) {
            sent = true;
            return r.abort();
          }
          return r.fulfill({
            json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() },
          });
        });
        await page.route('**/v1/client/auth/verify', (r) =>
          r.request().postDataJSON().code === '123456'
            ? r.fulfill({
                status: 400,
                json: { error: { code: 'INVALID_CODE', message: 'INVALID_CODE' } },
              })
            : r.fulfill({
                json: {
                  person: { id: 'az', email, locale },
                  token: 'az-test',
                  expiresAt: new Date(Date.now() + 86400000).toISOString(),
                },
              }),
        );
        await page.route('**/v1/client/me/summary', (r) =>
          r.fulfill({ json: { completed: 0, salons: 0, spent: [], firstVisitAt: null } }),
        );
        await page.goto(app.url);
        await openVisitsSignIn(page);
        const address = page.getByRole('textbox', { name: t.signIn.email });
        await enlargeText(address, width);
        await address.fill(email);
        await page.setViewportSize({ width, height: 400 });
        await fits(address);
        await fits(button(t.signIn.sendCode));
        await button(t.signIn.sendCode).click();
        await expect(address).toHaveAccessibleDescription(t.error.network);
        await expect(address).toHaveValue(email);
        await expect(address).toBeFocused();
        await expect(address).toBeInViewport({ ratio: 1 });
        await fits(alert, false);
        await fits(button(t.retry));
        await button(t.retry).click();
        const code = page.getByRole('textbox', { name: t.signIn.code });
        await code.fill('123456');
        const confirm = button(t.signIn.confirm);
        await fits(confirm);
        await confirm.click();
        await expect(code).toHaveAccessibleDescription('! ' + t.signIn.badCode);
        await expect(code).toHaveAttribute('aria-invalid', 'true');
        await expect(code).toBeFocused();
        await expect(code).toBeInViewport({ ratio: 1 });
        await expect(alert).toBeInViewport({ ratio: 1 });
        await fits(code);
        await fits(alert, false);
        await expect(confirm).toBeDisabled();
        await code.fill('123457');
        await expect(alert).toHaveCount(0);
        await page.setViewportSize({ width, height: 844 });
        await confirm.click();
        await fits(tab(t.visits.upcoming));
        const past = tab(visitCopy[locale].pastTab);
        await fits(past);
        const empty = page.getByText(t.visits.emptyUpcoming, { exact: true });
        await fits(empty, false);
        await page.route('**/v1/client/appointments?scope=upcoming', (r) => r.abort(), {
          times: 1,
        });
        const refresh = button(t.visits.refresh);
        await fits(refresh);
        await refresh.click();
        await expect(alert).toHaveText(t.error.network);
        await expect(empty).toHaveCount(0);
        await refresh.click();
        await expect(empty).toBeVisible();
        await past.click();
        await expect(past).toHaveAttribute('aria-selected', 'true');
        await fits(page.getByText(t.visits.emptyPast, { exact: true }), false);
        await fits(refresh);
        const salon = {
          slug: 'az',
          name: 'Studio Aleksandry Konstantynowicz',
          addressLine: 'Prosta 1',
          city: 'Warszawa',
          timezone: 'Europe/Warsaw',
        };
        const visit = {
          id: 'az',
          salon,
          status: 'cancelled',
          date: '2025-01-03',
          time: '10:00',
          start: '2025-01-03T09:00:00Z',
          end: '2025-01-03T09:30:00Z',
          currency: 'PLN',
          service: { name: 'Classic', durationMinutes: 30, priceGrosze: 8000 },
          staff: { displayName: 'Ola' },
          coupons: [],
        };
        await page.route('**/v1/client/appointments?scope=past', (r) =>
          r.fulfill({ json: { items: [visit] } }),
        );
        await refresh.click();
        const card = button('10:00 Classic, ' + salon.name);
        await expect(card).toHaveAccessibleDescription(t.visits.status.cancelled);
        await fits(card);
        await expect(page.locator('body')).not.toContainText(
          /INVALID_CODE|undefined|\{email\}|visits\.empty/,
        );
      });
    });
  }
