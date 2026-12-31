import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { expectFits } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { openClientTab, openVisitWishes } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const w = pl.wishStep;
async function openVisit(page: Page, response: { status?: number; json: unknown }) {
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
    wishQuestions: { mood: true, drinks: ['tea'], note: true },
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
  await page.route(list, (r) => r.fulfill(response));
  await page.route('**/v1/public/photos/*', (r) => r.abort());
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page
    .getByRole('button', {
      name: slot.time + ' ' + service.name + ', ' + visit.salon.name,
      exact: true,
    })
    .click();
  return page.getByRole('region', { name: w.photosQ });
}

const list = '**/v1/client/appointments/visit/photos';
test('a rate limit on visit photos is explained at the photo field', async ({ page }) => {
  const photos = await openVisit(page, { status: 429, json: {} });
  await expect(photos.getByRole('alert')).toContainText(pl.error.tooMany);
  await expectFits(photos.getByRole('alert'));
});

test('each failed preview has its own spoken retry name at 200%', async ({ page }) => {
  const items = ['a', 'b'].map((id) => ({ id, url: '/v1/public/photos/' + id }));
  const photos = await openVisit(page, { json: { items } });
  // One message for all photos; each photo keeps its own retry button below.
  await expect(photos.getByRole('alert')).toHaveCount(1);
  await doubleText(photos);
  for (const n of [1, 2]) {
    for (const action of [w.photosRemove, pl.retry]) {
      const button = photos.getByRole('button', {
        name: action + ': Twoje zdjęcie ' + n,
        exact: true,
      });
      await expectFits(button);
      const box = await button.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
  }
});

async function doubleText(target: Locator) {
  await target.evaluate(() => {
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const property of ['font-size', 'line-height']) {
          const size = rule.style.getPropertyValue(property);
          if (size.endsWith('px')) rule.style.setProperty(property, parseFloat(size) * 2 + 'px');
        }
      }
  });
}

test('wish choices fit at 200% and a second tap clears only that choice', async ({ page }) => {
  await openVisit(page, { json: { items: [] } });
  await openVisitWishes(page);
  const wishes = page.getByRole('region', { name: w.title });
  await doubleText(wishes);
  const note = wishes.getByRole('textbox', { name: w.noteQ });
  await expectFits(note);
  await note.fill('Bez perfum');
  const choices = wishes.getByRole('button');
  await expect(choices).toHaveCount(5);
  for (const choice of await choices.all()) {
    await expectFits(choice);
    const box = await choice.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const mood = wishes.getByRole('button', { name: /Wolę ciszę/ });
  const tea = wishes.getByRole('button', { name: /Herbata/ });
  await mood.click();
  await tea.dblclick();
  await expect(tea).toHaveAttribute('aria-pressed', 'false');
  await expect(mood).toHaveAttribute('aria-pressed', 'true');
  await expect(note).toHaveValue('Bez perfum');
});
