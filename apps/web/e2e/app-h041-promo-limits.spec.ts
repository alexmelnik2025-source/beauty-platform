import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { promoWords } from '../../mobile-business/src/promoWords';
import { freshAddress } from './addresses';
import { seedBusinessLocale } from './business-locale';
import { waitForEmail } from './mailpit';
import { openBusinessMenu, serveApp } from './mobile-app';

const api = process.env.API_URL ?? 'http://localhost:4000';
test.use({
  baseURL: api,
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

async function json(response: APIResponse) {
  await expect(response).toBeOK();
  return response.status() === 204 ? undefined : response.json();
}

test('H041: service discounts and booking limits agree with the owner’s usage counts', async ({
  page,
  request,
}) => {
  const run = randomUUID();
  const email = 'owner-' + run + '@example.com';
  const password = randomUUID();
  const post = async (path: string, data: object, headers?: Record<string, string>) =>
    json(await request.post(path, { data, headers }));
  await post('/v1/auth/register', { email, password, name: 'Anna Test' });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  await post('/v1/auth/verify-email', {
    token: decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!),
  });
  const login = await post('/v1/auth/login', { email, password, clientType: 'mobile' });
  const owner = { Authorization: 'Bearer ' + login.accessToken };
  const org = await post('/v1/organizations', { name: 'Studio H041' }, owner);
  const locations = '/v1/organizations/' + org.id + '/locations';
  const salon = await post(
    locations,
    { name: 'Studio ' + run, city: 'Warszawa', addressLine: 'Testowa 1', postalCode: '00-001' },
    owner,
  );
  const base = locations + '/' + salon.id;
  const service = (name: string) =>
    post(base + '/services', { name, durationMinutes: 30, priceGrosze: 8000 }, owner);
  const cut = await service('Strzyżenie');
  const beard = await service('Broda');
  const staff = await post(
    base + '/staff',
    { displayName: 'Ola', serviceIds: [cut.id, beard.id] },
    owner,
  );
  const day = new Date(Date.now() + 3 * 86400000);
  await expect(
    await request.put(base + '/staff/' + staff.id + '/working-hours', {
      headers: owner,
      data: {
        days: [{ weekday: day.getUTCDay() || 7, intervals: [{ start: '09:00', end: '18:00' }] }],
      },
    }),
  ).toBeOK();
  await expect(
    await request.patch(base, {
      headers: owner,
      data: {
        version: salon.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji. Rezerwacja jest bezpłatna.',
        privacyPolicy: 'Polityka prywatności. Administratorem danych jest salon.',
      },
    }),
  ).toBeOK();

  const app = await serveApp('mobile-business');
  try {
    // serveApp disables its proxy in app-mocked. Forward every API call to the real server.
    await page.route(app.url + '/v1/**', async (route) => {
      const url = new URL(route.request().url());
      await route.fulfill({
        response: await route.fetch({ url: api + url.pathname + url.search }),
      });
    });
    await seedBusinessLocale(page);
    await page.addInitScript((token: string) => {
      const key = 'beauty.business.refreshToken';
      if (!localStorage.getItem(key)) localStorage.setItem(key, token);
    }, login.refreshToken);
    const w = promoWords.pl;
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const field = (name: string) => page.getByRole('textbox', { name, exact: true });
    const row = (code: string) => page.getByRole('button', { name: new RegExp(code) });
    async function openCodes() {
      await page.goto(app.url);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await openBusinessMenu(page, pl.happyHours.open);
      await button(w.title).click();
    }
    await openCodes();
    for (const code of ['START', 'CUT20']) {
      await button('+ ' + w.add).click();
      await field(w.code).fill(code);
      await field(w.discount).fill('20');
      if (code === 'START') {
        await page.getByRole('switch', { name: w.firstVisitOnly }).click();
        await page.getByRole('switch', { name: w.oncePerClient }).click();
      } else {
        await button(w.all).click();
        await page.getByRole('checkbox', { name: 'Strzyżenie' }).click();
        await field(w.maxUses).fill('2');
      }
      await button(pl.happyHours.save).click();
      await expect(row(code)).toContainText(w.uses + ': 0');
    }

    async function client(n: number) {
      const email = 'client' + n + '-' + run + '@example.com';
      await post('/v1/client/auth/code', { email, locale: 'pl' });
      const message = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
      const code = /\b(\d{6})\b/.exec(message.text)![1]!;
      const session = await post('/v1/client/auth/verify', { email, code, clientType: 'mobile' });
      return {
        headers: { Authorization: 'Bearer ' + session.token },
        contact: { email, name: 'Klient ' + n, phone: '+4860010020' + n },
      };
    }
    async function hold(hour: number, serviceId = cut.id) {
      const start = day.toISOString().slice(0, 10) + 'T' + hour + ':00:00Z';
      const h = await post('/v1/public/locations/' + salon.slug + '/holds', {
        serviceId,
        staffId: staff.id,
        start,
      });
      return async (who: Awaited<ReturnType<typeof client>>, code: string, error?: string) => {
        const path = '/v1/client/holds/' + h.holdId;
        const quote = await request.post(path + '/promo-code', {
          headers: who.headers,
          data: { holdToken: h.holdToken, code },
        });
        if (error) {
          expect(quote.status()).toBe(409);
          expect((await quote.json()).error.code).toBe(error);
        } else {
          expect(await json(quote)).toMatchObject({
            code,
            priceGrosze: 8000,
            discountGrosze: 1600,
            totalGrosze: 6400,
          });
        }
        const result = await request.post(path + '/confirm', {
          headers: who.headers,
          data: {
            ...who.contact,
            locale: 'pl',
            acceptTerms: true,
            holdToken: h.holdToken,
            promoCode: { code, expectedTotalGrosze: 6400 },
          },
        });
        if (error) {
          expect(result.status()).toBe(409);
          expect((await result.json()).error.code).toBe(error);
        } else {
          expect((await json(result)).appointment).toMatchObject({
            discountGrosze: 1600,
            promoCode: { code, discountGrosze: 1600 },
          });
        }
      };
    }
    const anna = await client(1);
    const basia = await client(2);
    const celina = await client(3);
    // A refused discount leaves the slot available for another code.
    const first = await hold(10, beard.id);
    await first(anna, 'CUT20', 'PROMO_NOT_FOR_SERVICE');
    await first(anna, 'START');
    const second = await hold(11);
    await second(anna, 'START', 'PROMO_FIRST_VISIT_ONLY');
    await second(anna, 'CUT20');
    const repeat = await hold(12);
    await repeat(anna, 'CUT20', 'PROMO_USED');
    const lastUse = await hold(13);
    await lastUse(basia, 'CUT20');
    const exhausted = await hold(14);
    await exhausted(celina, 'CUT20', 'PROMO_USED_UP');
    await openCodes();
    await expect(row('START')).toContainText(w.uses + ': 1');
    await expect(row('CUT20')).toContainText(w.uses + ': 2 z 2');
  } finally {
    app.server.close();
  }
});
