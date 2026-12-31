import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { addDays, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { useAuditPreview } from './audit-business';
import { waitForEmail } from './mailpit';
import { visitCheckout } from './visit-checkout';

const preview = useAuditPreview();
const zone = 'Europe/Warsaw';
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

async function salon(api: APIRequestContext, page: Page, priceGrosze = 10000) {
  const email = 'j005-' + randomUUID() + '@example.com';
  const password = randomUUID();
  const headers = freshAddress();
  async function post<T = { id: string }>(path: string, data: object): Promise<T> {
    const response = await api.post(path, { headers, data });
    await expect(response).toBeOK();
    return response.json();
  }
  await post('/v1/auth/register', { email, password, name: 'Owner J005' });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await post('/v1/auth/verify-email', { token: decodeURIComponent(token) });
  const session = await post<{ accessToken: string; refreshToken: string }>('/v1/auth/login', {
    email,
    password,
    clientType: 'mobile',
  });
  headers.Authorization = 'Bearer ' + session.accessToken;
  await page.addInitScript(
    (value) => localStorage.setItem('beauty.business.refreshToken', value),
    session.refreshToken,
  );
  const org = '/v1/organizations/' + (await post('/v1/organizations', { name: 'Salon J005' })).id;
  const location = await post<{ id: string; slug: string }>(org + '/locations', {
    name: 'Salon J005 ' + randomUUID(),
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '01-233',
    onlineBookingEnabled: true,
    bookingTerms: '# Regulamin\n\nPłatność w salonie.',
    privacyPolicy: '# Prywatność\n\nAdministratorem jest Salon J005.',
  });
  const base = org + '/locations/' + location.id;
  const service = await post(base + '/services', {
    name: 'Combo',
    priceGrosze,
    durationMinutes: 30,
  });
  const staff = await post(base + '/staff', { displayName: 'Ola', serviceIds: [service.id] });
  const slot = { staffId: staff.id, serviceId: service.id };
  const yesterday = addDays(todayIn(zone), -1);
  async function walkIn(name: string, phone = '') {
    return post<{ id: string; customer: { id: string } }>(base + '/appointments', {
      ...slot,
      start: new Date(zonedToInstant(yesterday, 720, zone)).toISOString(),
      alreadyHappened: true,
      customer: { name, phone },
    });
  }
  const checkout = visitCheckout(page);
  async function open(date = yesterday) {
    await page.clock.setFixedTime(new Date(zonedToInstant(date, 780, zone)));
    await page.goto(preview());
    const visit = page.getByRole('button', { name: /J005 .* · Combo/ });
    await expect(visit).toBeVisible();
    const sample = page.getByRole('tab', { name: 'Kalendarz', exact: true }).getByText('Kalendarz');
    const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await size();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await size()).toBeCloseTo(normal * 2, 1);
    await visit.click();
    await checkout.open.click();
    return checkout;
  }
  async function openVoucher(amountGrosze: number) {
    const card = await post<{ id: string; code: string }>(base + '/gift-vouchers', {
      amountGrosze,
    });
    await open();
    await checkout.method('voucher').click();
    await page.getByLabel('Kod karty podarunkowej', { exact: true }).fill(card.code);
    await expect(page.getByTestId('voucher-balance')).toBeVisible();
    return async (spent: number) => {
      const voucher = await api.get(base + '/gift-vouchers/' + card.id, { headers });
      await expect(voucher).toBeOK();
      expect(await voucher.json()).toMatchObject({
        voucher: { balanceGrosze: amountGrosze - spent },
        uses: [{ amountGrosze: spent }],
      });
    };
  }
  async function pay(id: string, total: RegExp, expected: object) {
    const path = base + '/appointments/' + id;
    await expect(checkout.pay).toHaveAccessibleName(total);
    await expect(checkout.pay).toBeEnabled();
    await expect(checkout.pay).toBeInViewport({ ratio: 1 });
    const payment = page.waitForResponse(
      (r) => r.url().endsWith(path + '/payment') && r.request().method() === 'POST',
    );
    await checkout.pay.click();
    expect((await payment).status()).toBe(200);
    await expect(checkout.pay).toBeHidden();
    await expect(page.getByText(/^✓ Opłacono/)).toBeVisible();
    const saved = await api.get(path, { headers });
    await expect(saved).toBeOK();
    expect(await saved.json()).toMatchObject({
      status: 'completed',
      paidAt: expect.any(String),
      priceGrosze,
      ...expected,
    });
  }
  return { org, base, location, slot, post, headers, walkIn, open, openVoucher, pay };
}

test('J005: a walk-in without contact details pays the discounted bill and 10% tip by gift voucher', async ({
  page,
  request,
}) => {
  const s = await salon(request, page);
  const visit = await s.walkIn('J005 ' + 'Aleksandra'.repeat(9));
  const checkVoucher = await s.openVoucher(10000);
  const checkout = visitCheckout(page);
  await page.getByRole('button', { name: 'Rabat', exact: true }).click();
  const discount = page.getByLabel('Rabat (zł)', { exact: true });
  await expect(checkout.pay).toBeEnabled();
  await discount.fill('100,01');
  await expect(checkout.pay).toBeDisabled();
  await discount.fill('20');
  await page.getByRole('button', { name: '10%', exact: true }).click();
  await page.getByRole('button', { name: 'Nie, z wypłatą' }).click();
  await s.pay(visit.id, /^88,00\s*zł · Rozlicz$/, {
    discountGrosze: 2000,
    tipGrosze: 800,
    checkoutMethod: 'voucher',
    tipMethod: 'voucher',
    tipPaidOut: false,
  });
  await checkVoucher(8800);
});

