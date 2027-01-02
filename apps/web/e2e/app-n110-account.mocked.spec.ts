import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { deleteAccountWords } from '../../mobile-client/src/screens/deleteAccountWords';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { oneSalon } from './delete-account-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const sessionKey = 'beauty.client.session';
const session = (page: Page) => page.evaluate((key) => localStorage.getItem(key), sessionKey);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function mockAccount(page: Page, person: { id: string; email: string; locale: string }) {
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/me', (route) => route.fulfill({ json: person }));
  await page.route('**/v1/client/me/summary', (route) =>
    route.fulfill({ json: { completed: 0, salons: 0, firstVisitAt: null, spent: [] } }),
  );
  for (const path of ['appointments?scope=*', 'waitlist', 'favorites', 'loyalty']) {
    await page.route('**/v1/client/' + path, (route) => route.fulfill({ json: { items: [] } }));
  }
}

for (const locale of ['pl', 'de'] as const) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N110 ${locale} ${width} ${colorScheme}`, () => {
        const phone = { locale, viewport: { width, height: 740 }, colorScheme, isMobile: true };
        test.use(phone);
        test('sign out, sign in on another device, download data and delete account', async ({
          page,
          browser,
        }) => {
          const t = DICTIONARIES[locale];
          const email = 'n110@example.test';
          const person = { id: 'n110', email, locale };
          await test.step('Sign out on the original device', async () => {
            await page.context().setStorageState({
              cookies: [],
              origins: [
                { origin: app.url, localStorage: [{ name: sessionKey, value: 'first-device' }] },
              ],
            });
            await mockAccount(page, person);
            await page.route('**/v1/client/auth/logout', (route) => route.fulfill({ status: 204 }));
            await page.goto(app.url);
            await openClientTab(page, 'profile');
            const logout = page.waitForRequest('**/v1/client/auth/logout');
            await button(page, t.visits.signOut).click();
            expect((await logout).method()).toBe('POST');
            expect((await logout).headers().authorization).toBe('Bearer first-device');
            await expect(
              page.getByRole('textbox', { name: t.signIn.email, exact: true }),
            ).toBeVisible();
            expect(await session(page)).toBeNull();
          });

          const second = await browser.newPage(phone);
          try {
            await mockAccount(second, person);
            await test.step('Sign in with a new code in isolated storage', async () => {
              await second.route('**/v1/client/auth/code', (route) =>
                route.fulfill({
                  json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() },
                }),
              );
              await second.route('**/v1/client/auth/verify', (route) =>
                route.fulfill({
                  json: {
                    person,
                    token: 'second-device',
                    expiresAt: new Date(Date.now() + 3600000).toISOString(),
                  },
                }),
              );
              await second.goto(app.url);
              await openVisitsSignIn(second);
              expect(await session(second)).toBeNull();
              await second.getByRole('textbox', { name: t.signIn.email, exact: true }).fill(email);
              const send = second.waitForRequest('**/v1/client/auth/code');
              await button(second, t.signIn.sendCode).click();
              expect((await send).postDataJSON()).toEqual({ email, locale });
              const code = '110110';
              await second.getByRole('textbox', { name: t.signIn.code, exact: true }).fill(code);
              const verify = second.waitForRequest('**/v1/client/auth/verify');
              await button(second, t.signIn.confirm).click();
              expect((await verify).postDataJSON()).toEqual({
                email,
                code,
                locale,
                clientType: 'mobile',
              });
              await expect(second.getByText(t.visits.emptyUpcoming, { exact: true })).toBeVisible();
              expect(await session(second)).toBe('second-device');
              expect(await session(page)).toBeNull();
            });

            await test.step('Download and read the account file', async () => {
              const data = {
                exportedAt: '2027-01-02T10:00:00Z',
                person: { email, locale, createdAt: '2026-12-01T10:00:00Z' },
                salons: [],
              };
              await second.route('**/v1/client/export', (route) => route.fulfill({ json: data }));
              await openClientTab(second, 'profile');
              const settings = button(second, t.discovery.settings);
              if ((await settings.getAttribute('aria-expanded')) !== 'true') await settings.click();
              const [request, download] = await Promise.all([
                second.waitForRequest('**/v1/client/export'),
                second.waitForEvent('download'),
                button(second, t.visits.downloadData).click(),
              ]);
              expect(request.method()).toBe('GET');
              expect(request.headers().authorization).toBe('Bearer second-device');
              expect(download.suggestedFilename()).toBe('my-data-2027-01-02.json');
              expect(JSON.parse(await readFile(await download.path(), 'utf8'))).toEqual(data);
            });

            await test.step('Delete the client account', async () => {
              const w = deleteAccountWords[locale];
              const bodies: unknown[] = [];
              await second.route('**/v1/client/account/deletion', (route) =>
                route.fulfill({ json: oneSalon }),
              );
              await second.route('**/v1/client/account/delete', (route) => {
                bodies.push(route.request().postDataJSON());
                return route.fulfill({ json: { visits: oneSalon.visits } });
              });
              await button(second, w.link).click();
              await button(second, w.forever).click();
              await expect(second.getByText(w.done, { exact: true })).toBeVisible();
              expect(bodies).toEqual([{ revision: 'r1' }]);
              await button(second, w.ready).click();
              await openVisitsSignIn(second);
              await expect(
                second.getByRole('textbox', { name: t.signIn.email, exact: true }),
              ).toBeVisible();
              expect(await session(second)).toBeNull();
            });
          } finally {
            await second.close();
          }
        });
      });
    }
  }
}
