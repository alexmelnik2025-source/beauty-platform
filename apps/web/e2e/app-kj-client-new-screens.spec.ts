import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { DICTIONARIES, LOCALES, fill } from '../../mobile-client/src/i18n';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { bonusesTab, openVisitWishes } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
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
  status: 'confirmed',
  canChangeWishes: true,
  salon: {
    name: 'Studio KJ',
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

async function enlargeText(page: Page) {
  await page.evaluate(() => {
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const prop of ['font-size', 'line-height']) {
          const value = rule.style.getPropertyValue(prop);
          if (value.endsWith('px')) rule.style.setProperty(prop, parseFloat(value) * 1.3 + 'px');
        }
      }
  });
}

async function touchTarget(control: Locator, width: number) {
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
}

for (const locale of LOCALES) {
  const t = DICTIONARIES[locale];
  for (const width of locale === 'pl' ? [320, 1280] : [320]) {
    test.describe(`${locale} at ${width}px`, () => {
      test.use({ viewport: { width, height: 844 }, locale });
      test('keeps drink and private review on retry, opens empty bonuses', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'kj'));
        const base = '**/v1/client/appointments/visit';
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        for (const [url, json] of Object.entries({
          '**/v1/client/me': { email: 'kj@example.test', locale },
          '**/v1/client/appointments?scope=upcoming': { items: [] },
          '**/v1/client/appointments?scope=past': { items: [visit] },
          '**/v1/client/waitlist': { items: [] },
          '**/v1/client/me/summary': { completed: 1, salons: 1, spent: [] },
          [base + '/products']: {
            currency: 'PLN',
            canChange: false,
            reservations: [],
            available: [],
            totalGrosze: 0,
          },
          [base]: visit,
          [base + '/photos']: { items: [] },
          [base + '/products/used']: { products: [] },
        }))
          await page.route(url, (r) => r.fulfill({ json }));
        const wishes: { drinkId: string }[] = [];
        const reviews: { rating: number; text: string; private: boolean }[] = [];
        await page.route(base + '/wishes', (r) => {
          wishes.push(r.request().postDataJSON());
          return wishes.length === 1
            ? r.abort('connectionreset')
            : r.fulfill({ json: { ...visit, wishes: wishes[1] } });
        });
        await page.route(base + '/review', (r) => {
          if (r.request().method() === 'GET')
            return r.fulfill({ json: { canReview: true, review: null } });
          reviews.push(r.request().postDataJSON());
          return reviews.length === 1
            ? r.abort('connectionreset')
            : r.fulfill({ json: { canReview: true, review: reviews[1] } });
        });
        let reads = 0;
        await page.route('**/v1/client/loyalty', (r) =>
          ++reads === 1 ? r.abort('connectionreset') : r.fulfill({ json: { items: [] } }),
        );
        await page.goto(app.url);
        await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
        const bonuses = page.getByRole('tab', { name: t.bonuses.tab });
        await bonuses.click();
        await expect(page.getByRole('alert')).toHaveText(t.error.network);
        await enlargeText(page);
        const refresh = page.getByRole('button', { name: t.visits.refresh, exact: true });
        await touchTarget(refresh, width);
        await refresh.click();
        await expect(bonusesTab(page, locale)).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByText(t.bonuses.empty, { exact: true })).toBeVisible();
        await page.getByRole('tab', { name: t.appTitle, exact: true }).click();
        await page.getByRole('tab', { name: visitCopy[locale].pastTab }).click();
        await page.getByRole('button', { name: /Strzyżenie, Studio KJ$/ }).click();
        await openVisitWishes(page);
        const drink = page
          .getByRole('group', { name: t.wishStep.drinkQ })
          .getByRole('button', { name: '☕ Cola' });
        await touchTarget(drink, width);
        await drink.click();
        await page.getByRole('button', { name: visitCardWords[locale].save, exact: true }).click();
        const retry = page.getByRole('button', { name: t.retry, exact: true });
        await expect(retry).toBeVisible();
        await expect(drink).toHaveAttribute('aria-pressed', 'true');
        await retry.click();
        await expect(page.getByText(t.wishStep.saved, { exact: true })).toBeVisible();
        expect(wishes.map((w) => w.drinkId)).toEqual([drinks[1]!.id, drinks[1]!.id]);
        const review = page.getByRole('region', { name: t.review.title });
        const audience = review.getByRole('button', { name: t.review.shareSalon });
        const rating = review.getByRole('radio', { name: fill(t.review.outOf, { n: '4' }) });
        await touchTarget(rating, width);
        await rating.click();
        const field = review.getByRole('textbox', { name: t.review.text });
        await field.fill('Kontakt');
        await touchTarget(audience, width);
        await audience.click();
        await review.getByRole('button', { name: t.review.send }).click();
        await expect(review.getByRole('alert')).toContainText(t.error.network);
        await expect(rating).toBeChecked();
        await expect(field).toHaveValue('Kontakt');
        await expect(audience).toHaveAttribute('aria-pressed', 'true');
        await retry.click();
        await expect(review.getByText('🔒 ' + t.review.privateMark)).toBeVisible();
        const payload = { rating: 4, text: 'Kontakt', private: true };
        expect(reviews).toEqual([payload, payload]);
        const noDrinks = {
          ...visit,
          wishQuestions: { mood: false, note: true, drinkMenu: [], drinks: [] },
        };
        await page.route(base, (r) => r.fulfill({ json: noDrinks }));
        await page.route('**/v1/client/appointments?scope=past', (r) =>
          r.fulfill({ json: { items: [noDrinks] } }),
        );
        await page.getByRole('button', { name: t.visit.back, exact: true }).click();
        await page.getByRole('button', { name: /Strzyżenie, Studio KJ$/ }).click();
        await openVisitWishes(page);
        await expect(page.getByRole('textbox', { name: t.wishStep.noteQ })).toBeVisible();
        await expect(page.getByRole('group', { name: t.wishStep.drinkQ })).toHaveCount(0);
      });
      test('opens the salon gallery and retries a work photo after reopening', async ({ page }) => {
        const work = {
          id: 'work',
          url: '/v1/public/photos/work',
          caption: 'Fale',
          serviceName: 'Cięcie',
        };
        const salon = {
          ...visit.salon,
          categories: [],
          services: [
            { ...visit.service, categoryId: null, priceFromGrosze: 7000, priceToGrosze: 7000 },
          ],
          staff: [
            {
              ...visit.staff,
              rating: null,
              reviewCount: 0,
              specialties: [],
              languages: [],
              prices: [],
              serviceIds: ['service'],
              portfolio: [work],
            },
          ],
          photos: ['cover', 'room'].map((id) => ({ id, url: '/v1/public/photos/' + id })),
          openingHours: [],
          languages: [],
          todayHours: { date: '2026-12-04', intervals: [] },
        };
        let available = false;
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        await page.route('**/v1/public/locations/studio', (r) => r.fulfill({ json: salon }));
        await page.route('**/v1/public/photos/*', (r) =>
          r.request().url().endsWith('/work') && !available
            ? r.abort('connectionreset')
            : r.fulfill({
                contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>',
              }),
        );
        await page.goto(app.url + '/' + locale + '/b/studio');
        const about = page.getByRole('tab', { name: t.salon.about, exact: true });
        await expect(about).toBeVisible();
        await enlargeText(page);
        await about.click();
        const room = page.getByRole('img', { name: 'Studio KJ, 2/2' });
        await room.scrollIntoViewIfNeeded();
        await expect(room.locator('img')).toHaveAttribute('src', /\/room$/);
        const photo = page.getByRole('button', { name: 'Ola, Fale, Cięcie, 1/1' });
        await touchTarget(photo, width);
        await photo.click();
        await expect(page.getByText(t.salon.photoUnavailable)).toBeVisible();
        const close = page.getByRole('button', { name: t.salon.closePhoto });
        await touchTarget(close, width);
        await close.click();
        available = true;
        await photo.click();
        await expect(page.getByRole('img', { name: 'Fale', exact: true })).toHaveJSProperty(
          'naturalWidth',
          32,
        );
        await close.click();
        await page.route('**/v1/public/locations/studio', (r) =>
          r.fulfill({
            json: { ...salon, photos: [], staff: [{ ...salon.staff[0], portfolio: [] }] },
          }),
        );
        await page.reload();
        await about.click();
        await expect(page.getByText('Ola', { exact: true })).toBeVisible();
        await expect(page.getByRole('img')).toHaveCount(0);
        await expect(page.getByText(t.salon.portfolio, { exact: true })).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: visit.service.name, exact: true }),
        ).toBeEnabled();
      });
    });
  }
}
