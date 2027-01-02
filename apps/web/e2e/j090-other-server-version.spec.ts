import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { freshAddress } from './addresses';
import { serveApp } from './mobile-app';
import { openNewClient } from './new-visit';
import { phoneSalon, signInSalon } from './phone-salon';
import { visitCheckout } from './visit-checkout';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.setTimeout(120_000);

type Json = Record<string, unknown>;

/** A server a few versions ahead: unknown fields everywhere, an unknown status and payment. */
async function newerServer(page: Page, paid: string, seated: string) {
  const extend = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(extend);
    if (!value || typeof value !== 'object') return value;
    const result: Json = { futureField: { nested: [1] } };
    for (const [key, field] of Object.entries(value)) result[key] = extend(field);
    if (result.id === paid && 'paymentMethod' in result) result.paymentMethod = 'crypto';
    if (result.id === seated && 'status' in result) result.status = 'in_chair';
    return result;
  };
  await page.route(
    /\/v1\/organizations\/.*(calendar|appointments|services|staff)/,
    async (route) => {
      try {
        const response = await route.fetch();
        if (!response.ok() || response.status() === 204) return await route.fulfill({ response });
        await route.fulfill({ response, json: extend(await response.json()) });
      } catch {
        // The page was left while this answer was on its way.
      }
    },
  );
}

/** The server of the previous week: it does not know the newest addresses. */
async function olderServer(page: Page) {
  const added = /(day-report|day-net|open-visits|rate-steps|gift-voucher-settings)(\?|$)/;
  await page.route(added, (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Cannot GET ' + route.request().url() } },
    }),
  );
}

for (const server of ['newer', 'older'] as const) {
  test(`books and settles a visit with a ${server} server`, async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const app = await serveApp('mobile-business');
    try {
      const salon = await phoneSalon(request, app.url, 'Salon J090');
      // The day in the app starts at midnight: soon after it "three hours ago" is yesterday, so the
      // salon then works where the day is already well on.
      if (
        Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit' })) <
        5
      ) {
        const { version } = await salon.call('get', salon.base);
        await salon.call('patch', salon.base, { version, timezone: 'Asia/Tokyo' });
      }
      const start = (hoursAgo: number) =>
        new Date(Math.floor(Date.now() / 300_000) * 300_000 - hoursAgo * 3_600_000).toISOString();
      const add = (name: string, hoursAgo: number, extra: object) =>
        salon.call('post', salon.base + '/appointments', {
          serviceId: salon.serviceId,
          staffId: salon.staffId,
          start: start(hoursAgo),
          alreadyHappened: true,
          customer: { name, phone: '+4860070090' + hoursAgo },
          ...extra,
        });
      const paid = await add('Nowy Sposób', 2, { paid: true, paymentMethod: 'cash' });
      const seated = await add('Nowy Status', 3, {});
      await add('Do Zapłaty', 1, {});
      if (server === 'newer') await newerServer(page, paid.id, seated.id);
      else await olderServer(page);

      const n = pl.newVisit;
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      await page.setExtraHTTPHeaders(freshAddress());
      await page.goto(app.url);
      await signInSalon(page, salon.email);
      await button(/Nowy Sposób/)
        .first()
        .click();
      await expect(page.getByText(new RegExp('^✓ ' + pl.visit.paid)).first()).toBeVisible();
      await button(pl.visit.back).click();
      if (server === 'newer') {
        // Nobody can tell what may be done with such a visit: a message instead of the card.
        await button(/Nowy Status/)
          .first()
          .click();
        await expect(page.getByRole('alert')).toHaveText([pl.error.generic]);
        await button(pl.visit.back).click();
      }

      await button(/Do Zapłaty/)
        .first()
        .click();
      const checkout = visitCheckout(page);
      await checkout.open.click();
      await checkout.method('card').click();
      await checkout.pay.click();
      await expect
        .poll(async () => (await salon.visits()).filter((visit) => visit.paidAt).length)
        .toBe(2);

      await page.goto(app.url);
      await button(pl.day.actions).click();
      await button(n.title).click();
      await button(/^Strzyżenie/).click();
      await button(n.nextDay).click();
      await button('12:00').click();
      await openNewClient(page, n, 'Ewa');
      await page.getByRole('textbox', { name: n.name, exact: true }).fill('Ewa Nowa');
      await page.getByLabel(new RegExp('^' + n.phone)).fill('600 700 911');
      await button(new RegExp('^' + n.save)).click();
      await expect.poll(async () => (await salon.visits()).length).toBe(4);

      if (server === 'older') {
        // J091: a section without its answer says so and keeps the rest of the screen.
        await page.goto(app.url);
        await button(new RegExp('^' + pl.notifications.open))
          .first()
          .click();
        await expect(page.getByRole('alert')).toHaveCount(1);
        await expect(page.getByText('Cannot GET')).toHaveCount(0);
        await expect(button(pl.visit.back).first()).toBeVisible();
      }
      expect(errors).toEqual([]);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    } finally {
      app.server.close();
    }
  });
}
