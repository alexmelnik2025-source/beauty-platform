import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'en'] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 750 } });
    test('lost hold and confirmation responses still produce one visit', async ({ page }) => {
      if (locale === 'en') await page.clock.install();
      const { slot, service, staff, path } = await mockBookingSteps(page, '11:00', {
        note: false,
        mood: false,
        drinks: [],
      });
      const t = DICTIONARIES[locale];
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const person = { id: 'dl', locale, email: 'anna@example.com' };
      await page.route('**/client/me', (r) => r.fulfill({ json: person }));
      await page.route('**/client/me/contact', (r) =>
        r.fulfill({ json: { ...person, name: 'Anna', phone: '+48600100200' } }),
      );
      const holds: string[] = [];
      const confirmations: string[] = [];
      const visits = new Map<string, unknown>();
      await page.route('**/locations/studio-nz/holds', (r) => {
        holds.push(r.request().headers()['idempotency-key']!);
        if (holds.length > 1) return r.fallback();
        return locale === 'pl' ? r.abort() : page.clock.fastForward(30_001);
      });
      await page.route('**/client/holds/nz/confirm', (r) => {
        const key = r.request().headers()['idempotency-key']!;
        confirmations.push(key);
        if (!visits.has(key))
          visits.set(key, { appointment: { ...slot, service, staff }, manageToken: 'dl' });
        if (confirmations.length > 1) return r.fulfill({ json: visits.get(key) });
        return locale === 'pl' ? r.abort() : page.clock.fastForward(30_001);
      });
      async function retry() {
        await expect(page.getByRole('alert').filter({ hasText: t.error.network })).toBeVisible();
        await button(t.retry).click();
      }
      await page.goto(app.url + path.replace('/pl/', '/' + locale + '/'));
      await button(/^Ola,/).click();
      await button(slot.time).click();
      await retry();
      await page
        .getByTestId('booking-step-footer')
        .getByRole('button', { name: t.book.next })
        .click();
      await button(t.book.reserve).click();
      await retry();
      await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
      expect(holds[0]).toBeTruthy();
      expect(holds).toEqual([holds[0], holds[0]]);
      expect(confirmations).toEqual(['confirm-signed-in-nz', 'confirm-signed-in-nz']);
      expect(visits.size).toBe(1);
    });
  });
}
