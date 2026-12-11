import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES } from '../../mobile-client/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'en'] as const) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 640 }, locale, isMobile: true });
    test('a removed salon short link gives a readable way back to the catalogue', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      await page.route('**/v1/public/locations/gone-gq', (route) =>
        route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
      );
      await page.route('**/v1/public/locations?*', (route) =>
        route.fulfill({
          json: {
            items: [],
            total: 0,
            page: 1,
            pageCount: 0,
            openNowCount: 0,
            languageCounts: {},
            specialtyCounts: {},
          },
        }),
      );
      await page.goto(app.url + '/s/gone-gq');
      const alert = page.getByRole('alert');
      await expect(alert).toHaveText(t.error.notFound);
      await enlargeText(alert);
      await expectFits(alert);
      await page.getByRole('button', { name: t.salon.back, exact: true }).click();
      await expect(page.getByRole('heading', { name: t.catalog.title, exact: true })).toBeVisible();
    });

    test('a refused data export can be retried once and the saved profile language survives restart', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      const next = locale === 'pl' ? 'en' : 'pl';
      const person = { id: 'gq-client', email: 'gq@example.com', locale };
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'gq-client'));
      await page.route('**/v1/client/me', (route) => {
        if (route.request().method() === 'PATCH') {
          expect(route.request().postDataJSON()).toEqual({ locale: next });
          person.locale = next;
        }
        return route.fulfill({ json: person });
      });
      await page.route('**/v1/client/appointments?scope=*', (route) =>
        route.fulfill({ json: { items: [] } }),
      );
      await page.route('**/v1/client/waitlist', (route) => route.fulfill({ json: { items: [] } }));
      const requests: Route[] = [];
      await page.route('**/v1/client/export', (route) => {
        requests.push(route);
      });
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
      await button(t.discovery.settings).click();
      await enlargeText(page.getByText(t.visits.downloadDataHint, { exact: true }));
      const download = button(t.visits.downloadData);
      await expectFits(download);
      await download.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(download).toBeDisabled();
      await expect.poll(() => requests.length).toBe(1);
      await requests[0]!.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } });
      await expectFits(page.getByRole('alert'));
      await expect(page.getByRole('alert')).toHaveText(t.error.generic);
      await button(t.retry).click();
      await expect.poll(() => requests.length).toBe(2);
      const saved = page.waitForEvent('download');
      await requests[1]!.fulfill({
        json: { exportedAt: '2026-12-01T10:00:00Z', person, salons: [] },
      });
      expect((await saved).suggestedFilename()).toBe('my-data-2026-12-01.json');
      await expect(page.getByRole('alert')).toHaveCount(0);

      await button(t.language).click();
      const choice = button(LANGUAGE_NAMES[next]);
      await expectFits(choice);
      expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const patched = page.waitForResponse(
        (response) =>
          response.url().endsWith('/v1/client/me') && response.request().method() === 'PATCH',
      );
      await choice.click();
      await patched;
      await page.reload();
      await expect(
        page.getByRole('heading', { name: DICTIONARIES[next].discovery.recommended, exact: true }),
      ).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', next);
      expect(requests).toHaveLength(2);
    });
  });
}
