import { expect, test, type Page } from '@playwright/test';
import { orderWords } from '../../shared/orderWords';
import type { Locale } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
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

interface Order {
  id: string;
  supplier: string | null;
  status: string;
  version: number;
  leadDays: number;
  reserveWeeks: number;
  updatedAt: string;
  sentAt: string | null;
  items: { productId: string; name: string; quantity: number; received: number }[];
}

async function shop(page: Page) {
  await installAuditSession(page, 'owner');
  const product = (id: string, name: string, stockQuantity: number, supplier = 'Dostawca A') => ({
    id,
    name,
    active: true,
    priceGrosze: 3995,
    stockQuantity,
    lowStockAt: null,
    effectiveLowStockAt: null,
    lowStock: false,
    purchasePriceGrosze: 1800,
    supplier,
    barcode: null,
    inSalonShop: true,
    inMarketplace: false,
    catalogProductId: null,
  });
  const products = [
    product('paste', 'Pasta matowa', 33),
    product('oil', 'Olejek do brody', 8),
    product('powder', 'Puder do włosów', 3),
    product('soap', 'Mydło', 40),
    product('comb', 'Grzebień', 0, 'Dostawca B'),
  ];
  const names = new Map(products.map((x) => [x.id, x.name]));
  const first: Order = {
    id: 'sent-1',
    supplier: 'Dostawca A',
    status: 'sent',
    version: 2,
    leadDays: 7,
    reserveWeeks: 4,
    updatedAt: '2027-01-05T10:00:00.000Z',
    sentAt: '2027-01-05T10:00:00.000Z',
    items: [{ productId: 'powder', name: 'Puder do włosów', quantity: 12, received: 0 }],
  };
  const book = {
    orders: [first] as Order[],
    packs: [{ productId: 'paste', packSize: 12 }],
    terms: [{ supplier: 'Dostawca A', leadDays: 7, reserveWeeks: 4 }],
  };
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  const base = '**' + auditBase;
  await page.route(base + '/products', (route) =>
    route.fulfill({
      json: {
        products,
        sold30Days: [
          { productId: 'paste', quantity: 30 },
          { productId: 'oil', quantity: 22 },
          { productId: 'powder', quantity: 10 },
        ],
        inWork30Days: [{ productId: 'paste', quantity: 8 }],
        reserved: [{ productId: 'paste', quantity: 6 }],
      },
    }),
  );
  const state = { conflict: false };
  await page.route(base + '/stock-orders**', (route) => route.fulfill({ json: book }));
  await page.route(base + '/stock-orders/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/stock-orders/')[1]!;
    const body = route.request().postDataJSON();
    sent.push({ path, body });
    if (state.conflict) {
      state.conflict = false;
      return route.fulfill({
        status: 409,
        json: { error: { code: 'STOCK_ORDER_CHANGED', message: 'changed' } },
      });
    }
    if (path === 'draft') {
      const old = book.orders.find((x) => x.status === 'draft');
      const draft: Order = {
        ...first,
        ...body,
        id: 'draft-1',
        status: 'draft',
        version: (old?.version ?? 0) + 1,
        sentAt: null,
        items: body.items.map((x: { productId: string; quantity: number }) => ({
          ...x,
          name: names.get(x.productId),
          received: 0,
        })),
      };
      book.orders = [draft, ...book.orders.filter((x) => x.status === 'sent')];
    } else {
      const [id, what] = path.split('/');
      book.orders = book.orders.flatMap((x) =>
        x.id !== id
          ? [x]
          : what === 'close'
            ? []
            : [{ ...x, status: 'sent', sentAt: '2027-01-12T10:00:00.000Z' }],
      );
    }
    return route.fulfill({ json: book });
  });
  await page.route(base + '/products/delivery', (route) => {
    const body = route.request().postDataJSON();
    sent.push({ path: 'delivery', body });
    const pieces = body.items.reduce((n: number, x: { quantity: number }) => n + x.quantity, 0);
    return route.fulfill({
      json: { list: products, pieces, products: body.items.length },
    });
  });
  return { sent, state };
}

async function open(page: Page, locale: Locale) {
  const t = DICTIONARIES[locale];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    const copied = window as unknown as { copied: string };
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => void (copied.copied = text) },
    });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await openStock(page);
  await button(page, t.products.toOrderFilter).click();
  return t;
}

