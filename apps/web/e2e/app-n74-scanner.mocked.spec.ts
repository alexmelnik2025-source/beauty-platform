import { expect, test, type Page } from '@playwright/test';
import { countWords } from '../../shared/countWords';
import type { Locale } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openStock } from './shop-screens';

const url = useAuditPreview();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shots = process.env.STOCK_SHOTS;
const PASTE = '5901234123457';
const OIL = '0720171984953';
const UNKNOWN = '4006381333931';

/** A camera that sees what the test puts in front of it. */
async function camera(page: Page) {
  await page.addInitScript(() => {
    const seen = window as unknown as { code: string; pulses: unknown[]; beeps: number };
    seen.code = '';
    seen.pulses = [];
    seen.beeps = 0;
    Object.defineProperty(navigator, 'vibrate', {
      value: (pattern: unknown) => !!seen.pulses.push(pattern),
    });
    HTMLMediaElement.prototype.play = new Proxy(HTMLMediaElement.prototype.play, {
      apply(target, media: HTMLMediaElement, args) {
        if (media instanceof HTMLAudioElement) seen.beeps++;
        return Reflect.apply(target, media, args);
      },
    });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d')!;
        setInterval(() => {
          context.fillStyle = '#2b2b2e';
          context.fillRect(0, 0, 300, 150);
        }, 80);
        return canvas.captureStream(12);
      },
    });
    Object.defineProperty(window, 'BarcodeDetector', {
      value: class {
        async detect() {
          return seen.code
            ? [
                {
                  rawValue: seen.code,
                  format: 'ean_13',
                  boundingBox: { x: 1, y: 1, width: 10, height: 10 },
                },
              ]
            : [];
        }
      },
    });
  });
}

const show = (page: Page, code: string) =>
  page.evaluate((next) => {
    (window as unknown as { code: string }).code = next;
  }, code);

/** One package in front of the camera for a moment, and away again. */
async function scan(page: Page, code: string, says: string | RegExp) {
  await show(page, code);
  await expect(page.getByTestId('product-scanner').getByRole('status')).toHaveText(says);
  await show(page, '');
  await page.waitForTimeout(1600);
}

async function shop(page: Page) {
  await camera(page);
  await installAuditSession(page, 'owner');
  const paste = {
    id: 'paste',
    name: 'Pasta matowa',
    active: true,
    priceGrosze: 3995,
    stockQuantity: 3,
    lowStockAt: 5,
    effectiveLowStockAt: 5,
    lowStock: true,
    purchasePriceGrosze: 1800,
    supplier: null,
    barcode: PASTE,
    inSalonShop: true,
    inMarketplace: false,
    catalogProductId: null,
  };
  const oil = {
    ...paste,
    id: 'oil',
    name: 'Olejek do brody',
    lowStock: false,
    stockQuantity: 8,
    // Written without the zero the phone adds.
    barcode: OIL.slice(1),
  };
  const list = [paste, oil];
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const base = '**' + auditBase + '/products';
  await page.route(base, (route) =>
    route.fulfill({
      json: { products: list, sold30Days: [], inWork30Days: [], reserved: [] },
    }),
  );
  const movements: object[] = [];
  await page.route(base + '/*/stock-history', (route) => route.fulfill({ json: { movements } }));
  for (const path of ['/delivery', '/stocktake', '/*/write-off'])
    await page.route(base + path, (route) => {
      sent.push({
        url: new URL(route.request().url()).pathname.split('/').slice(-2).join('/'),
        body: route.request().postDataJSON(),
      });
      return route.fulfill({
        json: {
          list: list.map((x) => (x.id === 'paste' ? { ...x, stockQuantity: 5 } : x)),
          pieces: 2,
          products: path === '/delivery' ? 1 : list,
          changed: 2,
          missingPieces: 7,
          extraPieces: 0,
        },
      });
    });
  const catalog = '**' + auditBase + '/shop/catalog';
  await page.route(catalog + '?*', (route) => route.fulfill({ json: { products: [] } }));
  await page.route(catalog + '/form', (route) =>
    route.fulfill({ json: { marketVerified: false, shipping: false, drafts: [] } }),
  );
  await page.route('**' + auditBase + '/counter-sales/products', (route) =>
    route.fulfill({
      json: {
        products: list.map(({ id, name, priceGrosze, barcode }) => ({
          id,
          name,
          priceGrosze,
          barcode,
          catalogProductId: null,
          available: id === 'paste' ? 2 : 8,
        })),
      },
    }),
  );
  return { list, paste, sent, movements };
}

async function openTool(page: Page, locale: Locale, name: 'delivery' | 'stocktake') {
  const t = DICTIONARIES[locale];
  await page.goto(url());
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await openStock(page);
  await button(page, t.products[name]).click();
  await button(page, formWords[locale].scan).click();
}

