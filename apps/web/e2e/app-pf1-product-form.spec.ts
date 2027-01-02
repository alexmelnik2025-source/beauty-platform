import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { test, expect, type Locator } from '@playwright/test';
import { installAuditSession, auditBase } from './audit-business';
import { serveApp } from './mobile-app';
import { salonStock, recentMarketSalons, mockMarketSalon } from './market-fixture';

async function enlarge(sample: Locator, width: number) {
  await expect(sample).toBeVisible();
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await sample.page().addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(before * 1.3, 1);
  expect(await sample.page().evaluate(() => innerWidth)).toBe(width);
}
async function fits(root: Locator) {
  await expect(root).toBeVisible();
  expect(
    await root.evaluate((el) =>
      [...el.querySelectorAll('input,textarea,[role=button],[role=switch]')]
        .filter((e) => {
          const rect = e.getBoundingClientRect();
          return (
            rect.width > 0 &&
            (rect.left < -1 || rect.right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 1)
          );
        })
        .map((e) => e.getAttribute('aria-label') ?? e.textContent),
    ),
  ).toEqual([]);
}
for (const width of [320, 390]) {
  test.describe('PF1 ' + width, () => {
    test.use({ viewport: { width, height: 820 }, isMobile: true, locale: 'pl-PL' });
    test('camera, draft, two sizes and stock at 130%', async ({ page }) => {
      const app = await serveApp('mobile-business');
      try {
        await installAuditSession(page, 'owner');
        await page.addInitScript(() => {
          Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
            value: async () => {
              const canvas = document.createElement('canvas');
              const context = canvas.getContext('2d')!;
              setInterval(() => context.fillRect(0, 0, 20, 20), 80);
              return canvas.captureStream(12);
            },
          });
          Object.defineProperty(window, 'BarcodeDetector', {
            value: class {
              async detect() {
                return [
                  {
                    rawValue: '0720171984953',
                    format: 'ean_13',
                    boundingBox: { x: 1, y: 1, width: 10, height: 10 },
                  },
                ];
              }
            },
          });
        });
        let draft: object | undefined;
        const writes: unknown[] = [];
        const card = {
          id: 'clay',
          name: 'Clay PF1',
          productType: 'Glinka',
          brand: 'London',
          category: 'styling',
          description: 'Matowa',
          ean: '0720171984953',
          photoId: null,
          offeredHere: null,
        };
        await page.route('**' + auditBase + '/products', (route) =>
          route.fulfill({ json: { products: [], sold30Days: [], reserved: [] } }),
        );
        const catalog = '**' + auditBase + '/shop/catalog';
        await page.route(catalog + '?*', (route) =>
          route.fulfill({
            json: {
              products:
                new URL(route.request().url()).searchParams.get('q') === card.ean ? [card] : [],
            },
          }),
        );
        await page.route(catalog + '/clay', (route) => route.fulfill({ json: card }));
        await page.route(catalog + '/form', (route) => {
          if (route.request().method() === 'GET')
            return route.fulfill({
              json: { marketVerified: false, shipping: true, drafts: draft ? [draft] : [] },
            });
          const body = route.request().postDataJSON();
          writes.push(body);
          if (body.status === 'draft') draft = { ...body, draftId: 'saved' };
          return route.fulfill({ status: 201, json: { status: body.status, ids: ['saved'] } });
        });
        await page.goto(app.url);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const field = (name: string) => page.getByLabel(name, { exact: true });
        await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
        await button('+ Dodaj produkt').click();
        await enlarge(page.getByText('Nowy produkt', { exact: true }), width);
        await fits(page.getByTestId('products'));
        await button('Skanuj').click();
        await expect(field('Nazwa')).toHaveValue(card.name);
        await expect(field('Typ')).toHaveValue(card.productType);
        await expect(field('Opis')).toHaveValue(card.description);
        const description = (await field('Opis').locator('..').boundingBox())!;
        const category = (await page.getByText('Kategoria', { exact: true }).boundingBox())!;
        expect(category.y - description.y - description.height).toBeGreaterThanOrEqual(10);
        expect(category.x + category.width).toBeLessThanOrEqual(width);
        await button('Szkic').click();
        await button('+ Dodaj produkt').click();
        await button('Szkic · ' + card.name).click();
        await expect(field('Nazwa')).toHaveValue(card.name);
        await button('Dalej').click();
        await field('Cena dla klienta').fill('120');
        await field('Za sztukę').fill('66');
        await expect(page.getByText(/54,00.*45%/)).toBeVisible();
        await expect(page.getByRole('switch', { name: /Market/ })).toHaveCount(0);
        await page.getByRole('switch', { name: 'Wysyłka kurierem' }).click();
        await field('Waga (g)').fill('120');
        await fits(page.getByTestId('products'));
        for (const [label, price, count] of [
          ['50 ml', '90', '13'],
          ['100 ml', '120', '8'],
        ] as const) {
          await button('+ Dodaj wariant').click();
          await field('Pojemność / rozmiar').fill(label);
          await field('Cena dla klienta').last().fill(price);
          await field('Sztuk').last().fill(count);
          await field('SKU').fill('s' + count);
          if (count === '8') {
            await button('Skanuj').click();
            await expect(field('Kod kreskowy (EAN)')).toHaveValue(card.ean);
          }
          await fits(page.locator('body'));
          await button('Gotowe').click();
          await expect(page.getByText(label + ' ›')).toBeVisible();
        }
        await button('Zapisz produkt').click();
        await expect(button('+ Dodaj produkt')).toBeVisible();
        expect(writes).toMatchObject([
          { status: 'draft', catalogProductId: 'clay' },
          {
            status: 'active',
            draftId: 'saved',
            weightGrams: 120,
            variants: [
              { label: '50 ml', priceGrosze: 9000, stockQuantity: 13, sku: 's13' },
              { label: '100 ml', priceGrosze: 12000, stockQuantity: 8, ean: card.ean },
            ],
          },
        ]);
      } finally {
        app.server.close();
      }
    });
    test('selected volume follows the client into the basket at 130%', async ({ page }) => {
      const app = await serveApp('mobile-client');
      try {
        const salon = { name: 'Studio PF1', slug: 'studio-pf1' };
        await recentMarketSalons(page, salon);
        await mockMarketSalon(page, salon);
        const row = {
          catalogProductId: 'card',
          category: 'styling',
          available: true,
          compareAtPriceGrosze: 14000,
        };
        await page.route('**/v1/public/locations/studio-pf1/products', (r) =>
          r.fulfill({
            json: salonStock([
              {
                ...row,
                id: 'small',
                lowestPrice30dGrosze: 10500,
                name: 'Clay PF1 · 50 ml',
                variantLabel: '50 ml',
                priceGrosze: 9000,
              },
              {
                ...row,
                id: 'big',
                lowestPrice30dGrosze: 13000,
                name: 'Clay PF1 · 100 ml',
                variantLabel: '100 ml',
                priceGrosze: 12000,
              },
            ]),
          }),
        );
        await page.goto(app.url);
        await page.getByRole('tab', { name: 'Market', exact: true }).click();
        await enlarge(page.getByText('Clay PF1', { exact: true }), width);
        await page.getByRole('button', { name: /^Clay PF1/ }).click();
        await page.getByRole('button', { name: '100 ml', exact: true }).click();
        await expect(page.getByText(/^140 /).filter({ visible: true })).toHaveCSS(
          'text-decoration-line',
          'line-through',
        );
        await page.getByRole('button', { name: /Do koszyka · 120/ }).click();
        await expect(
          page.getByRole('dialog').getByRole('button', { name: /^Clay PF1, .*100 ml, .*120/ }),
        ).toBeVisible();
        await page.getByRole('button', { name: '50 ml', exact: true }).click();
        await expect(
          page.getByRole('dialog').getByRole('button', { name: /^Clay PF1, .*50 ml, .*90/ }),
        ).toBeVisible();
        await expect(
          page
            .getByText(basketParts.pl.atSalon, { exact: true })
            .locator('..')
            .getByText('90 zł', { exact: true }),
        ).toBeVisible();
        await page.goto(app.url + '/pl/b/' + salon.slug);
        await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
        const card = page.getByRole('button', { name: /^Clay PF1/ });
        await expect(card).toHaveCount(1);
        await expect(card).toHaveAccessibleName(/Najniższa cena z 30 dni przed obniżką · 105 zł/);
        await card.click();
        await enlarge(page.getByText('Clay PF1', { exact: true }), width);
        await page.getByRole('button', { name: '100 ml', exact: true }).click();
        await expect(page.getByText(/^120 /)).toBeVisible();
        await expect(
          page
            .getByText('Najniższa cena z 30 dni przed obniżką · 130 zł')
            .filter({ visible: true }),
        ).toBeVisible();
        // The salon page with its list waits hidden under the product.
        await expect(page.getByText(/^90 /).filter({ visible: true })).toHaveCount(0);
      } finally {
        app.server.close();
      }
    });
  });
}
