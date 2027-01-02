import { stepCalendarDay } from './calendar-day-navigation';
import { seedBusinessLocale } from './business-locale';
import { expect, test, type APIRequestContext, type Locator } from '@playwright/test';
import type { GiftVoucherList, VisitVoucherPayments } from '../../mobile-business/src/api';
import { formatPrice } from '../../mobile-business/src/day';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import { expectAuditTextFits, scaleAuditText } from './audit-business';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

async function bookVisit(request: APIRequestContext) {
  const credentials = {
    email: `gi-${crypto.randomUUID()}@example.com`,
    password: crypto.randomUUID(),
  };
  const address = freshAddress();
  const post = async (path: string, data: object, headers = address) => {
    const response = await request.post(path, { headers, data });
    await expect(response).toBeOK();
    return response;
  };
  await post('/v1/auth/register', { ...credentials, name: 'Anna' });
  const mail = await waitForEmail(credentials.email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await post('/v1/auth/verify-email', { token: decodeURIComponent(token) });
  const session = await (
    await post('/v1/auth/login', { ...credentials, clientType: 'mobile' })
  ).json();
  const headers = { ...address, Authorization: `Bearer ${session.accessToken}` };
  const create = async (path: string, data: object): Promise<string> =>
    (await (await post(path, data, headers)).json()).id;
  const org = await create('/v1/organizations', { name: 'GI' });
  const locations = `/v1/organizations/${org}/locations`;
  const loc = await create(locations, {
    name: 'Studio GI',
    city: 'Warszawa',
    addressLine: 'Bema 1',
    postalCode: '00-001',
  });
  const base = `${locations}/${loc}`;
  const serviceId = await create(base + '/services', {
    name: 'GI Cut',
    durationMinutes: 30,
    priceGrosze: 3251,
  });
  const staffId = await create(base + '/staff', { displayName: 'Anna', serviceIds: [serviceId] });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const id = await create(base + '/appointments', {
    serviceId,
    staffId,
    alreadyHappened: true,
    allowOutsideHours: true,
    start: new Date(Date.parse(today + 'T12:00:00Z') - 86_400_000).toISOString(),
    customer: { name: 'Ewa GI', phone: '+48600123456' },
  });
  return {
    headers,
    refresh: session.refreshToken as string,
    collection: base + '/gift-vouchers',
    visit: base + '/appointments/' + id,
  };
}

async function doubleTap(control: Locator) {
  await expect(control).toBeEnabled();
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

const locales = ['pl', 'en'] as const;
let visits: Awaited<ReturnType<typeof bookVisit>>[];
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ baseURL: process.env.API_URL ?? 'http://localhost:4000' });
test.beforeAll(async ({ request }) => {
  visits = await Promise.all(locales.map(() => bookVisit(request)));
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const [index, locale] of locales.entries()) {
  test.describe(locale, () => {
    test.use({
      locale,
      viewport: { width: 320, height: 844 },
      isMobile: true,
    });

    test('a partial voucher payment survives a lost receipt and undo restores both balances', async ({
      page,
      request,
    }) => {
      const { headers, refresh, collection, visit } = visits[index]!;
      const t = DICTIONARIES[locale];
      const v = t.vouchers;
      const c = t.visit.coupons;
      const money = (n: number) => formatPrice(n, 'PLN', locale);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const tab = (name: string) => page.getByRole('tab', { name, exact: true });
      const openVisit = () =>
        page.getByRole('button', { name: /Ewa GI · GI Cut( · .+)?$/ }).press('Enter');
      const openVouchers = async () => {
        await tab(t.navigation.more).click();
        await button(v.open).click();
      };
      const ledger = async (): Promise<VisitVoucherPayments> =>
        (await request.get(visit + '/gift-voucher-payments', { headers })).json();
      const list = async (): Promise<GiftVoucherList> =>
        (await request.get(collection, { headers })).json();

      await seedBusinessLocale(page);
      await page.addInitScript(
        (token) => localStorage.setItem('beauty.business.refreshToken', token),
        refresh,
      );
      await Promise.all([page.waitForResponse('**/locations'), page.goto(app.url)]);
      await openVouchers();
      await scaleAuditText(page, page.getByRole('heading', { name: v.title, exact: true }));
      await button(v.newTitle).click();
      await field(v.amount).fill(locale === 'pl' ? '20,01' : '20.01');
      await doubleTap(button(v.sell));
      await expect(page.getByRole('status')).toBeVisible();
      const issued = (await list()).vouchers;
      expect(issued).toHaveLength(1);
      const voucher = issued[0]!;
      expect(voucher.balanceGrosze).toBe(2001);
      await button(v.back).click();
      await tab(t.navigation.calendar).click();
      await stepCalendarDay(page, -1);
      await openVisit();
      await visitCheckout(page, locale).openVoucher();
      await field(v.code).fill(voucher.code);
      await field(v.payAmount).fill(locale === 'pl' ? '10,02' : '10.02');
      const redeem = '**' + collection + '/' + voucher.id + '/redeem';

      // The server rejects the first write, then the retry commits but its response never arrives.
      await page.route(
        redeem,
        (route) =>
          route.fulfill({
            status: 409,
            json: { error: { code: 'VOUCHER_EXPIRED' } },
          }),
        { times: 1 },
      );
      await button(v.pay).click();
      await expect(field(v.code)).toHaveAccessibleDescription('! ' + v.errorExpired);
      await expectAuditTextFits(page.getByTestId('visit-vouchers').getByRole('alert'));
      let writes = 0;
      await page.route(redeem, async (route) => {
        writes++;
        await expect(await route.fetch()).toBeOK();
        await route.abort('connectionreset');
      });
      if (locale === 'en') {
        await page.route(
          '**' + visit + '/gift-voucher-payments',
          (route) => route.abort('connectionreset'),
          { times: 1 },
        );
      }
      await doubleTap(button(v.pay));
      if (locale === 'en') {
        // The ledger was also offline. Reopening must reconcile the submitted draft.
        await expect(
          page.getByTestId('offline-banner').getByRole('button', { name: t.offline.retry }),
        ).toBeVisible();
        await visitCheckout(page, locale).close.click();
        await button(t.visit.back).click();
        await openVisit();
        await visitCheckout(page, locale).open.click();
        await visitCheckout(page, locale).method('voucher').click();
      }
      await expect(page.getByTestId('visit-voucher-left')).toHaveText(
        fill(v.visitLeft, { amount: money(2249) }),
      );
      await expect(visitCheckout(page, locale).voucher).toBeVisible();
      expect(writes).toBe(1);
      const [paid, sold] = await Promise.all([ledger(), list()]);
      expect(paid.payments).toHaveLength(1);
      expect(sold.vouchers[0]?.balanceGrosze).toBe(999);

      await visitCheckout(page, locale).close.click();
      await button(t.visit.back).click();
      await openVouchers();
      await button(v.show + ' ' + voucher.code).click();
      const undo = button(v.undoUse + ' ' + money(1002));
      // Show scrolls the card to the top. Bring its action into view before the pointer click.
      await undo.evaluate((el) => el.scrollIntoView({ behavior: 'instant', block: 'center' }));
      await undo.click();
      await doubleTap(button(v.undoYes));
      const confirmation = fill(v.undone, { amount: money(1002), left: money(2001) });
      await expect(page.getByText(confirmation, { exact: true })).toBeVisible();
      await expectAuditTextFits(page.getByText(confirmation, { exact: true }));
      const [restored, afterUndo] = await Promise.all([list(), ledger()]);
      expect(restored.vouchers[0]?.balanceGrosze).toBe(2001);
      expect(afterUndo.totalGrosze).toBe(0);
      expect(afterUndo.payments[0]?.undoneDate).toBeTruthy();

      // A stale offer can still be selected. Keep its refusal next to that offer on the narrow screen.
      const coupon = { id: 'offer', code: 'GI99', name: 'GI', discountGrosze: 3251, problem: null };
      await page.route('**' + visit + '/coupons', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ json: { tier: null, applied: [], available: [coupon] } })
          : route.fulfill({ status: 409, json: { error: { code: 'COUPON_NOT_ACTIVE' } } }),
      );
      await button(v.back).click();
      await tab(t.navigation.calendar).click();
      await openVisit();
      await visitCheckout(page, locale).openVoucher();
      await expect(field(v.payAmount)).toHaveValue(locale === 'pl' ? '32,51' : '32.51');
      await expect(field(v.code)).toHaveValue('');
      const usedCode = 'USED1234';
      await page.route('**' + collection + '/code/' + usedCode, (route) =>
        route.fulfill({
          json: { voucher: { ...voucher, status: 'used', balanceGrosze: 0 }, uses: [] },
        }),
      );
      await field(v.code).fill(usedCode);
      await button(v.pay).click();
      await expect(field(v.code)).toHaveAccessibleDescription('! ' + v.statusUsed);
      await visitCheckout(page, locale).close.click();
      const offer = button(fill(c.useOne, { code: coupon.code }));
      await offer.click();
      await expect(offer.locator('../..').getByRole('alert')).toHaveText('! ' + c.error.notActive);
      await field(c.code).fill(coupon.code);
      let applications = 0;
      page.on('request', (req) => {
        if (req.method() === 'POST' && new URL(req.url()).pathname === visit + '/coupons')
          applications++;
      });
      await doubleTap(button(c.useCode));
      await expect(field(c.code)).toHaveAccessibleDescription('! ' + c.error.notActive);
      expect(applications).toBe(1);

      // Older visit data can contain a discount larger than the current service price.
      const current = await (await request.get(visit, { headers })).json();
      await page.route('**' + visit + '/coupons', (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              json: { ...current, version: current.version + 1, discountGrosze: 3252 },
            })
          : route.fulfill({ json: { tier: null, applied: [coupon], available: [] } }),
      );
      await button(c.useCode).click();
      await expect(
        page.getByText(fill(c.toPay, { amount: money(0) }), { exact: true }),
      ).toBeVisible();
      // The voucher form is in the checkout now: nothing is left for a voucher to pay.
      await visitCheckout(page, locale).openVoucher();
      await expect(field(v.payAmount)).toHaveValue('');
      expect(applications).toBe(2);
    });
  });
}
