import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import type { GiftVoucherList } from '../../mobile-business/src/api';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { waitForEmail } from './mailpit';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use) => {
    await use({ ...extraHTTPHeaders, ...freshAddress() });
  },
});

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function setup(request: APIRequestContext, page: Page) {
  const salon = await createRoleSalon(request);
  const { accessToken, refreshToken } = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + accessToken };
  const [location] = await json<{ id: string; slug: string; version: number }[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    refreshToken,
  );
  const list = () => request.get(base + '/gift-vouchers', { headers }).then(json<GiftVoucherList>);
  return { base, headers, location: location!, list };
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

async function open(page: Page) {
  await page.goto(preview());
  await openBusinessMenu(page, 'Karty podarunkowe');
  const heading = page.getByRole('heading', { name: 'Karty podarunkowe', exact: true });
  await expect(heading).toBeVisible();
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(before * 2, 1);
  await expectAuditTextFits(heading);
}

test('sell without optional details, spend the full balance, undo and cancel', async ({
  page,
  request,
}) => {
  const { list } = await setup(request, page);
  await open(page);
  await expect(page.getByText('Nie sprzedano jeszcze żadnej karty podarunkowej.')).toBeVisible();
  await button(page, '+ Sprzedaj kartę podarunkową').click();
  await page.getByLabel('Kwota karty podarunkowej').fill('120,05');
  const sell = button(page, 'Sprzedaj kartę podarunkową');
  await expectAuditTextFits(sell);
  await sell.click();
  const receipt = page.getByText(
    /Karta podarunkowa sprzedana\. Kod do wpisania na karcie: [A-Z0-9]{8}/,
  );
  await expect(receipt).toBeVisible();
  const { vouchers } = await list();
  expect(vouchers).toHaveLength(1);
  const code = vouchers[0]!.code;
  await expect(receipt).toContainText(code);
  await page.getByLabel('Kod karty podarunkowej').fill(code.toLowerCase());
  await button(page, 'Sprawdź').click();
  await page.getByLabel('Kwota do zapłaty kartą podarunkową').fill('120,05');
  await button(page, 'Zapłać kartą podarunkową').click();
  await expect(
    page.getByText(/Zapłacono kartą podarunkową 120,05\s*zł\. Zostało 0,00\s*zł/),
  ).toBeVisible();
  expect((await list()).activeBalanceGrosze).toBe(0);
  await button(page, /^Cofnij płatność 120,05/).click();
  await button(page, 'Tak, cofnij').click();
  await expect(
    page.getByText(/cofnięta — na karcie podarunkowej zostało 120,05\s*zł/),
  ).toBeVisible();
  expect((await list()).activeBalanceGrosze).toBe(12005);
  const cancel = button(page, 'Anuluj kartę podarunkową ' + code);
  await expectAuditTextFits(cancel);
  await cancel.click();
  await button(page, 'Tak, anuluj').click();
  await expect(page.getByText('Karta podarunkowa ' + code + ' anulowana.')).toBeVisible();
  await expect(button(page, 'Zapłać kartą podarunkową')).toHaveCount(0);
  expect(await list()).toMatchObject({
    activeBalanceGrosze: 0,
    vouchers: [{ code, status: 'cancelled' }],
  });
});

test('accept a gift order and refuse a second order cancelled by the buyer', async ({
  page,
  request,
}) => {
  const { base, headers, location, list } = await setup(request, page);
  await expect(
    await request.patch(base, {
      headers,
      data: {
        version: location.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji studia J016.',
        privacyPolicy: 'Administratorem danych jest studio J016.',
      },
    }),
  ).toBeOK();
  await expect(
    await request.put(base + '/gift-voucher-settings', {
      headers,
      data: { enabled: true, presetsGrosze: [20000], minGrosze: 100, maxGrosze: 10000000 },
    }),
  ).toBeOK();
  const email = 'j016-' + randomUUID() + '@example.com';
  await expect(
    await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
  const { token } = await json<{ token: string }>(
    await request.post('/v1/client/auth/verify', {
      data: { email, code: /\b\d{6}\b/.exec(mail.text)![0], clientType: 'mobile' },
    }),
  );
  const client = { Authorization: 'Bearer ' + token };
  const orders = '/v1/client/gift-voucher-orders';
  const buyerName = 'Anna ' + 'K'.repeat(75);
  const order = (amountGrosze: number, gift?: { to: string }) =>
    request
      .post(orders, {
        headers: client,
        data: { slug: location.slug, buyerName, amountGrosze, gift },
      })
      .then(json<{ id: string; number: number }>);
  const gift = await order(20000, { to: 'Ola' });
  const other = await order(100);
  await open(page);
  await expect(page.getByRole('heading', { name: /czekają na zapłatę · 2/ })).toBeVisible();
  await expect(page.getByText('№ ' + gift.number + ' ·', { exact: false })).toBeVisible();
  const take = button(page, /^Przyjmij zapłatę: .*200\s*zł$/);
  await expectAuditTextFits(take);
  await take.click();
  await expect(page.getByText(buyerName + ' · № ' + gift.number)).toBeVisible();
  await page.getByRole('radio', { name: 'BLIK', exact: true }).click();
  await button(page, /^Zapłacono · 200\s*zł$/).click();
  await expect(page.getByRole('status')).toContainText(/200\s*zł/);
  await expect(page.getByRole('heading', { name: /czekają na zapłatę · 1/ })).toBeVisible();
  await button(page, /^Przyjmij zapłatę: .*1\s*zł$/).click();
  await expect(
    await request.post(orders + '/' + other.id + '/cancel', { headers: client }),
  ).toBeOK();
  await page.getByRole('radio', { name: 'Gotówka', exact: true }).click();
  await button(page, /^Zapłacono · 1\s*zł$/).click();
  await expect(page.getByRole('alert')).toContainText(
    'Klient anulował to zamówienie. Nie bierz pieniędzy.',
  );
  await expect(button(page, /^Przyjmij zapłatę/)).toHaveCount(0);
  expect(await list()).toMatchObject({
    activeBalanceGrosze: 20000,
    vouchers: [{ balanceGrosze: 20000, paymentMethod: 'blik', status: 'active' }],
  });
});

test('cancel one maximum-value voucher from a million-zloty balance', async ({ page, request }) => {
  const { base, headers, list } = await setup(request, page);
  // A single card is capped at 100,000 PLN.
  const recipient = 'A'.repeat(80);
  const issue = (recipient?: string) =>
    request
      .post(base + '/gift-vouchers', { headers, data: { amountGrosze: 10000000, recipient } })
      .then(json<{ code: string }>);
  const { code } = await issue(recipient);
  for (let i = 1; i < 10; i++) await issue();
  await open(page);
  await expectAuditTextFits(
    page.getByText(/Do wykorzystania na ważnych kartach podarunkowych: 1\s*000\s*000,00\s*zł/),
  );
  await expectAuditTextFits(page.getByText('Dla: ' + recipient));
  await button(page, 'Anuluj kartę podarunkową ' + code).click();
  await button(page, 'Tak, anuluj').click();
  await expect(
    page.getByText(/Do wykorzystania na ważnych kartach podarunkowych: 900\s*000,00\s*zł/),
  ).toBeVisible();
  expect((await list()).activeBalanceGrosze).toBe(90000000);
});
