import { expect, test, type Page } from '@playwright/test';
import type { GiftVoucherOrder, GiftVoucherSettings } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { orderWords } from '../../mobile-business/src/voucherOrders';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

/** Gift vouchers ordered in the client app: the salon takes the money (27.12.2026). */
const url = useAuditPreview();
const orders: GiftVoucherOrder[] = [
  {
    id: 'o1',
    number: 4821,
    clientName: 'Adam Demo 1',
    amountGrosze: 20_000,
    gift: false,
    date: '2026-12-27',
    time: '12:40',
    status: 'waiting',
  },
  {
    id: 'o2',
    number: 4796,
    clientName: 'Kasia Demo 9',
    amountGrosze: 30_000,
    gift: true,
    date: '2026-12-26',
    time: '18:05',
    status: 'waiting',
  },
];
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const SHOTS = process.env.BUY_SHOTS;

type Locale = 'pl' | 'ru';
async function open(
  page: Page,
  role: 'owner' | 'staff',
  locale: Locale = 'pl',
  rights: { sellVouchers?: boolean } = {},
) {
  await installAuditSession(page, role, rights);
  await page.clock.setFixedTime(new Date('2026-12-27T12:00:00Z'));
  const till = {
    orders: [...orders],
    reads: 0,
    paid: [] as { id: string; body: unknown; key: string | undefined }[],
    /** Answers of the next payments; then the payment goes through. */
    fail: [] as { status: number; code: string }[],
  };
  await page.route('**' + auditBase + '/gift-vouchers', (r) =>
    r.fulfill({
      json: {
        vouchers: [],
        activeBalanceGrosze: 0,
        expiringSoon: { until: '2027-01-26', count: 0, balanceGrosze: 0 },
      },
    }),
  );
  await page.route('**' + auditBase + '/gift-voucher-orders', (r) => {
    till.reads++;
    return r.fulfill({ json: { currency: 'PLN', orders: till.orders } });
  });
  await page.route('**' + auditBase + '/gift-voucher-orders/*/pay', (r) => {
    const id = new URL(r.request().url()).pathname.split('/').at(-2)!;
    till.paid.push({
      id,
      body: r.request().postDataJSON(),
      key: r.request().headers()['idempotency-key'],
    });
    const fail = till.fail.shift();
    if (fail) {
      if (fail.status === 409) till.orders = till.orders.filter((x) => x.id !== id);
      return r.fulfill({
        status: fail.status,
        json: { error: { code: fail.code, message: 'x' } },
      });
    }
    const order = till.orders.find((x) => x.id === id)!;
    till.orders = till.orders.filter((x) => x.id !== id);
    return r.fulfill({ json: { ...order, status: 'paid' } });
  });
  await page.goto(url());
  const t = DICTIONARIES[locale];
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(page, t.vouchers.open).click();
  return till;
}

test.describe('in Russian, as on the approved picture', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    locale: 'ru-RU',
  });
  test('the owner takes a payment once, even after a lost answer', async ({ page }) => {
    const w = orderWords.ru;
    const till = await open(page, 'owner', 'ru');
    await expect(page.getByRole('heading', { name: 'Сертификаты ждут оплаты · 2' })).toBeVisible();
    // The owner's correction: every order says that it is a voucher.
    await expect(page.getByText(w.item, { exact: true })).toHaveCount(2);
    await expect(page.getByText('№ 4821 · сегодня, 12:40 · себе')).toBeVisible();
    await expect(page.getByText('№ 4796 · вчера, 18:05 · в подарок')).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/buy-8.png`, fullPage: true });

    await button(page, /^Принять оплату: Сертификат, Adam Demo 1, 200\s*zł$/).click();
    await expect(page.getByRole('heading', { name: w.payTitle })).toBeVisible();
    await expect(page.getByText('Adam Demo 1 · № 4821')).toBeVisible();
    const pay = button(page, /^Оплачено · 200\s*zł$/);
    await pay.click();
    await expect(page.getByText(w.chooseMethod)).toBeVisible();
    expect(till.paid).toEqual([]);
    await page.getByRole('radio', { name: 'Карта', exact: true }).click();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/buy-9.png` });
    till.fail = [{ status: 504, code: 'TIMEOUT' }];
    await pay.click();
    await expect(page.getByText(w.notConfirmed)).toBeVisible();
    await pay.click();
    await expect(page.getByRole('status')).toContainText(/Оплачено 200\s*zł\. Adam Demo 1/);
    await expect(page.getByRole('heading', { name: 'Сертификаты ждут оплаты · 1' })).toBeVisible();
    expect(till.paid.map((x) => [x.id, x.body])).toEqual([
      ['o1', { paymentMethod: 'card' }],
      ['o1', { paymentMethod: 'card' }],
    ]);
    expect(till.paid[0]!.key).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
    expect(till.paid[1]!.key).toBe(till.paid[0]!.key);
  });
});