test('J005: a voucher covering the service but not the full tip leaves the whole tip for the terminal', async ({
  page,
  request,
}) => {
  const s = await salon(request, page);
  const visit = await s.walkIn('J005 Ola');
  const checkVoucher = await s.openVoucher(10500);
  await page.getByRole('button', { name: '10%', exact: true }).click();
  await page.getByRole('button', { name: /^Dopłata 10\s*zł: Kartą$/ }).click();
  await page.getByRole('button', { name: 'Tak, teraz' }).click();
  await s.pay(visit.id, /^100 \+ 10\s*zł · Rozlicz$/, {
    paymentMethod: 'card',
    tipGrosze: 1000,
    tipMethod: 'card',
    tipPaidOut: true,
  });
  await checkVoucher(10000);
});

test('J005: spend bonuses up to the salon limit and pay the rest in cash', async ({
  page,
  request,
}) => {
  const s = await salon(request, page);
  await expect(
    await request.put(s.org + '/loyalty/program', {
      headers: s.headers,
      data: {
        version: 0,
        enabled: true,
        cashbackPercent: 5,
        spendPercent: 30,
        minimumBalanceGrosze: 0,
      },
    }),
  ).toBeOK();
  const visit = await s.walkIn('J005 Jan', '+48600100505');
  await s.post(s.org + '/loyalty/accounts/' + visit.customer.id + '/adjustments', {
    points: 40,
    reason: 'J005',
  });
  const checkout = await s.open();
  await checkout.method('bonus').click();
  await expect(checkout.pay).toBeDisabled();
  await page.getByRole('radio', { name: 'Gotówka', exact: true }).click();
  await s.pay(visit.id, /^70,00\s*zł · Rozlicz$/, { paidBonusGrosze: 3000, paymentMethod: 'cash' });
});

test('J005: a free service with a custom tip', async ({ page, request }) => {
  const s = await salon(request, page, 0);
  const visit = await s.walkIn('J005 Ewa');
  const checkout = await s.open();
  await checkout.method('cash').click();
  await page.getByRole('button', { name: 'własny', exact: true }).click();
  await page.getByLabel('Napiwek (zł)', { exact: true }).fill('5,25');
  await s.pay(visit.id, /^5,25\s*zł · Rozlicz$/, { tipGrosze: 525, paymentMethod: 'cash' });
});

test('J005: online promo applies once and a fast phone clock cannot charge a future visit', async ({
  request,
  page,
}) => {
  const s = await salon(request, page);
  const date = addDays(todayIn(zone), 2);
  const start = new Date(zonedToInstant(date, 720, zone)).toISOString();
  await expect(
    await request.put(s.base + '/staff/' + s.slot.staffId + '/working-hours', {
      headers: s.headers,
      data: {
        days: [
          {
            weekday: new Date(start).getUTCDay() || 7,
            intervals: [{ start: '09:00', end: '18:00' }],
          },
        ],
      },
    }),
  ).toBeOK();
  await s.post(s.base + '/promo-codes', {
    code: 'START',
    percent: 20,
    amountGrosze: null,
    serviceIds: [],
    validUntil: null,
  });
  const hold = await s.post<{ holdId: string; holdToken: string }>(
    '/v1/public/locations/' + s.location.slug + '/holds',
    { ...s.slot, start },
  );
  const path = '/v1/public/holds/' + hold.holdId;
  const email = 'j005-client-' + randomUUID() + '@example.com';
  const holdToken = hold.holdToken;
  await expect(
    await request.post(path + '/code', {
      headers: freshAddress(),
      data: {
        holdToken,
        name: 'J005 Anna',
        phone: '+48600100506',
        email,
        locale: 'pl',
        acceptTerms: true,
      },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod potwierdzenia/);
  const code = /\b(\d{6})\b/.exec(mail.text)![1]!;
  const booking = await s.post<{ appointment: { id: string } }>(path + '/confirm', {
    holdToken,
    code,
    promoCode: { code: 'START' },
  });
  const visitPath = s.base + '/appointments/' + booking.appointment.id;
  const checkout = await s.open(date);
  await expect(page.getByText(/START: −20\s*zł/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rabat', exact: true })).toHaveCount(0);
  await checkout.method('cash').click();
  await expect(checkout.pay).toHaveAccessibleName(/^80,00\s*zł · Rozlicz$/);
  // Only the phone clock has advanced. The API still protects the future appointment.
  const status = page.waitForResponse((r) => r.url().endsWith(visitPath + '/status'));
  await checkout.pay.click();
  expect(await (await status).json()).toMatchObject({ error: { code: 'NOT_STARTED' } });
  await expect(checkout.pay).toBeEnabled();
  const saved = await request.get(visitPath, { headers: s.headers });
  await expect(saved).toBeOK();
  expect(await saved.json()).toMatchObject({
    paidAt: null,
    discountGrosze: 2000,
    status: 'confirmed',
  });
});
