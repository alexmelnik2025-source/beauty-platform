import { openClientTab, openVisitsSignIn } from './client-tabs';
import { expect, test, type Page, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { formatDay } from '../../mobile-client/src/format';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const service = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Classic',
  durationMinutes: 30,
  priceGrosze: 7000,
  priceFromGrosze: 7000,
  priceToGrosze: 7000,
};
const salon = {
  slug: 'studio',
  name: 'Studio Nova',
  addressLine: 'Prosta 1',
  postalCode: '00-001',
  city: 'Warszawa',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  openingHours: [],
  todayHours: { date: '2026-12-01', intervals: [] },
  photos: [],
  categories: [],
  languages: [],
  services: [service],
  staff: [
    {
      id: 'ola',
      displayName: 'Ola',
      serviceIds: [service.id],
      prices: [],
      languages: [],
      specialties: [],
      rating: null,
      reviewCount: 0,
    },
  ],
};
const location = '**/v1/public/locations/studio';
const list = '**/v1/client/waitlist';

function reply(page: Page, path: string, json: unknown, status = 200) {
  return page.route(path, (route) => route.fulfill({ json, status }));
}
async function session(page: Page, locale: string) {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'gm-client'));
  await reply(page, '**/v1/client/me', { id: 'gm', email: 'anna@example.com', locale });
  await reply(page, '**/v1/client/appointments?scope=*', { items: [] });
}
for (const locale of ['pl', 'en'] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 844 }, isMobile: true });
    const t = DICTIONARIES[locale];

    test('a replacement code starts a new server-timed countdown after expiry', async ({
      page,
    }) => {
      const now = new Date('2026-12-01T10:00:00Z');
      await page.clock.install({ time: now });
      await page.clock.pauseAt(new Date(now.getTime() + 1000));
      let sends = 0;
      await page.route('**/v1/client/auth/code', (route) =>
        route.fulfill({
          json: {
            codeExpiresAt: new Date(now.getTime() + (++sends === 1 ? 6000 : 66000)).toISOString(),
          },
        }),
      );
      await reply(page, '**/v1/client/auth/verify', { error: { code: 'CODE_EXPIRED' } }, 410);
      await page.goto(app.url);
      await openVisitsSignIn(page);
      const email = page.getByRole('textbox', { name: t.signIn.email });
      await enlargeText(email);
      await email.fill('anna@example.com');
      await email.press('Enter');
      const timer = page.getByRole('timer');
      await expect(timer).toHaveText('0:05');
      await expectFits(timer);
      await page.clock.fastForward(5000);
      await expect(timer).toHaveText('0:00');
      const code = page.getByLabel(t.signIn.code);
      await code.fill('123456');
      await code.press('Enter');
      await expect(code).toHaveAccessibleDescription('! ' + t.signIn.newCodeNeeded);
      await page.getByRole('button', { name: t.signIn.resend }).click();
      await expect(timer).toHaveText('1:00');
      await expect(code).toHaveValue('');
      await expect(code).toBeFocused();
      expect(sends).toBe(2);
    });

    test('a deleted recent salon leaves the other salon and its expired voucher accessible', async ({
      page,
    }) => {
      const missing = { slug: 'closed', name: 'Studio Luna' };
      await page.addInitScript(
        ({ missing, salon }) =>
          localStorage.setItem(
            'beauty.catalog.recent',
            JSON.stringify([missing, salon, { ...salon, slug: 'STUDIO' }]),
          ),
        { missing, salon: { slug: salon.slug, name: salon.name } },
      );
      await reply(page, '**/v1/public/locations/closed', { error: { code: 'NOT_FOUND' } }, 404);
      await reply(page, location, salon);
      await reply(page, location + '/free-today', { staffIds: [] });
      await reply(page, location + '/reviews', { enabled: false, items: [] });
      let checks = 0;
      await page.route(location + '/gift-vouchers/*', (route) => {
        checks++;
        return route.fulfill({
          json: {
            status: 'expired',
            balanceGrosze: 1500,
            amountGrosze: 2000,
            currency: 'PLN',
            validUntil: '2026-11-30',
          },
        });
      });
      await page.goto(app.url);
      const recent = page.getByRole('group', { name: t.catalog.recent });
      await enlargeText(recent.getByRole('heading'));
      await recent.getByRole('button', { name: missing.name }).click();
      await expectFits(page.getByRole('alert').filter({ hasText: t.error.notFound }));
      await page.getByRole('button', { name: t.salon.back }).click();
      await recent.getByRole('button', { name: salon.name, exact: true }).click();
      await page.getByRole('button', { name: t.voucherCheck.open }).click();
      const code = page.getByRole('textbox', { name: t.voucherCheck.code });
      await code.fill('AB');
      await page.getByRole('button', { name: t.voucherCheck.check, exact: true }).click();
      await expect(code).toHaveAccessibleDescription('! ' + t.voucherCheck.notFound);
      await expect(code).toBeFocused();
      expect(checks).toBe(0);
      await code.fill('OLD-1234');
      await code.press('Enter');
      const result = page.getByRole('status').filter({ hasText: t.voucherCheck.statusExpired });
      await expectFits(result);
      await expect(result).toContainText('2026');
      await expect(result).not.toContainText(t.voucherCheck.payAtSalon);
      expect(checks).toBe(1);
    });

    test('a deleted favorite can be removed after returning from its booking page', async ({
      page,
    }) => {
      await session(page, locale);
      await reply(page, list, { items: [] });
      const favorite = { ...salon, bookable: true, todayHours: [] };
      await reply(page, '**/v1/client/favorites', { items: [favorite, favorite] });
      await reply(page, location, { error: { code: 'NOT_FOUND' } }, 404);
      await page.route('**/v1/client/favorites/studio', (route) => route.fulfill({ status: 204 }));
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
      await page.getByRole('tab', { name: t.favorites.tab }).click();
      const cardTitle = page.getByRole('heading', { name: salon.name, exact: true });
      await enlargeText(cardTitle);
      const book = page.getByRole('button', { name: t.salon.book + ': ' + salon.name });
      await expectFits(book);
      await book.click();
      await expect(page.getByRole('alert')).toHaveText(t.error.notFound);
      await page.getByRole('button', { name: t.book.back }).click();
      await page.getByRole('button', { name: t.catalog.more, exact: true }).click();
      await page.getByRole('button', { name: t.favorites.remove + ': ' + salon.name }).click();
      await expectFits(page.getByRole('status').filter({ hasText: t.favorites.empty }));
      await expect(cardTitle).toHaveCount(0);
    });

    test('waitlist recovers a stalled automatic booking, confirms the saved day and leaves it', async ({
      page,
    }) => {
      await page.clock.install();
      await session(page, locale);
      await reply(page, location, salon);
      await reply(page, location + '/availability?*', { slots: [] });
      const writes: Route[] = [];
      let date = '';
      let staffId: string | null = null;
      const entry = () => ({
        id: 'gm-entry',
        salon,
        serviceId: service.id,
        serviceName: service.name,
        staffId,
        staffName: staffId ? 'Ola' : null,
        date,
        status: 'waiting',
        autoBook: true,
      });
      await page.route(list, (route) => route.fulfill({ json: { items: date ? [entry()] : [] } }));
      await page.route(list + '/locations/studio', (route) => {
        writes.push(route);
        if (writes.length === 1)
          return route.fulfill({
            status: 400,
            json: {
              error: {
                code: 'VALIDATION_ERROR',
                details: [{ path: 'phone', message: 'required to book automatically' }],
              },
            },
          });
        const body = route.request().postDataJSON();
        date = body.date;
        staffId = body.staffId ?? null;
        if (writes.length === 2) return;
        return route.fulfill({ json: { alreadyWaiting: true } });
      });
      await page.goto(app.url + '/' + locale + '/b/studio?service=' + service.id);
      await page.getByRole('button', { name: t.waitlist.open }).click();
      const panel = page.getByRole('region', { name: t.waitlist.title });
      await enlargeText(panel.getByRole('heading'));
      await panel.getByRole('textbox', { name: t.book.name }).fill('Anna');
      await panel.getByRole('switch', { name: t.waitlist.autoBook }).check();
      const phone = panel.getByRole('textbox', { name: t.book.phone });
      const day = panel
        .getByRole('button', { name: new RegExp('^' + t.waitlist.wait + ':') })
        .first();
      await day.click();
      await expect(phone).toHaveAccessibleDescription('! ' + t.waitlist.phoneForAuto);
      expect(writes).toHaveLength(0);
      await phone.fill('600 111 222');
      await day.click();
      await expect(phone).toHaveAccessibleDescription('! ' + t.waitlist.phoneForAuto);
      await expectFits(panel.getByRole('alert'));
      await phone.fill('600 111 333');
      await day.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(day).toBeDisabled();
      await expect.poll(() => writes.length).toBe(2);
      await page.clock.fastForward(31000);
      await expect(panel.getByRole('alert')).toHaveText(t.error.network);
      await expect(phone).toHaveValue('600 111 333');
      await panel.getByRole('button', { name: t.retry }).click();
      await expect(panel.getByRole('status')).toHaveText(
        fill(t.waitlist.joinedAuto, { day: formatDay(date, locale) }),
      );
      expect(writes.map((r) => r.request().postDataJSON().phone)).toEqual([
        '+48600111222',
        '+48600111333',
        '+48600111333',
      ]);
      await writes[1]!.fulfill({ json: { alreadyWaiting: false } });
      await expect(day).toHaveAttribute('aria-pressed', 'true');
      await page.goto(app.url);
      await openClientTab(page, 'visits');
      await reply(page, list + '/gm-entry/cancel', { ...entry(), status: 'cancelled' });
      const leave = page.getByRole('button', { name: new RegExp('^' + t.waitlist.leave + ':') });
      await leave.click();
      await page.getByRole('button', { name: t.waitlist.leaveYes, exact: true }).click();
      await expect(leave).toHaveCount(0);
      await expect(page.getByText(t.visits.emptyUpcoming, { exact: true })).toBeVisible();
    });
  });
}
