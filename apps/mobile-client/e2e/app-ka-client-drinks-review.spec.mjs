/* global URL, localStorage, document, CSSStyleRule */
// The workspace's browser runner and Expo preview server belong to the web package.
import { createRequire } from 'node:module';
import { serveApp } from '../../web/e2e/mobile-app.ts';
import { pl } from '../src/locales/pl.ts';

const { expect, test } = createRequire(new URL('../../web/package.json', import.meta.url))(
  '@playwright/test',
);
let app;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const drinks = [
  {
    id: '431de418-5bec-46b8-ad02-3a1892cc8030',
    name: 'Sok jabłkowy',
    photoUrl: '/v1/public/photos/juice',
  },
  { id: '24ede983-8b5c-492c-ac8f-bcf51b05ad3d', name: 'Cola', photoUrl: null },
];
const visit = {
  id: 'visit',
  status: 'completed',
  canChangeWishes: true,
  salon: {
    name: 'Studio KA',
    slug: 'studio',
    city: 'Warszawa',
    addressLine: 'Prosta 1',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
  },
  service: { id: 'service', name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 7000 },
  staff: { id: 'ola', displayName: 'Ola' },
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  date: '2026-12-01',
  time: '10:00',
  start: '2026-12-01T09:00:00Z',
  end: '2026-12-01T09:30:00Z',
  coupons: [],
  discountGrosze: 0,
  bookAgain: null,
  wishQuestions: { mood: false, note: false, drinkMenu: drinks, drinks: [] },
  wishes: { mood: null, drink: null, note: null },
};

for (const width of [320, 1280]) {
  test.describe('PL ' + width, () => {
    test.use({ viewport: { width, height: 844 }, locale: 'pl-PL' });
    test('saves a menu drink and retries a private review with the same draft', async ({
      page,
    }) => {
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ka'));
      const base = '**/v1/client/appointments/visit';
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      for (const [path, json] of Object.entries({
        '**/v1/client/me': { email: 'ka@example.com', locale: 'pl' },
        '**/v1/client/appointments?scope=upcoming': { items: [] },
        '**/v1/client/appointments?scope=past': { items: [visit] },
        '**/v1/client/waitlist': { items: [] },
        '**/v1/client/me/summary': { completed: 1, salons: 1, spent: [] },
        [base]: visit,
        [base + '/photos']: { items: [] },
        [base + '/products/used']: { products: [] },
      }))
        await page.route(path, (r) => r.fulfill({ json }));
      await page.route('**/v1/public/photos/juice', (r) =>
        r.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>',
        }),
      );
      let savedDrink = null;
      await page.route(base + '/wishes', (r) => {
        const wishes = r.request().postDataJSON();
        savedDrink = wishes.drinkId;
        return r.fulfill({ json: { ...visit, wishes } });
      });
      const writes = [];
      await page.route(base + '/review', (r) => {
        if (r.request().method() === 'GET')
          return r.fulfill({ json: { canReview: true, review: null } });
        const body = r.request().postDataJSON();
        writes.push(body);
        if (writes.length === 1) return r.abort('connectionreset');
        return r.fulfill({ json: { canReview: true, review: body } });
      });
      await page.goto(app.url);
      await page.getByRole('tab', { name: pl.appTitle, exact: true }).click();
      await page.getByRole('tab', { name: 'Minione' }).click();
      await page.getByRole('button', { name: /Strzyżenie, Studio KA$/ }).click();
      const juice = page.getByRole('button', { name: 'Sok jabłkowy' });
      const review = page.getByRole('region', { name: pl.review.title });
      const audience = review.getByRole('button', { name: pl.review.shareSalon });
      await expect(audience).toBeVisible();
      await page.evaluate(() => {
        for (const sheet of document.styleSheets)
          for (const rule of sheet.cssRules) {
            if (!(rule instanceof CSSStyleRule)) continue;
            for (const prop of ['font-size', 'line-height']) {
              const size = rule.style.getPropertyValue(prop);
              if (size.endsWith('px')) rule.style.setProperty(prop, parseFloat(size) * 1.3 + 'px');
            }
          }
      });
      await expect(juice.locator('img')).toHaveAttribute('src', /\/photos\/juice$/);
      await expect(page.getByRole('button', { name: '☕ Cola', exact: true })).toContainText('☕');
      await expect(page.getByRole('button', { name: /Nic do picia/ })).toBeVisible();
      await juice.click();
      await page.getByRole('button', { name: pl.wishStep.save }).click();
      await expect.poll(() => savedDrink).toBe(drinks[0].id);
      await expect(juice).toHaveAttribute('aria-pressed', 'true');
      await expect(review.getByRole('button', { name: pl.review.shareAll })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await review.getByRole('radio', { name: '4 z 5' }).click();
      const message = 'Proszę o kontakt.';
      const field = review.getByRole('textbox');
      await field.fill(message);
      await audience.click();
      await expect(review.getByText(pl.review.shareSalonHint)).toBeVisible();
      for (const control of [juice, audience]) {
        const box = await control.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      }
      await review.getByRole('button', { name: pl.review.send }).click();
      await expect(field).toHaveValue(message);
      await expect(audience).toHaveAttribute('aria-pressed', 'true');
      await review.getByRole('button', { name: pl.retry }).click();
      await expect(review.getByText('🔒 ' + pl.review.privateMark)).toBeVisible();
      const payload = { rating: 4, text: message, private: true };
      expect(writes).toEqual([payload, payload]);
      await review.getByRole('button', { name: pl.review.change }).click();
      await expect(audience).toHaveAttribute('aria-pressed', 'true');
      await review.getByRole('button', { name: pl.review.shareAll }).click();
      await review.getByRole('button', { name: pl.review.send }).click();
      await expect(review.getByRole('button', { name: pl.review.change })).toBeVisible();
      expect(writes.at(-1)).toEqual({ ...payload, private: false });
      await expect(review.getByText('🔒 ' + pl.review.privateMark)).toHaveCount(0);
    });
  });
}
