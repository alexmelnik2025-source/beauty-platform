import { expect, test, type Page } from '@playwright/test';
import type { ClientVoucher, ClientVoucherOrder } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { buyWords } from '../../mobile-client/src/screens/voucher/buyWords';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { expectAuditTextFits } from './audit-business';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

/** A client orders a gift voucher in the app and pays for it at the salon (27.12.2026). */
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const offer = {
  presetsGrosze: [10_000, 20_000, 30_000, 40_000],
  minGrosze: 5_000,
  maxGrosze: 200_000,
  validMonths: 12,
};
const salon = { name: 'GESTALT BARBERSHOP', city: 'Warszawa', currency: 'PLN', offer };
const salons = [
  { ...salon, slug: 'gestalt', rating: 4.9, visited: true },
  { ...salon, slug: 'ani', name: 'Studio Ani', rating: null, visited: false },
];
const order: ClientVoucherOrder = {
  id: 'o1',
  salonName: salon.name,
  number: 4821,
  amountGrosze: 20_000,
  currency: 'PLN',
  gift: null,
  status: 'waiting',
  createdDate: '2026-12-27',
  expiresDate: '2027-01-10',
};
const bought: ClientVoucher = {
  id: 'v1',
  salonName: salon.name,
  code: 'JQXVKCDZ',
  amountGrosze: 20_000,
  balanceGrosze: 20_000,
  currency: 'PLN',
  validUntil: '2027-12-27',
  status: 'active',
  soldDate: '2026-12-27',
  orderId: 'o1',
  gift: null,
  canGive: false,
  uses: [],
};

interface Till {
  orders: ClientVoucherOrder[];
  vouchers: ClientVoucher[];
  /** What the app sent, with its Idempotency-Key. */
  sent: { body: { amountGrosze: number; gift?: unknown }; key: string | undefined }[];
  /** Answers of the next orders; then the order is made. */
  fail: number[];
}
async function mock(page: Page, locale: keyof typeof buyWords): Promise<Till> {
  const till: Till = { orders: [], vouchers: [], sent: [], fail: [] };
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await mockBookingAccount(page, locale);
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { email: 'adam@example.com', name: 'Adam Demo', phone: null } }),
  );
  await page.route('**/v1/client/gift-vouchers', (r) =>
    r.fulfill({ json: { items: till.vouchers, orders: till.orders } }),
  );
  await page.route('**/v1/client/gift-voucher-salons', (r) =>
    r.fulfill({ json: { items: salons } }),
  );
  await page.route('**/v1/client/gift-voucher-orders', (r) => {
    const request = r.request();
    const body = request.postDataJSON();
    till.sent.push({ body, key: request.headers()['idempotency-key'] });
    const status = till.fail.shift();
    if (status)
      return r.fulfill({ status, json: { error: { code: 'VOUCHER_ORDERS_LIMIT', message: '' } } });
    const made = { ...order, amountGrosze: body.amountGrosze, gift: body.gift ?? null };
    till.orders = [made];
    return r.fulfill({ status: 201, json: made });
  });
  await page.route('**/v1/client/gift-voucher-orders/o1/cancel', (r) => {
    till.orders = [];
    return r.fulfill({ json: { ...order, status: 'cancelled' } });
  });
  await page.route('**/v1/public/locations/gestalt', (r) =>
    r.fulfill({
      json: {
        slug: 'gestalt',
        name: salon.name,
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        addressLine: 'ul. Łopuszańska 57/U1',
        city: 'Warszawa',
        languages: ['pl'],
        photos: [],
        categories: [],
        openingHours: [],
        voucherOffer: offer,
        services: [
          {
            id: 's1',
            name: locale === 'ru' ? 'Мужская стрижка' : 'Strzyżenie męskie',
            durationMinutes: 60,
            priceGrosze: 16_000,
            staffIds: ['i'],
          },
        ],
        staff: [
          {
            id: 'i',
            displayName: 'Ilian',
            serviceIds: ['s1'],
            languages: [],
            specialties: [],
            prices: [],
          },
        ],
      },
    }),
  );
  await page.route('**/v1/public/locations/gestalt/reviews*', (r) =>
    r.fulfill({
      json: {
        enabled: true,
        count: 0,
        average: null,
        items: [],
        staff: [],
        stars: [0, 0, 0, 0, 0],
        nextBefore: null,
      },
    }),
  );
  return till;
}
/** The salon takes the money: the order is gone and the voucher is in the wallet. */
function pay(till: Till) {
  const paid = till.orders[0]!;
  till.orders = [];
  till.vouchers = [
    { ...bought, amountGrosze: paid.amountGrosze, gift: paid.gift, canGive: paid.gift !== null },
  ];
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const amountButton = (page: Page, amount: number) =>
  page.getByRole('button', { name: new RegExp(`^${amount}\\s*zł$`) });
const strip = (page: Page, w: { gift: string }) =>
  page.getByRole('button', { name: new RegExp('^' + w.gift) });
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
async function fits(page: Page) {
  await noSideScroll(page);
  for (const name of await page.getByRole('button').all())
    if (await name.isVisible()) await expectAuditTextFits(name);
}
async function openWallet(page: Page, locale: keyof typeof buyWords) {
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: DICTIONARIES[locale].bonuses.tab, exact: true }).click();
  await page.getByRole('tab', { name: walletWords[locale].vouchers, exact: true }).click();
}

