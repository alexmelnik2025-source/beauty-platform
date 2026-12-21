import { expect, test, type Locator } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { pl } from '../../mobile-business/src/locales/pl';
import { en } from '../../mobile-business/src/locales/en';
import { uk } from '../../mobile-business/src/locales/uk';
import { ru } from '../../mobile-business/src/locales/ru';
import type { ProductFormBody } from '../../mobile-business/src/api';

const url = useAuditPreview();
const form = '**' + auditBase + '/shop/catalog/form';
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
async function target(button: Locator) {
  await expect(button).toBeVisible();
  const box = (await button.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(button.page().viewportSize()!.width);
}
async function twice(button: Locator) {
  await expect(button).toBeEnabled();
  await button.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const w = formWords[locale],
    t = { pl, en, uk, ru }[locale];
  for (const role of ['owner', 'staff'] as const) {
    const width = (locale === 'pl' || locale === 'uk') === (role === 'owner') ? 320 : 390;
    test.describe('CQ ' + locale + ' ' + role + ' ' + width, () => {
      test.use({ viewport: { width, height: 820 }, isMobile: true, locale });
      test('product codes, photos and save recovery at 130%', async ({ page }) => {
        await installAuditSession(page, role, { manageShop: true });
        const owner = role === 'owner';
        const writes: ProductFormBody[] = [];
        let settings = 0,
          uploads = 0,
          previews = 0,
          refreshFailed = false;
        let draft: ProductFormBody | undefined;
        await page.route('**' + auditBase + '/products', (route) => {
          if (
            owner &&
            writes.some(
              (body) => body.status === 'active' && body.variants[0]?.ean === '12345678',
            ) &&
            !refreshFailed
          ) {
            refreshFailed = true;
            return route.abort();
          }
          return route.fulfill({ json: { products: [], sold30Days: [], reserved: [] } });
        });
        await page.route(form + '/photos', (route) =>
          route.fulfill({ json: { id: 'pic' + ++uploads } }),
        );
        await page.route(form + '/photos/*', (route) => {
          if (++previews === 1) return route.abort();
          return route.fulfill({
            json: {
              id: route.request().url().split('/').pop(),
              uri: 'data:image/png;base64,' + png,
            },
          });
        });
        await page.route(form, (route) => {
          if (route.request().method() === 'GET') {
            if (++settings === 1) return route.abort();
            return route.fulfill({
              json: { marketVerified: true, shipping: true, drafts: draft ? [draft] : [] },
            });
          }
          const body: ProductFormBody = route.request().postDataJSON();
          writes.push(body);
          if (body.status === 'draft') draft = { ...body, draftId: 'saved' };
          else if (!body.variants.length && body.barcode === '0720171984953')
            return route.fulfill({ status: 409, json: { error: { code: 'EAN_TAKEN' } } });
          else if (body.variants[0]?.ean === '87654321')
            return route.fulfill({ status: 409, json: { error: { code: 'BARCODE_TAKEN' } } });
          else if (!owner) return route.abort();
          return route.fulfill({ status: 201, json: { status: body.status, ids: ['saved'] } });
        });
        await page.goto(url());
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const field = (name: string) => page.getByLabel(name, { exact: true });
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await button(t.products.add).click();
        const heading = page.getByText(t.products.newName, { exact: true });
        await expect(heading).toBeVisible();
        const font = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const before = await font();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await font()).toBeCloseTo(before * 1.3, 1);
        await field(w.name).fill('Clay CQ');
        await button(t.retry).click();
        await expect.poll(() => settings).toBe(2);
        await expect(field(w.name)).toHaveValue('Clay CQ');
        for (const name of w.categories) await target(button(name));
        await button(w.categories[1]!).click();
        if (owner) {
          for (let i = 1; i <= 2; i++) {
            const picker = page.waitForEvent('filechooser');
            await twice(button(w.photos + ' +'));
            await (
              await picker
            ).setFiles({
              name: 'one.png',
              mimeType: 'image/png',
              buffer: Buffer.from(png, 'base64'),
            });
            await target(button(t.products.remove + ' ' + i));
          }
          expect(uploads).toBe(2);
          await target(button(w.move + ' 2'));
        } else await expect(button(w.draft)).toHaveCount(0);
        await button(w.next).click();
        await expect(page.getByRole('switch', { name: w.market })).toBeVisible();
        await expect(page.getByRole('switch', { name: w.shipping })).toBeVisible();
        await expect(field(w.cost)).toHaveCount(owner ? 1 : 0);
        await field(w.price).fill('42');
        await field(w.barcode).fill('0720171984953');
        await twice(button(w.save));
        await expect(field(w.barcode)).toHaveAccessibleDescription('! ' + t.shop.eanTaken);
        expect(writes).toHaveLength(1);
        await field(w.barcode).fill('');
        const ean = field(w.barcode + ' (EAN)');
        for (const label of ['50 ml', '75 ml']) {
          await button(w.add).click();
          await field(w.size).fill(label);
          await expect(field(w.cost)).toHaveCount(owner ? 2 : 0);
          if (label === '50 ml') {
            await ean.fill('87654321');
            if (owner) await button(w.photo + ' 2').click();
          }
          await button(w.done).click();
        }
        const variant = (size: string) =>
          page.getByRole('button', { name: new RegExp('^' + size + ' ml') });
        await variant('75').click();
        await button(t.products.remove).click();
        await expect(variant('75')).toHaveCount(0);
        await twice(button(w.save));
        await expect(variant('50')).toContainText(t.products.barcodeTaken);
        await variant('50').click();
        await expect(ean).toHaveAccessibleDescription('! ' + t.products.barcodeTaken);
        await ean.fill('12345678');
        await field(w.size).fill('60 ml');
        await button(w.done).click();
        await button('‹ ' + w.back).click();
        await expect(field(w.name)).toHaveValue('Clay CQ');
        if (owner) {
          await button(w.move + ' 2').click();
          await twice(button(w.draft));
          await button(t.products.add).click();
          await button(w.draft + ' · Clay CQ').click();
          await button(t.retry).click();
          await expect(button(t.retry)).toHaveCount(0);
          await expect.poll(() => previews).toBe(3);
          await expect(button(w.categories[1]!)).toHaveAttribute('aria-pressed', 'true');
        }
        await button(w.next).click();
        await expect(variant('60')).toContainText('12345678');
        await twice(button(w.save));
        if (owner) {
          await button(t.retry).click();
          await expect(button(t.products.add)).toBeVisible();
          expect(refreshFailed).toBe(true);
          expect(writes.map((b) => b.status)).toEqual(['active', 'active', 'draft', 'active']);
          expect(writes.at(-1)).toMatchObject({
            draftId: 'saved',
            photoIds: ['pic2', 'pic1'],
            variants: [{ label: '60 ml', ean: '12345678', priceGrosze: 4200, photoId: 'pic2' }],
          });
        } else {
          await expect(page.getByText(w.unknown)).toBeVisible();
          await button(w.save).click();
          await button(w.back).click();
          await expect(field(w.price)).toHaveValue('42');
          await button(w.save).click();
          await button(w.closeAndCheck).click();
          await expect(button(t.products.add)).toBeVisible();
          expect(writes).toHaveLength(3);
          expect(writes.at(-1)).toMatchObject({
            purchasePriceGrosze: null,
            variants: [{ purchasePriceGrosze: null }],
          });
        }
      });
    });
  }
}
