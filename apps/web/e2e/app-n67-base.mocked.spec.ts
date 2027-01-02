import { expect, test, type Page } from '@playwright/test';
import { baseStockWords } from '../../shared/baseStockWords';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openShopSettings } from './shop-screens';

const url = useAuditPreview();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shots = process.env.STOCK_SHOTS;

async function salon(page: Page, role: 'owner' | 'manager' = 'owner') {
  await page.clock.setFixedTime(new Date('2027-01-02T12:48:00Z'));
  await installAuditSession(page, role);
  const row = {
    productId: 'paste',
    at: '2027-01-02T12:20:00.000Z',
    attempts: 1,
    baseBefore: 10 as number | null,
    target: 9 as number | null,
  };
  const stock = {
    master: 'base',
    sending: false,
    waiting: 1,
    queue: [
      {
        ...row,
        id: 'm2',
        name: 'Wosk',
        kind: 'write_off',
        change: -1,
        at: '2027-01-02T12:41:00.000Z',
        status: 'waiting',
        attempts: 2,
      },
      { ...row, id: 'm1', name: 'Pasta matowa', kind: 'sale', change: -1, status: 'sent' },
    ],
    differences: [
      {
        productId: 'oil',
        name: 'Olejek do brody',
        vibni: 8,
        base: 9,
        checkedAt: '2027-01-02T12:41:00.000Z',
      },
    ],
  };
  const sent: unknown[] = [];
  const base = '**' + auditBase + '/shop/integrations/base';
  await page.route(base, (route) =>
    route.fulfill({
      json: {
        connected: true,
        tokenHint: '0000',
        tokenReadable: true,
        inventoryId: '307',
        inventoryName: 'Sklep',
        priceGroupId: '105',
        warehouseId: 'bl_201',
        lastImportAt: '2026-12-20T10:00:00.000Z',
        syncEveryMinutes: 60,
        lastSyncAt: '2027-01-02T12:41:00.000Z',
        lastErrorCode: null,
        importedProducts: 112,
        orders: {
          enabled: false,
          newStatusId: null,
          handedStatusId: null,
          cancelledStatusId: null,
          failing: 0,
        },
      },
    }),
  );
  await page.route(base + '/stock', (route) => route.fulfill({ json: stock }));
  await page.route(base + '/stock/master', (route) => {
    const { master } = route.request().postDataJSON();
    sent.push(master);
    if (master === 'base' && stock.differences.length)
      return route.fulfill({
        status: 409,
        json: { error: { code: 'BASE_STOCK_DIFFERENCES', message: 'x' } },
      });
    stock.master = master;
    return route.fulfill({ json: stock });
  });
  await page.route(base + '/stock/oil/resolve', (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    if (body.vibni !== stock.differences[0]!.vibni)
      return route.fulfill({
        status: 409,
        json: { error: { code: 'STOCK_CHANGED', message: 'x' } },
      });
    stock.differences = [];
    return route.fulfill({ json: stock });
  });
  return { stock, sent };
}

for (const [locale, width, colorScheme, role] of [
  ['pl', 390, 'light', 'owner'],
  ['de', 320, 'dark', 'manager'],
  ['el', 320, 'light', 'owner'],
] as const)
  test.describe(`${locale} ${width}px ${colorScheme}`, () => {
    test.use({ locale, viewport: { width, height: 844 }, isMobile: true, colorScheme });
    const t = DICTIONARIES[locale];
    const w = baseStockWords[locale];
    test('Base: who counts, what waits and a count that differs', async ({ page }) => {
      const { stock, sent } = await salon(page, role);
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await openShopSettings(page);
      await button(page, 'Base').click();
      const screen = page.getByTestId('base-screen');
      await expect(screen).toContainText(fill(w.counts, { n: '112', check: '1' }));
      await expect(screen).toContainText(w.off);
      const queue = page.getByTestId('base-queue');
      await expect(queue).toContainText(fill(w.attempt, { n: '2' }));
      await expect(queue).toContainText('13:41');
      await expect(queue).toContainText(w.sent);
      await expectAuditTextFits(screen);
      if (shots && locale !== 'el')
        await page.screenshot({ path: `${shots}/n67-base-${locale}.png` });

      const radio = (name: string) => screen.getByRole('radio', { name, exact: true });
      await expect(radio('Base')).toBeChecked();
      await radio('VIBNI').click();
      await expect(radio('VIBNI')).toBeChecked();
      // Going back would take over Base's count without a word.
      await radio('Base').click();
      await expect(page.getByRole('alert')).toContainText(w.chooseFirst);
      await expect(radio('VIBNI')).toBeChecked();

      const choose = button(page, `${w.choose} — Olejek do brody`);
      await choose.click();
      // A sale meanwhile: the old numbers are refused and the new ones shown.
      stock.differences[0]!.vibni = 7;
      await button(page, fill(w.keepVibni, { n: '8' })).click();
      await expect(page.getByRole('alert')).toContainText(w.changed);
      await expect(button(page, fill(w.keepVibni, { n: '7' }))).toBeVisible();
      await expectAuditTextFits(screen);
      if (shots && locale !== 'el') {
        await page.getByTestId('base-differences').scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${shots}/n67-choose-${locale}.png` });
      }
      await button(page, fill(w.takeBase, { n: '9' })).click();
      await expect(page.getByTestId('base-differences')).toHaveText(w.agree);
      expect(sent).toEqual([
        'vibni',
        'base',
        { use: 'vibni', vibni: 8, base: 9 },
        { use: 'base', vibni: 7, base: 9 },
      ]);
      await radio('Base').click();
      await expect(radio('Base')).toBeChecked();
      await button(page, t.shop.back).last().click();
      await expect(screen).toHaveCount(0);
    });
  });

test.describe('without the connection', () => {
  test.use({ locale: 'pl', viewport: { width: 390, height: 844 }, isMobile: true });
  test('the screen says where to connect Base', async ({ page }) => {
    await salon(page);
    await page.route('**' + auditBase + '/shop/integrations/base', (route) =>
      route.fulfill({ json: { connected: false } }),
    );
    await page.goto(url());
    await page.getByRole('tab', { name: DICTIONARIES.pl.shop.open, exact: true }).click();
    await openShopSettings(page);
    await button(page, 'Base').click();
    await expect(page.getByTestId('base-screen')).toContainText(DICTIONARIES.pl.shop.base.off);
    await expect(page.getByTestId('base-queue')).toHaveCount(0);
  });
});
