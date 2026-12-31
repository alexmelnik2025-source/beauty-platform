import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { importWords, foundProducts } from '../../mobile-business/src/screens/importWords';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { shopPolicyWords } from '../../mobile-business/src/screens/shopPolicyWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openImport } from './product-import';

const url = useAuditPreview();
const root = '**' + auditBase + '/shop/integrations/';
const products = ['Clay · 100 ml', 'Clay · 50 ml', 'Szampon · 250 ml'].map((name, i) => ({
  name,
  priceGrosze: 12000,
  stock: i + 1,
  key: String(i + 1),
}));

for (const [locale, width] of [
  ['ru', 390],
  ['pl', 320],
  ['en', 390],
  ['uk', 320],
] as const) {
  test.describe('V19 ' + locale, () => {
    test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
    test('selects across pages, keeps exclusions through search and submits once', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      const w = importWords[locale];
      const shop = simpleShopWords[locale];
      await installAuditSession(page, 'owner');
      await page.route(root + 'base', (route) =>
        route.fulfill({
          json: {
            connected: true,
            tokenReadable: true,
            inventoryId: '1',
            tokenHint: '1234',
            importedProducts: 3,
          },
        }),
      );
      await page.route(root + 'base/products?*', (route) => {
        const n = Number(new URL(route.request().url()).searchParams.get('page'));
        const rows = n === 1 ? products.slice(0, 2) : products.slice(2);
        return route.fulfill({
          json: {
            page: n,
            hasMore: n === 1,
            products: rows.map(({ key, ...row }) => ({ ...row, externalId: key })),
          },
        });
      });
      const writes: unknown[] = [];
      await page.route(root + 'base/import', (route) => {
        writes.push(route.request().postDataJSON());
        return route.fulfill({
          json: { created: 1, updated: 0, skipped: [{ externalId: '3', reason: 'NO_PRICE' }] },
        });
      });
      await page.goto(url());
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await expect(button(w.entry)).toHaveCount(0);
      await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Base', exact: true })).toHaveCount(0);
      if (width === 320)
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 160% !important }' });
      await expectAuditTextFits(button(w.entry));
      await openImport(page, locale);
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('radio', { name: 'Base' })).toBeChecked();
      await expect(dialog.getByRole('switch', { name: shop.salon })).toBeChecked();
      const market = dialog.getByRole('switch', { name: shop.market });
      await expect(market).not.toBeChecked();
      await expect(dialog.getByText(foundProducts(locale, 3))).toBeVisible();
      await expectAuditTextFits(dialog);
      await button(w.next).click();
      const all = dialog.getByRole('checkbox', { name: w.all });
      await expect(all).toBeChecked();
      await all.click();
      await expect(button(fill(w.submit, { n: '0' }))).toBeDisabled();
      await all.click();
      const search = dialog.getByRole('textbox', { name: w.search });
      await search.fill('clAY');
      const small = dialog.getByRole('checkbox', { name: /Clay · 50 ml/ });
      await small.click();
      await search.fill('szampon');
      await expect(small).toHaveCount(0);
      await search.clear();
      await expect(small).not.toBeChecked();
      await expect(all).toHaveAttribute('aria-checked', 'mixed');
      await expect(dialog.getByText(fill(w.count, { n: '2', total: '3' }))).toBeVisible();
      await expectAuditTextFits(dialog);
      await button(t.shop.back).click();
      await button(w.next).click();
      await expect(small).not.toBeChecked();
      await button(fill(w.submit, { n: '2' })).evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(dialog.getByText(w.loaded + ' · 1')).toBeVisible();
      await expect(dialog.getByText(w.skipped + ' · 1')).toBeVisible();
      await expect(dialog.getByText(w.NO_PRICE + ' · 1')).toBeVisible();
      expect(writes).toEqual([
        {
          items: ['1', '3'].map((externalId) => ({ externalId, inSalonShop: true, online: false })),
        },
      ]);
      await button(shopPolicyWords[locale].done).click();
      await expect(dialog).toHaveCount(0);
      await expect(button(w.entry)).toBeVisible();
    });
  });
}

