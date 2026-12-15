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

export async function openSalonProductFromMarket(
  page: Page,
  salon: string,
  shop: string,
  product: RegExp,
) {
  await page.getByRole('link', { name: salon, exact: true }).click();
  await page.getByRole('button', { name: shop, exact: true }).click();
  await page.getByRole('button', { name: product }).click();
}

export async function mockMarketSalon(page: Page, salon: { name: string; slug: string }) {
  await page.route('**/v1/public/locations/' + salon.slug, (route) =>
    route.fulfill({
      json: {
        ...salon,
        addressLine: 'Polna 2',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        categories: [],
        languages: [],
        photos: [],
        todayHours: { date: '2026-12-04', intervals: [] },
        openingHours: [],
        services: [],
        staff: [],
      },
    }),
  );
}