for (const width of [320, 390])
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    const w = orderWords.pl;
    const v = DICTIONARIES.pl.vouchers;

    test('search by number, name or code; an order cancelled meanwhile is not paid', async ({
      page,
    }) => {
      const till = await open(page, 'owner');
      const take = page.getByRole('button', { name: new RegExp('^' + w.take) });
      const search = page.getByRole('textbox', { name: w.search, exact: true });
      await expect(take).toHaveCount(2);
      await expect(button(page, v.check)).toHaveCount(0);
      await search.fill('4796');
      await expect(take).toHaveCount(1);
      await search.fill('adam');
      await expect(page.getByText('Adam Demo 1')).toBeVisible();
      await expect(take).toHaveCount(1);
      // Neither a number nor a name: the code of a voucher.
      await page.route('**' + auditBase + '/gift-vouchers/code/JQXVKCDZ', (r) =>
        r.fulfill({
          json: {
            voucher: {
              id: 'v',
              code: 'JQXVKCDZ',
              status: 'active',
              amountGrosze: 5000,
              balanceGrosze: 5000,
              validUntil: null,
              soldDate: '2026-12-15',
            },
            uses: [],
          },
        }),
      );
      await search.fill('jqxv-kcdz');
      await expect(take).toHaveCount(0);
      await button(page, v.check).click();
      await expect(page.getByText(`JQXVKCDZ · ${v.statusActive}`)).toBeVisible();

      await search.fill('');
      await take.first().click();
      till.fail = [{ status: 409, code: 'VOUCHER_ORDER_CANCELLED' }];
      await page.getByRole('radio', { name: 'BLIK', exact: true }).click();
      await button(page, /^Zapłacono · 200\s*zł$/).click();
      await expect(page.getByRole('alert')).toContainText(w.wasCancelled);
      await expect(take).toHaveCount(1);
    });

    test('nothing is cut off with the text twice as large', async ({ page }) => {
      await open(page, 'owner');
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const take = page.getByRole('button', { name: new RegExp('^' + w.take) }).first();
      await expectAuditTextFits(page.getByRole('heading', { name: /czekają na zapłatę/ }));
      await expectAuditTextFits(take);
      await expectAuditTextFits(page.getByText('№ 4821 · dziś, 12:40 · dla siebie'));
      const label = page.getByText(w.sellInApp, { exact: true });
      await expectAuditTextFits(label);
      const brokenWords = await label.evaluate((el) => {
        const node = el.firstChild!;
        const range = document.createRange();
        return [...node.textContent!.matchAll(/\S+/g)]
          .filter((word) => {
            range.setStart(node, word.index);
            range.setEnd(node, word.index + word[0].length);
            return range.getClientRects().length > 1;
          })
          .map((word) => word[0]);
      });
      expect(brokenWords).toEqual([]);
      const side = () =>
        page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(await side()).toBe(0);
      await take.click();
      for (const name of ['Gotówka', 'Karta', 'BLIK'])
        await expectAuditTextFits(page.getByRole('radio', { name, exact: true }));
      await expectAuditTextFits(button(page, /^Zapłacono · 200\s*zł$/));
      expect(await side()).toBe(0);
    });

    test('a specialist with the right takes payments and sells, without lists and totals', async ({
      page,
    }) => {
      const till = await open(page, 'staff', 'pl', { sellVouchers: true });
      await expect(page.getByRole('button', { name: new RegExp('^' + w.take) })).toHaveCount(2);
      await expect(button(page, v.newTitle)).toBeVisible();
      for (const text of [v.listTitle, w.sellInApp, v.csv])
        await expect(page.getByText(text, { exact: true })).toHaveCount(0);

      // A lost answer of the sale: the same sale is sent again with the same key.
      const sales: (string | undefined)[] = [];
      await page.route('**' + auditBase + '/gift-vouchers', (r) => {
        sales.push(r.request().headers()['idempotency-key']);
        return sales.length === 1
          ? r.fulfill({ status: 504, json: { error: { code: 'TIMEOUT', message: 'x' } } })
          : r.fulfill({
              status: 201,
              json: {
                id: 's',
                code: 'EFGH5678',
                status: 'active',
                soldDate: '2026-12-01',
                amountGrosze: 7500,
                balanceGrosze: 7500,
              },
            });
      });
      await button(page, v.newTitle).click();
      await page.getByRole('textbox', { name: v.amount, exact: true }).fill('75');
      await button(page, v.sell).click();
      await expect(page.getByText(w.saleNotConfirmed)).toBeVisible();
      await button(page, v.sell).click();
      await expect(page.getByText(/EFGH5678/)).toBeVisible();
      expect(sales).toHaveLength(2);
      expect(sales[1]).toBe(sales[0]);
      expect(till.paid).toEqual([]);
    });

    test('without the right nothing changes for a specialist', async ({ page }) => {
      const till = await open(page, 'staff');
      await expect(page.getByRole('textbox', { name: v.code, exact: true })).toBeVisible();
      await expect(button(page, v.newTitle)).toHaveCount(0);
      await expect(page.getByRole('button', { name: new RegExp('^' + w.take) })).toHaveCount(0);
      expect(till.reads).toBe(0);
    });

    test('the owner turns selling on and changes the amounts', async ({ page }) => {
      const saved: GiftVoucherSettings[] = [];
      await open(page, 'owner');
      await page.route('**' + auditBase + '/gift-voucher-settings', (r) => {
        saved.push(r.request().postDataJSON());
        return r.fulfill({ json: saved.at(-1) });
      });
      const toggle = page.getByRole('switch', { name: w.sellInApp });
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(toggle).toBeChecked();
      await expect(page.getByText(`${w.amounts}: 100, 200, 300, 400`)).toBeVisible();
      await button(page, `${DICTIONARIES.pl.rights.change}: ${w.amounts}`).click();
      const amounts = page.getByRole('textbox', { name: w.amountsField });
      await amounts.fill('100, 100');
      await button(page, DICTIONARIES.pl.rights.save).click();
      await expect(amounts).toHaveAttribute('aria-invalid', 'true');
      await amounts.fill('150, 50');
      await button(page, DICTIONARIES.pl.rights.save).click();
      await expect(page.getByText(`${w.amounts}: 50, 150`)).toBeVisible();
      const rest = { enabled: true, minGrosze: 5_000, maxGrosze: 200_000 };
      expect(saved).toEqual([
        { ...rest, presetsGrosze: [10_000, 20_000, 30_000, 40_000] },
        { ...rest, presetsGrosze: [5_000, 15_000] },
      ]);
    });
  });
