import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import {
  createSalon,
  emailCode,
  fillSalon,
  foreignWords,
  problemsAtWidths,
  tabTo,
  TOP_PRICE,
  WEB_LOCALES,
  type WebSalon,
} from './web-salon';

/** J081: the salon's products on its page, an order with a courier and the order's own page. */
let salon: WebSalon;
const LONG = 'Balm' + 'x'.repeat(76);
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  await fillSalon(salon);
  await salon.patch(salon.base, {
    version: 1,
    shopFulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 1250,
    freeShippingFromGrosze: TOP_PRICE,
  });
  const product = (name: string, priceGrosze: number, extra = {}) =>
    salon.post(`${salon.base}/products`, { name, priceGrosze, inSalonShop: true, ...extra });
  await product(LONG, TOP_PRICE, { stockQuantity: 5 });
  await product('Free sample', 0, { stockQuantity: 5 });
  await product('Sold out wax', 3_500, { stockQuantity: 0 });
  await product('Back office gel', 3_500, { inSalonShop: false });
});
test.beforeEach(({ page }) => page.setExtraHTTPHeaders(freshAddress()));

test('J081: an order by courier with the keyboard, then its page in every state', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 320, height: 740 });
  const email = `j081-${randomUUID()}@example.com`;
  await page.goto(`/pl/b/${salon.slug}`);
  const shop = page.getByTestId('salon-products');
  const press = async (name: string | RegExp) => {
    await tabTo(page, shop.getByRole('button', { name, exact: typeof name === 'string' }), 80);
    await page.keyboard.press('Enter');
  };
  await press(/^Produkty/);
  await expect(shop.getByText('Back office gel')).toHaveCount(0);
  await press(/^Sold out wax/);
  await expect(shop.getByRole('button', { name: 'Kup z dostawą' })).toBeDisabled();
  await press(new RegExp('^' + LONG));
  await press('Kup z dostawą');
  await expect(shop.getByLabel('Imię i nazwisko')).toBeVisible();
  // Every message of the form at once.
  await press('Wyślij kod');
  await expect(shop.locator('.field-error').first()).toBeVisible();
  expect(await problemsAtWidths(page, 'j081-pl-form')).toEqual([]);
  await page.setViewportSize({ width: 320, height: 740 });
  for (const [label, text] of [
    ['Imię i nazwisko', 'Anna Maria'],
    ['Telefon', '600100400'],
    ['E-mail', email],
    [/^Ulica/, 'x'.repeat(200)],
    [/^Kod pocztowy/, '00-001'],
    ['Miejscowość', 'y'.repeat(100)],
  ] as const) {
    await tabTo(page, shop.getByLabel(label), 80);
    await page.keyboard.type(text);
  }
  await page.keyboard.press('Enter');
  const code = shop.getByLabel(/^Kod z/);
  await expect(code).toBeVisible();
  await tabTo(page, code, 80);
  await page.keyboard.type(await emailCode(email, /[Kk]od/));
  const [answer] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/orders')),
    page.keyboard.press('Enter'),
  ]);
  expect(answer.status()).toBe(201);
  const order = (await answer.json()) as { id: string; totalGrosze: number };
  // Free delivery from this very price.
  expect(order.totalGrosze).toBe(TOP_PRICE);
  await expect(shop.getByRole('status')).toContainText(LONG);
  expect(await problemsAtWidths(page, 'j081-pl-done')).toEqual([]);

  const mail = await waitForEmail(email, /^Nowe zamówienie/);
  const token = /\/orders\/([^\s?&]+)/.exec(mail.text)![1]!;
  const broken: string[] = [];
  const status = (data: object) =>
    salon.post(`${salon.base}/shop/orders/${order.id}/status`, data, request);
  for (const [state, change] of [
    ['new', null],
    ['accepted', { status: 'accepted' }],
    ['shipped', { status: 'shipped', carrier: 'other', trackingNumber: '9'.repeat(100) }],
    ['delivered', { status: 'delivered' }],
  ] as const) {
    if (change) await status(change);
    for (const locale of WEB_LOCALES) {
      await page.goto(`/${locale}/order/${token}`);
      await expect(page.locator('.summary h2')).toBeVisible();
      const label = `j081-${locale}-order-${state}`;
      broken.push(...(await problemsAtWidths(page, label)));
      broken.push(...(await foreignWords(page, locale)).map((word) => `${label}: "${word}"`));
    }
  }
  expect(broken).toEqual([]);
});

test('J081: a free product put aside for the visit is there on the visit page', async ({
  page,
}) => {
  const email = `j081-${randomUUID()}@example.com`;
  await page.goto(`/pl/b/${salon.slug}`);
  const shop = page.getByTestId('salon-products');
  await shop.getByRole('button', { name: /^Produkty/ }).click();
  await shop.getByRole('button', { name: /^Free sample/ }).click();
  await shop.getByRole('article').getByRole('button').first().click();
  await page.getByRole('button', { name: /^Free consultation/ }).click();
  await page.getByRole('button', { name: /^Anna/ }).click();
  await page.locator('.day-strip button').nth(2).click();
  await page.locator('.times button').first().click();
  await page.getByLabel('Imię i nazwisko').fill('Anna Maria');
  await page.getByLabel('Telefon').fill('+48600100401');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel(/Akceptuję regulamin/).check();
  expect(await problemsAtWidths(page, 'j081-pl-bring')).toEqual([]);
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  await page.getByLabel('Kod z e-maila').fill(await emailCode(email, /Kod potwierdzenia/));
  await page.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(page.getByText('Do zobaczenia!')).toBeVisible();
  await expect(page.getByText('Czeka w salonie — zapłacisz przy wizycie')).toBeVisible();
  await page.getByRole('link', { name: 'Zmień lub odwołaj wizytę' }).click();
  await expect(page.getByTestId('visit-products').getByRole('listitem')).toContainText(
    'Free sample',
  );
  expect(await problemsAtWidths(page, 'j081-pl-visit')).toEqual([]);
});