test('imports a file without Base and reports unreadable rows', async ({ page }) => {
  const t = DICTIONARIES.pl,
    w = importWords.pl;
  await installAuditSession(page, 'manager');
  await page.route(root + 'base', (route) => route.fulfill({ json: { connected: false } }));
  const csv = 'SKU,Name,Price\n1,Clay,42\n';
  let body: string | null = null;
  await page.route(root + 'feed', (route) => {
    body = route.request().postData();
    return route.fulfill({
      json: { feedId: 'file', unreadable: 1, products: products.slice(0, 1) },
    });
  });
  let imported: unknown;
  await page.route(root + 'feed/file/import', (route) => {
    imported = route.request().postDataJSON();
    return route.fulfill({ json: { created: 0, updated: 1, skipped: [] } });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
  await openImport(page, 'pl');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('radio', { name: 'Base' })).toBeDisabled();
  const picker = page.waitForEvent('filechooser');
  await dialog.getByRole('radio', { name: w.file }).click();
  await (
    await picker
  ).setFiles({ name: 'products.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await dialog.getByRole('switch', { name: simpleShopWords.pl.salon }).click();
  await dialog.getByRole('switch', { name: simpleShopWords.pl.market }).click();
  await dialog.getByRole('button', { name: w.next }).click();
  await expect.poll(() => body).toBe(csv);
  await dialog.getByRole('button', { name: fill(w.submit, { n: '1' }) }).click();
  await expect(dialog.getByText(w.unreadable + ' · 1')).toBeVisible();
  await expect(dialog.getByText(w.loaded + ' · 1')).toBeVisible();
  await expect(dialog.getByText(w.skipped + ' · 1')).toBeVisible();
  expect(imported).toEqual({ items: [{ key: '1', inSalonShop: false, online: true }] });
});

for (const locale of ['ru', 'pl', 'en', 'uk'] as const) {
  test.describe('V19 lost connection ' + locale, () => {
    test.use({ locale, isMobile: true, viewport: { width: 320, height: 844 } });
    test('keeps the loaded count and goes on from the failed batch', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const w = importWords[locale];
      await installAuditSession(page, 'owner');
      await page.route(root + 'base', (route) => route.fulfill({ json: { connected: false } }));
      const rows = Array.from({ length: 501 }, (_, i) => ({
        name: 'Wax ' + i,
        priceGrosze: 1000,
        stock: 1,
        key: 'k' + i,
      }));
      await page.route(root + 'feed', (route) =>
        route.fulfill({ json: { feedId: 'file', unreadable: 0, products: rows } }),
      );
      const sent: string[][] = [];
      await page.route(root + 'feed/file/import', (route) => {
        const keys = route
          .request()
          .postDataJSON()
          .items.map((item: { key: string }) => item.key);
        sent.push(keys);
        if (sent.length === 2) return route.abort();
        const skipped =
          sent.length === 1
            ? ['PRICE_UNCLEAR', 'CARD_UNLINKED', 'CATALOG_REVIEW', 'OTHER_MARKET'].map(
                (reason, i) => ({
                  key: 'k' + i,
                  reason,
                }),
              )
            : [];
        return route.fulfill({
          json: { created: keys.length - skipped.length, updated: 0, skipped },
        });
      });
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
      await openImport(page, locale);
      const dialog = page.getByRole('dialog');
      const picker = page.waitForEvent('filechooser');
      await dialog.getByRole('radio', { name: w.file }).click();
      await (
        await picker
      ).setFiles({ name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from('SKU,Name\n1,a') });
      await dialog.getByRole('button', { name: w.next }).click();
      await dialog.getByRole('button', { name: fill(w.submit, { n: '501' }) }).click();
      await expect(dialog.getByText(w.loaded + ' · 496')).toBeVisible();
      await expectAuditTextFits(dialog);
      await dialog.getByRole('button', { name: t.retry, exact: true }).click();
      await expect(dialog.getByText(w.loaded + ' · 497')).toBeVisible();
      await expect(dialog.getByText(w.skipped + ' · 4')).toBeVisible();
      for (const reason of [
        'PRICE_UNCLEAR',
        'CARD_UNLINKED',
        'CATALOG_REVIEW',
        'OTHER_MARKET',
      ] as const)
        await expect(dialog.getByText(w[reason] + ' · 1')).toBeVisible();
      await expectAuditTextFits(dialog);
      expect(sent.map((keys) => keys.length)).toEqual([500, 1, 1]);
      expect(sent[2]).toEqual(sent[1]);
    });
  });
}

test.describe('B19', () => {
  test.use({ locale: 'ru', isMobile: true, viewport: { width: 320, height: 844 } });
  test('unlocks a stalled Base import and retries only unconfirmed products', async ({ page }) => {
    const t = DICTIONARIES.ru;
    const w = importWords.ru;
    await page.clock.install();
    await installAuditSession(page, 'owner');
    await page.route(root + 'base', (route) =>
      route.fulfill({
        json: {
          connected: true,
          tokenReadable: true,
          inventoryId: '1',
          tokenHint: '1234',
          importedProducts: 0,
        },
      }),
    );
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      externalId: String(i),
      name: 'Wax ' + i,
      priceGrosze: i ? 1000 : null,
      stock: 1,
    }));
    await page.route(root + 'base/products?*', (route) =>
      route.fulfill({ json: { page: 1, hasMore: false, products: rows } }),
    );
    const sent: string[][] = [];
    await page.route(root + 'base/import', (route) => {
      const ids = route
        .request()
        .postDataJSON()
        .items.map((item: { externalId: string }) => item.externalId);
      sent.push(ids);
      if (sent.length === 2) return;
      const skipped = ids.includes('0') ? [{ externalId: '0', reason: 'NO_PRICE' }] : [];
      return route.fulfill({ json: { created: ids.length - skipped.length, updated: 0, skipped } });
    });
    await page.goto(url());
    await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
    await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
    await openImport(page, 'ru');
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: w.next }).click();
    await dialog.getByRole('button', { name: fill(w.submit, { n: '1000' }) }).click();
    await expect.poll(() => sent.length).toBe(2);
    await page.clock.fastForward(61_000);
    await expect(dialog.getByText(w.loaded + ' · 199')).toBeVisible({ timeout: 3000 });
    await expectAuditTextFits(dialog);
    expect(sent).toHaveLength(2);
    await dialog.getByRole('button', { name: t.retry, exact: true }).click();
    await expect(dialog.getByText(w.loaded + ' · 999')).toBeVisible();
    await expect(dialog.getByText(w.NO_PRICE + ' · 1')).toBeVisible();
    expect(sent[2]).toEqual(sent[1]);
    expect([sent[0], ...sent.slice(2)].flat()).toEqual(rows.map((row) => row.externalId));
  });
});
