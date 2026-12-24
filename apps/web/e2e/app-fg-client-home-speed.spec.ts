import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { recentMarketSalons } from './market-fixture';
import { serveApp } from './mobile-app';

test('home resolves two recent branches with one search and keeps their addresses distinct', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    const branches = ['Wola', 'Ochota'].map((city) => ({
      slug: city.toLowerCase(),
      name: 'Studio FG',
      city,
    }));
    await recentMarketSalons(page, ...branches);
    const searches: string[] = [];
    await page.route('**/v1/**', (route) => {
      const url = new URL(route.request().url());
      const q = url.searchParams.get('q');
      if (q && url.pathname === '/v1/public/locations') searches.push(q);
      const items = q === 'Studio FG' ? [...branches].reverse() : [];
      return route.fulfill({ json: { items, total: items.length, openNowCount: 0 } });
    });
    await page.goto(app.url);
    const recent = page.getByRole('group', { name: pl.catalog.recent });
    const cards = recent.getByRole('button', { name: 'Studio FG' });
    await expect(cards.nth(0)).toHaveAccessibleDescription('Wola');
    await expect(cards.nth(1)).toHaveAccessibleDescription('Ochota');
    expect(searches).toEqual(['Studio FG']);
    await recent.getByRole('button', { name: pl.catalog.clearLanguages }).click();
    await expect(recent).toHaveCount(0);
  } finally {
    app.server.close();
  }
});
