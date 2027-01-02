import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { bonusesTab, openWalletSalon } from './client-tabs';
import { serveApp } from './mobile-app';

for (const width of [320, 390]) {
  test(`salon tier opens My bonuses at ${width}px and 130% text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const app = await serveApp('mobile-client');
    const salon = { slug: 'studio-tb', name: 'Studio Warszawa' };
    const name = 'Klient z bardzo długą nazwą poziomu';
    const next = width === 320 ? { name: 'Złoto', threshold: 6, missing: 2 } : null;
    const label = 'Twój poziom: ' + name;
    const detail = next ? 'Do poziomu „Złoto” brakuje wizyt: 2' : pl.bonuses.tierTop;
    const card = {
      organization: { id: 'tb', name: salon.name },
      bookingSlug: salon.slug,
      enabled: true,
      balance: 12,
      currency: 'PLN',
      coupons: [],
      history: [],
      bonuses: [],
      tier: { basis: 'visits', current: { name, discountPercent: 5 }, next },
    };
    try {
      await page.addInitScript((salon) => {
        localStorage.setItem('beauty.client.session', 'e2e-client');
        localStorage.setItem('beauty.catalog.recent', JSON.stringify([salon]));
      }, salon);
      const replies: Record<string, unknown> = {
        '/client/me': { email: 'client@example.test', locale: 'pl' },
        '/client/me/summary': { completed: 0, spent: [] },
        '/client/loyalty': {
          items: [
            {
              ...card,
              organization: { id: 'other', name: 'Other' },
              bookingSlug: 'other',
              tier: null,
            },
            {
              ...card,
              organization: { id: 'off', name: 'Disabled' },
              bookingSlug: 'off',
              enabled: false,
            },
            card,
          ],
        },
        '/public/locations/studio-tb': {
          ...salon,
          loyaltyEnabled: true,
          city: 'Warszawa',
          addressLine: 'Prosta 1',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          staff: [],
          services: [],
          languages: [],
          categories: [],
          openingHours: [],
          photos: [],
        },
        '/public/shop/products': { products: [] },
      };
      await page.route('**/v1/**', (route) =>
        route.fulfill({
          json: replies[new URL(route.request().url()).pathname.slice(3)] ?? {
            items: [],
            total: 0,
          },
        }),
      );
      await page.goto(app.url);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await page
        .getByRole('group', { name: pl.catalog.recent })
        .getByRole('button', { name: salon.name })
        .click();
      const row = page.getByRole('button', { name: label, exact: true });
      await expect(row.getByText(detail)).toBeVisible();
      const badgeText = next ? name : '★ ' + name;
      const badge = row.getByText(badgeText, { exact: true });
      await expect(badge).toHaveCSS('text-overflow', 'ellipsis');
      expect(await badge.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      await row.click();
      await expect(bonusesTab(page, 'pl')).toHaveAttribute('aria-selected', 'true');
      const region = page.getByRole('region', { name: salon.name });
      for (const name of ['Other', 'Disabled']) {
        const other = page.getByRole('region', { name });
        await expect(other).toBeVisible();
        await expect(other.getByLabel(label)).toHaveCount(0);
      }
      await openWalletSalon(page, salon.name);
      await expect(region.getByText(detail)).toBeVisible();
      const pill = region.getByLabel(label, { exact: true });
      await expect(pill).toHaveText(badgeText);
      const title = await region.getByRole('heading', { name: salon.name }).boundingBox();
      const box = await pill.boundingBox();
      expect(title!.x + title!.width).toBeLessThanOrEqual(box!.x);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(await pill.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    } finally {
      app.server.close();
    }
  });
}
