import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { recentMarketSalons } from './market-fixture';
import { serveApp } from './mobile-app';

test('recent salon shows its address while another search is stalled', async ({ page }) => {
  const app = await serveApp('mobile-client');
  const fast = { slug: 'fast', name: 'Studio Fast', city: 'Warszawa' };
  const slow = { slug: 'slow', name: 'Studio Slow', city: 'Kraków' };
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await recentMarketSalons(page, slow, fast);
    await page.route('**/v1/**', async (route) => {
      const q = new URL(route.request().url()).searchParams.get('q');
      if (q === slow.name) await waiting;
      const items = [fast, slow].filter((salon) => salon.name === q);
      await route.fulfill({ json: { items, total: items.length, openNowCount: 0 } });
    });
    await page.goto(app.url);
    const recent = page.getByRole('group', { name: pl.catalog.recent });
    const card = (name: string) => recent.getByRole('button', { name });
    await expect(card(slow.name)).toBeVisible();
    await expect(card(fast.name)).toHaveAccessibleDescription(fast.city);
    release();
    await expect(card(slow.name)).toHaveAccessibleDescription(slow.city);
    await expect(card(fast.name)).toHaveAccessibleDescription(fast.city);
  } finally {
    release();
    app.server.close();
  }
});
