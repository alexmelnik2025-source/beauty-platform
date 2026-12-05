import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { formatPrice } from '../lib/time';
import { freshAddress } from './addresses';
import { listTo, textOf, waitForEmail } from './mailpit';

const slug = 'gestalt-barbershop-demo';
const ownerEmail = slug + '@example.invalid';
const money = (amount: number) => formatPrice(amount, 'PLN', 'pl-PL');
const shot = (page: Page, step: string) =>
  page.screenshot({ path: 'e2e/screenshots/owner-c1-' + step + '.png' });

test('C1: GESTALT courier checkout, fulfilment, notifications and cancellation', async ({
  page: owner,
  browser,
}) => {
  test.setTimeout(180_000);
  execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--offline']);
  await owner.setExtraHTTPHeaders(freshAddress());
  await expect(await owner.request.post('/v1/auth/code', { data: { email: ownerEmail } })).toBeOK();
  const loginMail = await waitForEmail(ownerEmail, /Kod logowania do aplikacji salonu/);
  const login = await owner.request.post('/v1/auth/code/verify', {
    data: { email: ownerEmail, code: /Kod: (\d{6})/.exec(loginMail.text)![1] },
  });
  await expect(login).toBeOK();
  const headers = { Authorization: 'Bearer ' + (await login.json()).accessToken };
  const locationsReady = owner.waitForResponse((r) => r.url().endsWith('/locations') && r.ok());
  await owner.goto('/pl/app/shop');
  const locations = await locationsReady;
  const location = (await locations.json()).find((l: { slug: string }) => l.slug === slug);
  const productsUrl = locations.url() + '/' + location.id + '/products';
  const shop = owner.getByRole('navigation', { name: 'Mój sklep' });
  await expect(shop).toBeVisible();
  await shot(owner, '01-shop');
  await shop.getByRole('link', { name: 'Ustawienia sklepu' }).click();
  const form = owner.getByRole('form', { name: 'Wysyłka' });
  const enable = form.getByLabel('Wysyłaj produkty kurierem (płatność przy odbiorze)');
  await enable.check();
  await form.getByLabel(/Cena dostawy/).fill('15');
  await form.getByLabel(/Darmowa dostawa od/).fill('200');
  await shot(owner, '02-shipping-settings');
  await form.getByRole('button', { name: 'Zapisz' }).click();
  await expect(form.getByRole('status')).toHaveText('Zapisano');
  await owner.reload();
  await expect(enable).toBeChecked();
  await expect(form.getByLabel(/Cena dostawy/)).toHaveValue('15');
  await expect(form.getByLabel(/Darmowa dostawa od/)).toHaveValue('200');
  await shot(owner, '03-saved');

  const client = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  const inbox = await browser.newPage();
  const run = randomUUID().slice(0, 8);
  const mailpit = process.env.MAILPIT_URL ?? 'http://localhost:8025';
  async function showMail(email: string, subject: string, contains: string, step: string) {
    // The salon receives all orders at one address. Match this order even on repeated runs.
    let id = '';
    await expect
      .poll(
        async () => {
          for (const msg of await listTo(email)) {
            if (msg.Subject === subject && (await textOf(msg.ID)).includes(contains)) {
              id = msg.ID;
              return true;
            }
          }
          return false;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    await inbox.goto(mailpit + '/view/' + id + '.txt');
    await expect(inbox.locator('body')).toContainText(contains);
    await shot(inbox, step);
  }

  for (const [kind, price, fee] of [
    ['paid', 4500, 1500],
    ['free', 20000, 0],
  ] as const) {
    const product = 'Zestaw C1 ' + kind + ' ' + run;
    const name = 'Anna C1 ' + kind + ' ' + run;
    const email = 'c1-' + kind + '-' + run + '@example.invalid';
    await expect(
      await owner.request.post(productsUrl, {
        headers,
        data: {
          name: product,
          priceGrosze: price,
          stockQuantity: 1,
          inSalonShop: true,
        },
      }),
    ).toBeOK();
    async function stock(quantity: number, step: string) {
      await shop.getByRole('link', { name: 'Produkty', exact: true }).click();
      await expect(owner).toHaveURL(/\/app\/shop$/);
      await owner.reload();
      await owner.getByTestId('products-search').fill(product);
      await owner.getByRole('button', { name: 'Szczegóły: ' + product, exact: true }).click();
      const field = owner.getByLabel('W magazynie — ' + product);
      await expect(field).toHaveValue(String(quantity));
      await field.scrollIntoViewIfNeeded();
      await shot(owner, kind + '-' + step);
    }
    await stock(1, '01-stock-before');
    await client.goto('/pl/b/' + slug);
    const catalog = client.getByTestId('salon-products');
    await catalog.getByRole('button', { name: /Produkty salonu/ }).click();
    const item = catalog.getByRole('listitem').filter({ hasText: product });
    const openProduct = () =>
      item.getByRole('button', { name: product + ' ' + money(price), exact: true }).click();
    const delivery = item.getByRole('button', { name: 'Kup z dostawą', exact: true });
    await item.scrollIntoViewIfNeeded();
    await shot(client, kind + '-02-products');
    await openProduct();
    await delivery.click();
    await item.getByLabel('Imię i nazwisko').fill(name);
    await item.getByLabel('E-mail', { exact: true }).fill(email);
    await item.getByLabel('Telefon').fill('600100200');
    await item.getByLabel('Ulica i numer domu lub mieszkania').fill('Polna 2');
    await item.getByLabel('Kod pocztowy (NN-NNN)').fill('00-001');
    await item.getByLabel('Miejscowość').fill('Warszawa');
    const summary =
      'Produkt ' + money(price) + ' + dostawa ' + money(fee) + ' = ' + money(price + fee);
    await expect(item.locator('form strong')).toHaveText(summary);
    await shot(client, kind + '-03-address-total');
    await item.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(email, /Kod potwierdzenia zamówienia/);
    await item.getByLabel('Kod z e-maila').fill(/\b\d{6}\b/.exec(code.text)![0]);
    await shot(client, kind + '-04-confirm-code');
    const response = client.waitForResponse(
      (r) => r.url().endsWith('/shop/orders') && r.request().method() === 'POST',
    );
    await item.getByRole('button', { name: 'Zamawiam i płacę przy odbiorze' }).click();
    const order = await response;
    expect(order.ok()).toBe(true);
    const receipt = await order.json();
    expect(receipt).toMatchObject({ shippingGrosze: fee, totalGrosze: price + fee });
    await expect(item.getByRole('heading', { name: 'Zamówienie przyjęte' })).toBeVisible();
    await shot(client, kind + '-05-placed');
    const mail = await waitForEmail(email, /Nowe zamówienie/);
    const status = /https?:\/\/[^\s]+\/v1\/public\/shop\/orders\/[^\s]+/.exec(mail.text)![0];
    await showMail(email, 'Nowe zamówienie', status, kind + '-06-client-mail');
    await showMail(ownerEmail, 'Nowe zamówienie', receipt.id, kind + '-07-salon-mail');
    const checkStatus = async (label: string, step: string) => {
      await client.goto(status);
      await expect(client.getByRole('heading', { name: label, exact: true })).toBeVisible();
      await shot(client, kind + '-' + step);
    };
    await checkStatus('Nowe', '08-status-new');
    await shop.getByRole('link', { name: 'Zamówienia', exact: true }).click();
    const row = owner.getByTestId('shipping-order').filter({ hasText: name });
    await expect(row).toContainText('Nowe');
    await expect(row).toContainText('Polna 2 00-001 Warszawa');
    await shot(owner, kind + '-09-order-new');
    async function checkAvailability(available: boolean, step: string) {
      await client.goto('/pl/b/' + slug);
      await catalog.getByRole('button', { name: /Produkty salonu/ }).click();
      await item.scrollIntoViewIfNeeded();
      await openProduct();
      if (available) await expect(delivery).toBeEnabled();
      else {
        await expect(item).toContainText(/chwilowo niedostępny/i);
        await expect(delivery).toBeDisabled();
      }
      await shot(client, kind + '-' + step);
    }
    await checkAvailability(false, '10-stock-reserved');
    await row.getByRole('button', { name: 'Przyjmij' }).click();
    await expect(row).toContainText('Przyjęte');
    await shot(owner, kind + '-11-accepted');
    await showMail(email, 'Zamówienie przyjęte', status, kind + '-12-accepted-mail');
    await checkStatus('Przyjęte', '13-status-accepted');
    if (kind === 'paid') {
      const tracking = '123456789';
      const link = 'https://tracktrace.dpd.com.pl/parcelDetails?p1=' + tracking;
      await row.getByRole('button', { name: 'Wyślij' }).click();
      await row.getByLabel('Przewoźnik').selectOption('dpd');
      await row.getByLabel('Numer przesyłki').fill(tracking);
      await shot(owner, 'paid-14-carrier');
      await row.getByRole('button', { name: 'Wyślij' }).click();
      await expect(row).toContainText('DPD · ' + tracking);
      await shot(owner, 'paid-15-shipped');
      await showMail(email, 'Zamówienie wysłane', link, 'paid-16-tracking-mail');
      await checkStatus('Wysłane', '17-status-shipped');
      await expect(client.getByRole('link', { name: 'Śledź przesyłkę' })).toHaveAttribute(
        'href',
        link,
      );
      await row.getByRole('button', { name: 'Dostarczone' }).click();
    } else {
      await row.getByRole('button', { name: 'Anuluj' }).click();
      await expect(row).toContainText('Anulować to zamówienie?');
      await shot(owner, 'free-14-cancel-confirm');
      await row.getByRole('button', { name: 'Anuluj' }).click();
      await showMail(email, 'Zamówienie anulowane', status, 'free-15-cancelled-mail');
    }
    const finalStatus = kind === 'paid' ? 'Dostarczone' : 'Anulowane';
    await expect(row).toHaveCount(0);
    await owner.getByRole('button', { name: /Wydane i anulowane/ }).click();
    await expect(row).toContainText(finalStatus);
    await row.scrollIntoViewIfNeeded();
    await shot(owner, kind + '-18-closed');
    await checkStatus(finalStatus, '19-status-final');
    await stock(kind === 'paid' ? 0 : 1, '20-stock-final');
    if (kind === 'free') await checkAvailability(true, '21-available-again');
  }
  await inbox.close();
  await client.close();
});