for (const [locale, width, colorScheme] of [
  ['pl', 390, 'light'],
  ['de', 320, 'dark'],
  ['el', 320, 'light'],
] as const)
  test.describe(`${locale} ${width}px ${colorScheme}`, () => {
    test.use({ locale, viewport: { width, height: 844 }, isMobile: true, colorScheme });
    const t = DICTIONARIES[locale];
    const w = countWords[locale];

    test('counting: every scan is one piece and the differences come before saving', async ({
      page,
    }) => {
      const { paste, sent, movements } = await shop(page);
      await openTool(page, locale, 'stocktake');
      const card = page.getByTestId('stocktake');
      await expect(card).toContainText(w.oneEach);
      expect((await page.getByTestId('scan-picture').boundingBox())!.height).toBe(190);
      await expectAuditTextFits(card);
      // The package stays in the picture: still one piece.
      await show(page, PASTE);
      await expect(card.getByRole('status')).toHaveText('Pasta matowa: 1');
      await page.waitForTimeout(2000);
      await expect(card.getByRole('status')).toHaveText('Pasta matowa: 1');
      await show(page, '');
      await page.waitForTimeout(1600);
      await scan(page, PASTE, 'Pasta matowa: 2');
      await scan(page, OIL, 'Olejek do brody: 1');
      const differences = page.getByTestId('stocktake-differences');
      await expect(differences).toContainText('2 · −1');
      await expect(differences).toContainText('1 · −7');
      await expectAuditTextFits(differences);
      const felt = await page.evaluate(() => {
        const { pulses, beeps } = window as unknown as { pulses: unknown[]; beeps: number };
        return { pulses: pulses.length, beeps };
      });
      expect(felt).toEqual({ pulses: 3, beeps: 3 });
      if (shots && locale !== 'el') {
        await page.screenshot({ path: `${shots}/n74-count-${locale}.png` });
        await differences.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${shots}/n74-differences-${locale}.png` });
      }
      // One is sold before the count is written: it is taken off, nobody counts again.
      paste.stockQuantity = 2;
      movements.push({
        id: 'm1',
        kind: 'sale',
        change: -1,
        quantityAfter: 2,
        at: new Date(Date.now() + 1000).toISOString(),
      });
      const save = card.getByRole('button', { name: t.products.stocktakeSave });
      await save.click();
      await expect(differences).toContainText(fill(w.during, { n: '−1' }));
      await expect(differences).toContainText('1 · −1');
      expect(sent).toEqual([]);
      await expect(save).toBeEnabled();
      await save.click();
      await expect.poll(() => sent).toHaveLength(1);
      expect(sent[0]!.body).toEqual({
        counts: [
          { productId: 'paste', quantity: 1, expectedQuantity: 2 },
          { productId: 'oil', quantity: 1, expectedQuantity: 8 },
        ],
      });
    });

    test('receiving: an unknown code opens the product form and nothing is lost', async ({
      page,
    }) => {
      const { list, paste, sent } = await shop(page);
      await openTool(page, locale, 'delivery');
      const card = page.getByTestId('delivery');
      const came = card.getByLabel(fill(t.products.deliveryCame, { name: 'Pasta matowa' }));
      // The suggested number is not what came out of the box.
      await expect(came).not.toHaveValue('');
      await scan(page, PASTE, 'Pasta matowa: 1');
      await expect(came).toHaveValue('1');
      await scan(page, UNKNOWN, fill(w.unknown, { code: UNKNOWN }));
      await expectAuditTextFits(card);
      if (shots && locale !== 'el')
        await page.screenshot({ path: `${shots}/n74-unknown-${locale}.png` });
      await button(page, t.products.add).click();
      const form = page.getByTestId('products');
      await expect(form.getByRole('textbox').first()).toBeVisible();
      await expect
        .poll(() =>
          form
            .getByRole('textbox')
            .evaluateAll((all) => all.map((field) => (field as HTMLInputElement).value)),
        )
        .toContain(UNKNOWN);
      if (shots && locale !== 'el')
        await page.screenshot({ path: `${shots}/n74-add-${locale}.png` });
      list.push({ ...paste, id: 'new', name: 'Nowy', barcode: UNKNOWN, lowStock: false });
      await form.getByRole('button', { name: t.products.cancel, exact: true }).first().click();
      await expect(came).toHaveValue('1');
      await scan(page, PASTE, 'Pasta matowa: 2');
      await card.getByRole('button', { name: fill(t.products.deliverySave, { n: '2' }) }).click();
      await expect(page.getByTestId('delivery-done')).toBeVisible();
      expect(sent[0]!.body.items).toEqual([{ productId: 'paste', quantity: 2 }]);
    });
  });

test.describe('selling and writing off', () => {
  test.use({ locale: 'pl', viewport: { width: 390, height: 844 }, isMobile: true });
  const t = DICTIONARIES.pl;

  test('a scan puts one piece in the sale, never more than there are', async ({ page }) => {
    await shop(page);
    await page.goto(url());
    await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
    await button(page, simpleShopWords.pl.sell).click();
    await button(page, formWords.pl.scan).click();
    await scan(page, PASTE, 'Pasta matowa: 1');
    await scan(page, OIL, 'Olejek do brody: 1');
    await scan(page, PASTE, 'Pasta matowa: 2');
    await scan(page, PASTE, `Pasta matowa: ${counterSaleWords.pl.none}`);
    if (shots) await page.screenshot({ path: `${shots}/n74-sale-pl.png` });
    await expect(page.getByRole('button', { name: /119,85/ })).toBeVisible();
  });

  test('the camera finds the product and counts what is written off', async ({ page }) => {
    const { sent } = await shop(page);
    await page.goto(url());
    await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
    await button(page, formWords.pl.scan).click();
    await show(page, PASTE);
    await button(page, fill(t.products.writeOffFor, { name: 'Pasta matowa' })).click();
    await show(page, '');
    await button(page, formWords.pl.scan).click();
    await scan(page, PASTE, 'Pasta matowa: 1');
    await scan(page, OIL, fill(countWords.pl.other, { name: 'Olejek do brody' }));
    await scan(page, PASTE, 'Pasta matowa: 2');
    if (shots) await page.screenshot({ path: `${shots}/n74-writeoff-pl.png` });
    await button(page, t.products.writeOffAdd).click();
    await expect.poll(() => sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: 'paste/write-off', body: { quantity: 2 } });
  });
});
