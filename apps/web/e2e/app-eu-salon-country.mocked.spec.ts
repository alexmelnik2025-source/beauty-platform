import { expect, test, type Page } from '@playwright/test';
import { EU_COUNTRY_NAMES } from '../../mobile-business/src/euCountryNames';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import type { Locale } from '../../mobile-business/src/api';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import {
  auditBase,
  installAuditSession,
  openAuditSalon,
  salon,
  useAuditPreview,
} from './audit-business';
import { salonCountriesPath } from './location-countries';
import { openBusinessMenu } from './mobile-app';

/** Owner 01.01.2027: a salon opens in any EU country and in the USA; its shop for clients only in Poland. */
const url = useAuditPreview();
test.use({ isMobile: true });
const t = DICTIONARIES.pl;
const euro = { name: 'x', currency: 'EUR', postalCodePattern: '^.{3,12}$' };
const zones: Record<string, string> = { LT: 'Europe/Vilnius', CZ: 'Europe/Prague' };
const countries = Object.keys(EU_COUNTRY_NAMES.pl).map((country) => ({
  ...euro,
  country,
  timezone: zones[country] ?? 'Europe/Berlin',
  ...(country === 'PL'
    ? { currency: 'PLN', timezone: 'Europe/Warsaw', postalCodePattern: '^[0-9]{2}-[0-9]{3}$' }
    : {}),
  ...(country === 'CZ' ? { currency: 'CZK' } : {}),
}));
const width = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);
const shots = process.env.COUNTRY_SHOTS;
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/country-${name}.png` });
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openNewSalon(page: Page, locale: Locale) {
  await page.addInitScript((language) => {
    localStorage.setItem('beauty.business.refreshToken', 'test-session');
    localStorage.setItem('beauty.business.locale', language);
  }, locale);
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/auth/refresh', (r) => r.fulfill({ json: { accessToken: 'test' } }));
  await page.route('**/v1/me', (r) =>
    r.fulfill({ json: { user: { id: 'owner' }, organizations: [] } }),
  );
  await page.route('**' + salonCountriesPath, (r) => r.fulfill({ json: countries }));
  await page.goto(url());
  await button(page, DICTIONARIES[locale].salons.create).click();
}

for (const [locale, width390] of [
  ['pl', 390],
  ['ru', 390],
  ['pl', 320],
  ['ru', 320],
] as const)
  test(`28 countries, Poland first, with a search (${locale}, ${width390}px)`, async ({ page }) => {
    await page.setViewportSize({ width: width390, height: 844 });
    const d = DICTIONARIES[locale];
    await openNewSalon(page, locale);
    if (width390 === 320)
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    const choose = button(page, `${d.salon.choiceChange}: ${d.salonCountry.location}`);
    // The phone is in Warsaw: a Polish owner has nothing to choose.
    await expect(page.getByLabel(new RegExp('^' + d.salon.currency + ': PLN'))).toBeVisible();
    await choose.click();
    const rows = page.getByRole('radio');
    await expect(rows).toHaveCount(28);
    const names = await rows.evaluateAll((all) =>
      all.map((row) => row.getAttribute('aria-label') ?? row.textContent!.replace('✓', '')),
    );
    const own = EU_COUNTRY_NAMES[locale];
    expect(names).toEqual([
      own.PL,
      ...Object.values(own)
        .filter((name) => name !== own.PL)
        .sort((a, b) => a.localeCompare(b, locale)),
    ]);
    expect(await width(page)).toBe(width390);
    const size = width390 === 320 ? '-320-large' : '';
    await shot(page, `list-${locale}${size}`);
    await page
      .getByLabel(new RegExp('^[^:]+: ' + d.salonCountry.location + '$'))
      .last()
      .fill(own.LT!.slice(0, 4));
    await rows.filter({ hasText: own.LT! }).click();
    await expect(page.getByLabel(new RegExp('^' + d.salon.currency + ': EUR'))).toBeVisible();
    await expect(page.getByLabel(`${d.salonCountry.zone}: LT (Vilnius)`)).toBeVisible();
    await choose.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    expect(await width(page)).toBe(width390);
    await shot(page, `chosen-${locale}${size}`);
  });

test('a salon with prices keeps its currency: the reason is said at the country', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await installAuditSession(page, 'owner');
  await page.route('**' + salonCountriesPath, (r) => r.fulfill({ json: countries }));
  const writes: unknown[] = [];
  await page.route('**' + auditBase, (route) => {
    if (route.request().method() === 'GET') return route.fallback();
    writes.push(route.request().postDataJSON());
    return route.fulfill({
      status: 422,
      json: {
        error: {
          code: 'CURRENCY_LOCKED',
          message: 'x',
          details: [{ path: 'country', message: 'x' }],
        },
      },
    });
  });
  await openAuditSalon(page, url());
  await openBusinessMenu(page, t.navigation.settings);
  await button(page, t.salon.country).click();
  await button(page, `${t.salon.choiceChange}: ${t.salonCountry.location}`).click();
  await page.getByRole('radio', { name: 'Litwa' }).click();
  await button(page, t.salon.save).click();
  const reason = page.getByText(fill(t.salonCountry.currencyLocked, { currency: 'PLN' }));
  await expect(reason).toBeInViewport();
  expect(writes).toEqual([expect.objectContaining({ country: 'LT', currency: 'EUR' })]);
  expect(await width(page)).toBe(320);
  await shot(page, 'locked-pl');
});

test('abroad the product has no switches for the client shop and says why', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/products', (r) =>
    r.fulfill({
      json: {
        clientShop: false,
        sold30Days: [],
        products: [
          {
            id: 'oil',
            name: 'Aliejus',
            priceGrosze: 1200,
            purchasePriceGrosze: null,
            stockQuantity: 5,
            lowStockAt: null,
            supplier: null,
            barcode: null,
            active: true,
            inSalonShop: true,
            inMarketplace: false,
            canPublishToMarket: false,
            catalogProductId: null,
          },
        ],
      },
    }),
  );
  await openAuditSalon(page, url());
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await page
    .getByRole('button', { name: /Aliejus/ })
    .first()
    .click();
  await expect(page.getByText(t.salonCountry.shopClosed)).toBeVisible();
  await expect(page.getByLabel(simpleShopWords.pl.market, { exact: true })).toHaveCount(0);
  await expect(page.getByLabel(simpleShopWords.pl.salon, { exact: true })).toHaveCount(0);
  expect(await width(page)).toBe(320);
  await shot(page, 'shop-closed-pl');
});

test('abroad the ready legal text comes with a warning about Polish law', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await installAuditSession(page, 'owner');
  const lithuanian = {
    ...salon,
    country: 'LT',
    currency: 'EUR',
    timezone: 'Europe/Vilnius',
    clientShop: false,
  };
  await page.route('**' + auditBase, (r) => r.fulfill({ json: lithuanian }));
  await openAuditSalon(page, url());
  await openBusinessMenu(page, t.navigation.settings);
  await button(page, t.settings.legal.title).click();
  await expect(page.getByText(t.salonCountry.polishText)).toBeVisible();
  expect(await width(page)).toBe(320);
  await shot(page, 'legal-pl');
});