const SHOTS = process.env.BUY_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

test.describe('from the salon page, as on the approved pictures', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    locale: 'ru-RU',
  });
  test('a gift: amount, card, order, no code until paid, then the card to send', async ({
    page,
  }) => {
    const w = buyWords.ru;
    await page.addInitScript(() => {
      const shared: unknown[] = [];
      Object.assign(window, { shared });
      Object.defineProperty(navigator, 'share', {
        value: async (data: unknown) => void shared.push(data),
      });
    });
    const till = await mock(page, 'ru');
    await page.goto(app.url + '/ru/b/gestalt');
    await expect(strip(page, w)).toBeVisible();
    await strip(page, w).scrollIntoViewIfNeeded();
    await shot(page, 'buy-1');
    await strip(page, w).click();

    await expect(amountButton(page, 200)).toHaveAttribute('aria-pressed', 'true');
    await button(page, w.asGift).click();
    await shot(page, 'buy-2');
    await button(page, w.next).click();
    await button(page, w.next).click();
    await expect(page.getByText(w.needTo)).toBeVisible();
    await page.getByRole('textbox', { name: w.to, exact: true }).fill('Kasia');
    await page.getByRole('textbox', { name: w.wish, exact: true }).fill('С днём рождения!');
    await expect(page.getByRole('textbox', { name: w.from, exact: true })).toHaveValue('Adam');
    await shot(page, 'buy-3');
    await button(page, w.next).click();
    await expect(page.getByText(w.inSalon, { exact: true })).toBeVisible();
    // No online payment exists, so nothing hints at one.
    await expect(page.getByRole('radio')).toHaveCount(0);
    await shot(page, 'buy-4');
    await page.getByRole('button', { name: /^Оформить · 200\s*zł$/ }).click();

    await expect(page.getByRole('heading', { name: w.waiting, exact: true })).toBeVisible();
    await expect(page.getByLabel('4 8 2 1', { exact: true })).toHaveText('4821');
    await expect(page.getByText('10.01.2027')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('JQXV');
    await expect(button(page, w.send)).toHaveCount(0);
    await shot(page, 'buy-5');
    expect(till.sent).toHaveLength(1);
    expect(till.sent[0]!.body).toEqual({
      slug: 'gestalt',
      amountGrosze: 20_000,
      gift: { to: 'Kasia', message: 'С днём рождения!', from: 'Adam' },
    });

    pay(till);
    // The screen the client holds at the till changes by itself.
    await expect(page.getByRole('heading', { name: w.ready, exact: true })).toBeVisible({
      timeout: 12_000,
    });
    await expect(page.getByText('JQXV KCDZ')).toBeVisible();
    await shot(page, 'buy-6');
    await button(page, w.send).click();
    const shared = await page.evaluate(
      () => (window as unknown as { shared: { text: string; url?: string }[] }).shared,
    );
    expect(shared).toHaveLength(1);
    expect(shared[0]!.text).toContain('JQXV KCDZ');
    expect(shared[0]!.url).toBeUndefined();
  });
});

