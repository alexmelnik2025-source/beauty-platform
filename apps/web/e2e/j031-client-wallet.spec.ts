import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { promoWords } from '../../mobile-client/src/screens/booking/promoWords';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { freshAddress } from './addresses';
import { expectFits } from './app-audit-client-fixture';
import { signInForBooking } from './booking-account';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const w = walletWords.pl;
const salonName = 'Studio J031 ' + 'Łąka i nożyczki '.repeat(5).trim();
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({
  viewport: { width: 320, height: 800 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function salon(api: APIRequestContext) {
  const email = randomUUID() + '@example.com';
  const password = randomUUID();
  let headers: Record<string, string> = {};
  async function post<T = { id: string }>(url: string, data: object): Promise<T> {
    const response = await api.post(url, { headers, data });
    await expect(response).toBeOK();
    return response.json();
  }
  await post('/v1/auth/register', { email, password, name: 'Owner J031' });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await post('/v1/auth/verify-email', { token: decodeURIComponent(token) });
  const login = await post<{ accessToken: string }>('/v1/auth/login', {
    email,
    password,
    clientType: 'mobile',
  });
  headers = { Authorization: 'Bearer ' + login.accessToken };
  const org = await post('/v1/organizations', { name: 'J031' });
  const base = '/v1/organizations/' + org.id;
  const location = await post(base + '/locations', {
    name: salonName,
    city: 'Warszawa',
    addressLine: 'Testowa 1',
    postalCode: '00-001',
    onlineBookingEnabled: true,
    askMood: false,
    askNote: false,
    bookingTerms: 'Regulamin rezerwacji salonu.',
    privacyPolicy: 'Polityka prywatności salonu.',
  });
  return { base, path: base + '/locations/' + location.id, headers, post };
}

async function wallet(page: Page, email?: string) {
  await page.goto(app.url);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await openClientTab(page, 'profile');
  if (email) await signInForBooking(page, email);
  await page.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
}

test('J031: add a partially spent gift card to an empty wallet and reveal its code', async ({
  page,
  request,
}) => {
  const { path, post } = await salon(request);
  const cards = path + '/gift-vouchers';
  const gift = await post<{ id: string; code: string }>(cards, { amountGrosze: 10_000_000 });
  await post(cards + '/' + gift.id + '/redeem', { amountGrosze: 1250 });
  await wallet(page, randomUUID() + '@example.com');
  await expect(page.getByText(t.bonuses.empty)).toBeVisible();
  const tab = page.getByRole('tab', { name: w.vouchers, exact: true });
  await tab.click();
  await expect(page.getByText(w.empty)).toBeVisible();
  await page.getByRole('button', { name: w.add, exact: true }).click();
  const spaced = gift.code.slice(0, 4) + ' ' + gift.code.slice(4);
  await page.getByRole('textbox', { name: t.voucherCheck.code }).fill(spaced.toLowerCase());
  await page.getByRole('button', { name: w.submit, exact: true }).click();
  await expect(page.getByText(w.added)).toBeVisible();
  const card = page.getByRole('region', { name: salonName + ' · ' + gift.code.slice(-4) });
  await expectFits(card.getByText(/^99\s*987,50\s*zł$/));
  await expect(card).toContainText(t.voucherCheck.noEnd);
  await expect(card.getByRole('listitem')).toHaveText([
    /Płatność kartą podarunkową−12,50\s*zł/,
    /Karta podarunkowa kupiona100\s*000\s*zł/,
  ]);
  await expect(card).not.toContainText(spaced);
  await card.getByRole('button', { name: /Pokaż kod/ }).click();
  await expectFits(card.getByText(spaced, { exact: true }));
  await card.getByRole('button', { name: w.hideCode }).click();
  await expect(card).not.toContainText(spaced);
  await wallet(page);
  await tab.click();
  await expect(card.getByText('•••• ' + gift.code.slice(-4))).toBeVisible();
});

test('J031: check bonus history and apply a discount larger than the service price', async ({
  page,
  request,
}) => {
  const { base, path, headers, post } = await salon(request);
  const email = randomUUID() + '@example.com';
  const customer = await post(base + '/customers', {
    name: 'Anna Testowa',
    email,
    phone: '+48600123431',
  });
  await expect(
    await request.put(base + '/loyalty/program', {
      headers,
      data: {
        version: 0,
        enabled: true,
        cashbackPercent: 7,
        spendPercent: 50,
        minimumBalanceGrosze: 2500,
        spendServices: true,
      },
    }),
  ).toBeOK();
  await post(base + '/loyalty/accounts/' + customer.id + '/adjustments', {
    points: 12.75,
    reason: 'Karta papierowa',
  });
  const service = await post(path + '/services', {
    name: 'Broda',
    durationMinutes: 30,
    priceGrosze: 8000,
  });
  const staff = await post(path + '/staff', { displayName: 'Ola', serviceIds: [service.id] });
  await expect(
    await request.put(path + '/staff/' + staff.id + '/working-hours', {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      },
    }),
  ).toBeOK();
  for (const discount of [
    { code: 'LATO20', amountGrosze: null, percent: 20 },
    { code: 'J031', amountGrosze: 10000, percent: null },
  ]) {
    await post(path + '/promo-codes', { ...discount, serviceIds: [], validUntil: null });
  }
  await wallet(page, email);
  const bonus = page.getByRole('region', { name: salonName });
  await expectFits(bonus.getByText(/^12,75\s*zł$/).first());
  await expect(bonus).toContainText(/Jeszcze 12,25\s*zł/);
  await expect(bonus.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '51');
  await expect(bonus).toContainText(/wraca 7\s*%.*do 50\s*% wizyty/);
  await bonus.getByRole('button', { name: t.bonuses.showHistory }).click();
  await expect(page.getByRole('region', { name: 'Historia' }).getByRole('listitem')).toContainText(
    /\+12,75\s*zł/,
  );
  await page.getByRole('button', { name: 'Portfel', exact: true }).click();
  await bonus.getByRole('button', { name: t.bonuses.book + ': ' + salonName }).click();
  await page.getByRole('button', { name: /^Broda,/ }).click();
  await page
    .getByRole('button', { name: /^\d{2}:\d{2}$/ })
    .first()
    .click();
  const promo = promoWords.pl;
  const footer = page.getByTestId('booking-step-footer');
  await expect(footer).toContainText(/80\s*zł/);
  const applied = page.getByTestId('applied-promo');
  await page.getByTestId('summary-code').click();
  async function checkDiscount(input: string, discount: RegExp, total: RegExp) {
    await page.getByRole('textbox', { name: promo.title, exact: true }).fill(input);
    await page.getByRole('button', { name: promo.apply, exact: true }).click();
    await expect(applied).toContainText(discount);
    await expect(footer.getByRole('group', { name: total })).toBeVisible();
    await applied.getByRole('button', { name: promo.remove }).click();
    await expect(applied).toHaveCount(0);
    await expect(footer).toContainText(/80\s*zł/);
  }
  await checkDiscount('lato 20', /LATO20\s*−20% na usługę: −16\s*zł/, /80\s*zł, .* 64\s*zł$/);
  await checkDiscount('j0 31', /J031\s*Rabat na usługę: −80\s*zł/, /80\s*zł, .* 0\s*zł$/);
});
