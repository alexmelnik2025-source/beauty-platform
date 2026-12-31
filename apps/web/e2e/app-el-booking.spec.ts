import { mockBookingAccount } from './booking-account';
import { expect, test, type Route } from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const date = '2027-01-12';
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  durationMinutes: 30,
  priceGrosze: 9000,
  priceFromGrosze: 9000,
  priceToGrosze: 9500,
};
const staff = ['Ola', 'Jan'].map((name) => ({
  id: name,
  displayName: name,
  serviceIds: [service.id],
  prices: name === 'Jan' ? [{ serviceId: service.id, priceGrosze: 9500 }] : [],
  languages: [],
  specialties: [],
  reviewCount: 0,
  rating: null,
}));

test.beforeEach(async ({ page, locale }) => {
  await mockBookingAccount(page, locale?.split('-')[0]);
});
test.use({ viewport: { width: 320, height: 700 }, locale: 'pl-PL', isMobile: true });

const base = '**/v1/public/locations/studio-el';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date(date + 'T08:00:00Z') });
  await page.route(base, (route) =>
    route.fulfill({
      json: {
        slug: 'studio-el',
        name: 'Studio EL',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        categories: [],
        services: [service],
        staff,
      },
    }),
  );
});
test('retry stalled staff times, correct the named field and await a single confirmation at expiry', async ({
  page,
}) => {
  const slots = [{ date, time: '12:00', start: date + 'T11:00:00Z', staffIds: ['Ola'] }];
  await page.route(base + '/availability?*', (route) => route.fulfill({ json: { slots } }));
  let stalled: Route | undefined;
  await page.route(
    base + '/availability?*',
    (route) => {
      stalled = route;
    },
    { times: 1 },
  );
  const hold = '**/v1/client/holds/el';
  await page.route(base + '/holds', (route) =>
    route.fulfill({
      json: {
        holdId: 'el',
        holdToken: 'test',
        date,
        time: '12:00',
        expiresAt: date + 'T08:10:00Z',
        serviceName: service.name,
        staffName: 'Ola',
        currency: 'PLN',
        priceGrosze: 9000,
        listPriceGrosze: null,
      },
    }),
  );
  const confirmations: Route[] = [];
  await page.route(hold + '/confirm', (route) => {
    confirmations.push(route);
  });

  await page.goto(app.url + '/pl/b/studio-el?service=00000000-0000-4000-8000-000000000000');
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  await button(/^Strzyżenie,/).click();
  await expect.poll(() => Boolean(stalled)).toBe(true);
  await page.clock.fastForward(31_000);
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await button(t.retry).click();
  await button(/^Ola,.*12:00/).click();
  await button('12:00').click();
  await button(t.book.next).click();
  const name = page.getByRole('textbox', { name: t.book.name, exact: true });
  await expect(name).toHaveAccessibleDescription('! ' + t.book.badName);
  await name.fill('Anna Nowak');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel(t.book.phone, { exact: true }).fill('600 100 200');
  await button(t.book.next).click();
  const confirm = button(t.book.reserve);
  await confirm.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect.poll(() => confirmations.length).toBe(1);
  await page.clock.fastForward(600_000);
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await confirmations[0]!.fulfill({
    json: {
      manageToken: 'test',
      appointment: {
        id: 'visit',
        status: 'confirmed',
        date,
        time: '12:00',
        service,
        staff: staff[0],
      },
    },
  });
  await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
  expect(confirmations).toHaveLength(1);
});

test('finishing the range keeps an explicitly selected empty day and offers the waitlist', async ({
  page,
}) => {
  const selected = '2027-01-13';
  const hint = { date, start: date + 'T11:00:00Z', time: '12:00', staffIds: ['Ola'] };
  const requests: Route[] = [];
  await page.route(base + '/availability?*', (route) => {
    if (!new URL(route.request().url()).searchParams.has('staffId'))
      return route.fulfill({ json: { slots: [hint] } });
    requests.push(route);
    if (requests.length === 1) return;
    const params = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: { slots: params.get('from') === date ? [hint] : [] } });
  });
  await page.goto(app.url + '/pl/b/studio-el?service=00000000-0000-4000-8000-000000000000');
  await page.getByRole('button', { name: /^Strzyżenie,/ }).click();
  await page.getByRole('button', { name: /^Ola,/ }).click();
  await expect.poll(() => requests.length).toBe(1);
  const day = page.getByRole('button', { name: formatDay(selected, 'pl'), exact: true });
  await day.click();
  await expect(page.getByRole('button', { name: t.waitlist.open })).toBeVisible();
  await requests[0]!.fulfill({ json: { slots: [hint] } });
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(t.book.noSlotsDay, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '12:00', exact: true })).toHaveCount(0);
});