for (const width of [320, 390])
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    const w = buyWords.pl;

    test('from the wallet: only known salons, an own amount, one order after a lost answer', async ({
      page,
    }) => {
      const till = await mock(page, 'pl');
      await openWallet(page, 'pl');
      await button(page, w.buy).click();
      await expect(page.getByRole('group', { name: w.visited })).toContainText(salon.name);
      await expect(page.getByRole('group', { name: w.favorites })).toContainText('Studio Ani');
      await page.getByRole('button', { name: new RegExp('^' + salon.name) }).click();
      const own = page.getByRole('textbox', { name: w.otherAmount });
      await own.fill('49');
      await button(page, w.next).click();
      await expect(own).toHaveAttribute('aria-invalid', 'true');
      await own.fill('250');
      await button(page, w.next).click();
      const submit = page.getByRole('button', { name: /^Zamów · 250\s*zł$/ });

      await page.route('**/v1/client/gift-voucher-orders', (r) => r.abort('connectionreset'), {
        times: 1,
      });
      await submit.click();
      await expect(page.getByRole('alert')).toBeVisible();
      till.fail = [409];
      await submit.click();
      await expect(page.getByText(w.limit)).toBeVisible();
      await submit.click();
      await expect(page.getByRole('heading', { name: w.waiting, exact: true })).toBeVisible();
      expect(till.sent.map((x) => x.body.amountGrosze)).toEqual([25_000, 25_000]);
      expect(till.sent[0]!.key).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
      expect(till.sent[1]!.key).toBe(till.sent[0]!.key);

      await button(page, w.cancel).click();
      await button(page, w.cancelNo).click();
      expect(till.orders).toHaveLength(1);
      await button(page, w.cancel).click();
      await button(page, w.cancelYes).click();
      await expect(button(page, w.buy)).toBeVisible();
      await expect(page.getByText(w.waiting)).toHaveCount(0);
    });

    for (const locale of ['pl', 'ru'] as const)
      test(`nothing is cut off with the text twice as large, ${locale}`, async ({ page }) => {
        const words = buyWords[locale];
        const till = await mock(page, locale);
        await openWallet(page, locale);
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        await fits(page);
        await button(page, words.buy).click();
        await expect(page.getByRole('group', { name: words.visited })).toBeVisible();
        await fits(page);
        await page.getByRole('button', { name: new RegExp('^' + salon.name) }).click();
        await button(page, words.asGift).click();
        await fits(page);
        await button(page, words.next).click();
        await page.getByRole('textbox', { name: words.to, exact: true }).fill('Kasia');
        await fits(page);
        await button(page, words.next).click();
        await fits(page);
        await expectAuditTextFits(page.getByText(words.inSalonHint));
        await page.getByRole('button', { name: /· 200\s*zł$/ }).click();
        await expect(page.getByRole('heading', { name: words.waiting, exact: true })).toBeVisible();
        await expectAuditTextFits(page.getByLabel('4 8 2 1', { exact: true }));
        await fits(page);
        pay(till);
        const ready = page.getByRole('heading', { name: words.ready, exact: true });
        await expect(ready).toBeVisible({ timeout: 12_000 });
        await expectAuditTextFits(ready);
        const box = (await ready.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        await fits(page);
      });
  });

test.describe('the wallet', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    locale: 'ru-RU',
  });
  test('shows what waits next to the vouchers', async ({ page }) => {
    const till = await mock(page, 'ru');
    till.orders = [order];
    till.vouchers = [{ ...bought, id: 'v0', orderId: null, code: 'ABCD2X9K' }];
    await openWallet(page, 'ru');
    await expect(page.getByText(buyWords.ru.waitingHint)).toBeVisible();
    await expect(button(page, buyWords.ru.buy)).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/buy-7.png`, fullPage: true });
    await page
      .getByRole('button', { name: /4821|ждёт оплаты/i })
      .first()
      .click();
    await expect(page.getByLabel('4 8 2 1', { exact: true })).toBeVisible();
  });
});