for (const [locale, width, colorScheme] of [
  ['pl', 390, 'light'],
  ['de', 390, 'dark'],
  ['el', 320, 'light'],
] as const)
  test.describe(`${locale} ${width}px ${colorScheme}`, () => {
    test.use({ locale, viewport: { width, height: 844 }, isMobile: true, colorScheme });
    test(`the order says why, is saved, marked as sent and received`, async ({ page }) => {
      const { sent } = await shop(page);
      const t = await open(page, locale);
      const p = t.products;
      const w = orderWords[locale];
      const card = page.getByTestId('order-card');
      const value = (id: string) => card.getByTestId(`order-${id}-value`);
      const pieces = (n: number) => fill(p.orderPieces, { n: String(n) });

      await expect(value('paste')).toHaveText(pieces(24));
      await expect(value('oil')).toHaveText(pieces(18));
      await expect(value('powder')).toHaveText('0');
      await expect(card.getByTestId('order-powder')).toContainText(w.enough);
      await expect(card.getByText('Mydło', { exact: true })).toHaveCount(0);
      await card.getByTestId('order-paste').click();
      const why = card.getByTestId('order-why-paste');
      await expect(why).toContainText(fill(w.why, { n: '24' }));
      if (locale === 'pl')
        await expect(why).toContainText(
          '45 szt. na 5 tyg. (dostawa 7 dni i zapas 4 tyg.) − 27 wolnych = 18. Karton ma 12 szt.',
        );
      await expectAuditTextFits(page.getByTestId('order-card'));
      if (shots && locale !== 'el') {
        await card.evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await page.screenshot({ path: `${shots}/n75-order-${locale}.png` });
      }

      // One number is chosen by hand; the wrong one cannot be saved.
      const quantity = why.getByRole('textbox', { name: `${w.quantity} — Pasta matowa` });
      await quantity.fill('x');
      await expect(button(page, w.save)).toBeDisabled();
      await quantity.fill('36');
      await expect(why).toContainText(fill(w.suggest, { n: '24' }));
      await button(page, w.save).click();
      await expect(card.getByText(w.saved)).toBeVisible();
      expect(sent.at(-1)).toMatchObject({
        path: 'draft',
        body: {
          version: null,
          supplier: 'Dostawca A',
          leadDays: 7,
          reserveWeeks: 4,
          items: [
            { productId: 'paste', quantity: 36 },
            { productId: 'oil', quantity: 18 },
          ],
        },
      });
      await button(page, w.share).click();
      await expect(card.getByText(p.orderCopied)).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(
        `${p.orderTitle} — Dostawca A:\n- Pasta matowa — ${pieces(36)}\n- Olejek do brody — ${pieces(18)}`,
      );

      // Sharing marks nothing: a person says it was sent.
      await expect(card.getByTestId('order-sent')).toHaveCount(1);
      await button(page, w.send).click();
      await expect(card.getByTestId('order-sent')).toHaveCount(2);
      expect(sent.at(-1)).toEqual({ path: 'draft-1/sent', body: { version: 2 } });
      if (shots && locale !== 'el') {
        await card.getByTestId('order-sent').first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${shots}/n75-sent-${locale}.png` });
      }

      // The order came without two pieces.
      await card.getByTestId('order-sent').first().getByRole('button', { name: w.receive }).click();
      const delivery = page.getByTestId('delivery');
      const came = (name: string) =>
        delivery.getByRole('textbox', { name: fill(p.deliveryCame, { name }) });
      await expect(came('Pasta matowa')).toHaveValue('36');
      await expect(came('Mydło')).toHaveCount(0);
      await came('Olejek do brody').fill('16');
      await expect(delivery.getByText(fill(w.missing, { n: '2' }), { exact: true })).toBeVisible();
      await expect(delivery.getByTestId('delivery-missing')).toHaveText(fill(w.stays, { n: '2' }));
      await expectAuditTextFits(delivery);
      if (shots && locale !== 'el') {
        await delivery.evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await page.screenshot({ path: `${shots}/n75-delivery-${locale}.png` });
      }
      await button(page, fill(p.deliverySave, { n: '52' })).click();
      await expect(page.getByTestId('delivery-done')).toBeVisible();
      expect(sent.at(-1)).toEqual({
        path: 'delivery',
        body: {
          supplier: 'Dostawca A',
          orderId: 'draft-1',
          items: [
            { productId: 'paste', quantity: 36 },
            { productId: 'oil', quantity: 16 },
          ],
        },
      });
    });
  });

test.use({ locale: 'pl', viewport: { width: 390, height: 844 }, isMobile: true });
test('somebody else changed the order: theirs is shown, nothing is overwritten', async ({
  page,
}) => {
  const { sent, state } = await shop(page);
  await open(page, 'pl');
  const w = orderWords.pl;
  const card = page.getByTestId('order-card');
  await card.getByRole('button', { name: 'Dostawca B · 1' }).click();
  await expect(card.getByTestId('order-comb-value')).toHaveText('1 szt.');
  await card.getByTestId('order-comb').click();
  await card.getByRole('textbox', { name: `${w.quantity} — Grzebień` }).fill('7');
  state.conflict = true;
  await button(page, w.save).click();
  await expect(card.getByText(w.changed)).toBeVisible();
  await expect(card.getByTestId('order-comb-value')).toHaveText('1 szt.');
  // The rest of an order is closed only after a question.
  await card.getByRole('button', { name: 'Dostawca A · 2' }).click();
  await button(page, w.rest).click();
  await expect(card.getByText(w.restAsk)).toBeVisible();
  expect(sent).toHaveLength(1);
  await button(page, w.rest).click();
  await expect(card.getByTestId('order-sent')).toHaveCount(0);
  expect(sent.at(-1)).toMatchObject({ path: 'sent-1/close' });
  // Nothing is on the way any more: the powder has to be ordered.
  await expect(card.getByTestId('order-powder-value')).toHaveText('9 szt.');
});
