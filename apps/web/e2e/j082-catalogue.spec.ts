import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import {
  createSalon,
  failFirst,
  fillSalon,
  foreignWords,
  problemsAtWidths,
  tabTo,
  WEB_LOCALES,
  type WebSalon,
} from './web-salon';

/** J082: the catalogue of salons and its map. */
// A city of their own: other tests' salons must not push these off the first page.
const city = 'Mapowo' + randomUUID().slice(0, 8);
let onMap: WebSalon;
let noPlace: WebSalon;
test.beforeAll(async ({ request }) => {
  onMap = await createSalon(request, { city, latitude: 52.2, longitude: 21.01 });
  await fillSalon(onMap);
  await fillSalon(await createSalon(request, { city, latitude: 52.21, longitude: 21.02 }));
  // The longest address the API takes, no place on the map.
  noPlace = await createSalon(request, { addressLine: 'x'.repeat(200), city: 'y'.repeat(100) });
  await fillSalon(noPlace);
});
test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders(freshAddress());
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
});

test('J082: search, map and an empty answer fit and speak one language', async ({ page }) => {
  test.setTimeout(180_000);
  const broken: string[] = [];
  for (const locale of WEB_LOCALES) {
    for (const [name, query] of [
      ['one', onMap.name],
      ['long', noPlace.name],
      ['none', 'no such salon ' + 'z'.repeat(60)],
    ] as const) {
      await page.goto(`/${locale}/salons`);
      await page.getByRole('searchbox').or(page.locator('header input')).first().fill(query);
      await expect(page.locator('.directory-list > li')).toHaveCount(name === 'none' ? 0 : 1);
      if (name === 'none') await expect(page.locator('main [aria-live]')).toContainText(/\b0\b/);
      else await expect(page.locator('.directory-list h2')).toHaveText(query);
      const label = `j082-${locale}-${name}`;
      broken.push(...(await problemsAtWidths(page, label)));
      broken.push(...(await foreignWords(page, locale)).map((word) => `${label}: "${word}"`));
    }
  }
  expect(broken).toEqual([]);
});

test('J082: "show on the map" shows the map on a phone, with the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto('/pl/salons');
  const found = page.waitForResponse((r) => r.url().includes('q=' + city));
  await page.locator('header input').first().fill(city);
  await found;
  await expect(page.locator('.directory-list > li').nth(1)).toBeVisible();
  const show = page.locator('.directory-list').getByRole('button', { name: 'Pokaż na mapie' });
  await expect(show.first()).toBeVisible();
  await tabTo(page, show.first(), 120);
  await page.keyboard.press('Enter');
  await expect(show.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.directory-map svg')).toBeInViewport({ ratio: 0.9 });
});

test('J082: the list comes back after a busy answer', async ({ page }) => {
  await page.goto('/pl/salons');
  await expect(page.locator('.directory-list')).toBeVisible();
  await failFirst(page, /\/v1\/public\/locations\?/);
  await page.locator('header input').first().fill(onMap.name);
  await expect(page.getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
  await expect(page.locator('.directory-list h2')).toHaveText(onMap.name);
});
