import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { expectFits } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const w = pl.wishStep;
async function failFirstRead(page: Page, path: string) {
  let reads = 0;
  await page.route(path, (r) =>
    ++reads === 1
      ? r.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } })
      : r.fulfill({ json: { items: [{ id: 'style', url: '/v1/public/photos/style' }] } }),
  );
  await page.route('**/v1/public/photos/style', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
    }),
  );
  return async () => {
    const photos = page.getByRole('region', { name: w.photosQ });
    await expect(photos.getByRole('alert')).toContainText(pl.error.generic);
    await photos.getByRole('button', { name: pl.retry }).click();
    await expect(photos.getByRole('button', { name: /^Usuń:/ })).toBeEnabled();
    await expect(photos.getByRole('alert')).toHaveCount(0);
    expect(reads).toBe(2);
  };
}

test('retry a failed photo list without losing the booking note', async ({ page }) => {
  const { path, slot } = await mockBookingSteps(page, '11:00', undefined, true);
  const retry = await failFirstRead(page, '**/v1/public/holds/nz/photos');
  await page.goto(app.url + path);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: /^Ola,/ }).click();
  await button(slot.time).click();
  await page.getByLabel(pl.book.name, { exact: true }).fill('Anna Nowak');
  await page.getByLabel(pl.book.phone, { exact: true }).fill('600100200');
  await button(pl.book.next).click();
  await page.getByTestId('summary-wishes').click();
  const note = page.getByRole('textbox', { name: w.noteQ });
  await note.evaluate(() => {
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const property of ['font-size', 'line-height']) {
          const value = rule.style.getPropertyValue(property);
          if (value.endsWith('px')) rule.style.setProperty(property, parseFloat(value) * 2 + 'px');
        }
      }
  });
  await expectFits(button(w.bookingMood.quiet));
  await note.fill('Bez perfum');
  await button(w.photosQ).click();
  await retry();
  await expect(note).toHaveValue('Bez perfum');
  await expect(button(w.photosAdd)).toBeEnabled();
});

test('a failed photo list in My visits can be retried in place', async ({ page }) => {
  const { slot, service, staff } = await mockBookingSteps(page);
  const visit = {
    ...slot,
    service,
    staff,
    id: 'visit',
    status: 'confirmed',
    currency: 'PLN',
    timezone: 'Europe/Warsaw',
    salon: { slug: 'studio-nz', name: 'Studio NZ', city: 'Warszawa', addressLine: 'Prosta 1' },
    canChangeWishes: true,
    wishQuestions: { mood: true, drinks: [], note: true },
    wishes: { mood: null, drink: null, note: null },
    coupons: [],
    discountGrosze: 0,
  };
  const card = '**/v1/client/appointments/visit';
  await page.route('**/v1/client/appointments?scope=upcoming', (r) =>
    r.fulfill({ json: { items: [visit] } }),
  );
  await page.route('**/v1/client/me/summary', (r) =>
    r.fulfill({ json: { completed: 0, salons: 0, spent: [] } }),
  );
  await page.route(card, (r) => r.fulfill({ json: visit }));
  await page.route(card + '/products', (r) =>
    r.fulfill({
      json: { currency: 'PLN', reservations: [], available: [], canChange: false, totalGrosze: 0 },
    }),
  );
  const retry = await failFirstRead(page, card + '/photos');
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page
    .getByRole('button', {
      name: slot.time + ' ' + service.name + ', ' + visit.salon.name,
      exact: true,
    })
    .click();
  await retry();
});
