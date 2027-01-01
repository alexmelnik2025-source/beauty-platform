import type { Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';

type Locale = keyof typeof simpleShopWords;
const locales = Object.keys(simpleShopWords) as Locale[];
const anyOf = (names: string[]) =>
  new RegExp(
    '^(' + names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$',
  );

/** "⚙ Ustawienia" in the corner of the salon's shop, in the language of the page. */
export const openShopSettings = (page: Page) =>
  page
    .getByRole('button', { name: anyOf(locales.map((l) => simpleShopWords[l].settings)) })
    .click();

/** The price and the terms of the courier are inside their row. */
export const openCourier = (page: Page) =>
  page
    .getByRole('button', { name: anyOf(locales.map((l) => DICTIONARIES[l].shipping.title)) })
    .click();

/** Settings → "Magazyn": the delivery, the stocktake, the order for suppliers and the CSV files. */
export async function openStock(page: Page) {
  await openShopSettings(page);
  await page
    .getByRole('button', { name: anyOf(locales.map((l) => simpleShopWords[l].stock)) })
    .click();
}

export const backInShop = (page: Page) =>
  page.getByRole('button', { name: anyOf(locales.map((l) => DICTIONARIES[l].shop.back)) }).click();

/** "Wydaj · 3" */
export const ordersHeading = (page: Page) =>
  page.getByRole('heading', {
    name: new RegExp('^(' + locales.map((l) => simpleShopWords[l].hand).join('|') + ')( · \\d+)?$'),
  });

/** The two halves of "Wydaj": the orders that wait and the ones already given out. */
export const ordersTab = (page: Page, which: 'waiting' | 'given') =>
  page.getByRole('button', { name: anyOf(locales.map((l) => simpleShopWords[l][which])) });
