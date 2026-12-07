import type { Page } from '@playwright/test';

export async function recentMarketSalons(page: Page, ...salons: { slug: string; name: string }[]) {
  await page.addInitScript(
    (list) => localStorage.setItem('beauty.catalog.recent', JSON.stringify(list)),
    salons,
  );
}

export const salonStock = (products: object[]) => ({
  currency: 'PLN',
  fulfillment: ['pickup_at_salon'],
  products,
});
