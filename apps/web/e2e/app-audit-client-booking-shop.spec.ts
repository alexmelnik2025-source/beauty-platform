import { cartText } from '../../mobile-client/src/shop';
import { recentMarketSalons, mockMarketSalon, salonStock } from './market-fixture';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';
import { auditLocales, enlargeText, expectFits } from './app-audit-client-fixture';

test.use({ viewport: { width: 320, height: 800 }, isMobile: true });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const salon = { slug: 'studio-dq', name: 'Studio DQ', addressLine: 'Bema 91', city: 'Warszawa' };
const locationUrl = '**/v1/public/locations/' + salon.slug;
const shopUrl = '**/v1/public/locations/' + salon.slug + '/products';
const product = {
  id: 'serum',
  name: 'Serum',
  priceGrosze: 4200,
  available: true,
};
test('iPhone Intl: Market, product, basket and salon products open with prices', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const cart = cartText.pl;
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await recentMarketSalons(page, salon);
  await mockMarketSalon(page, salon);
  await page.route(shopUrl, (route) => route.fulfill({ json: salonStock([product]) }));
  await page.goto(app.url);
  expect(
    await page.evaluate(() => [
      typeof Intl.NumberFormat.prototype.formatToParts,
      typeof Intl.PluralRules,
      typeof Intl.RelativeTimeFormat,
      typeof Intl.DisplayNames,
      typeof Intl.DateTimeFormat.prototype.formatToParts,
    ]),
  ).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'function']);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
  const row = page.getByRole('button', { name: /^Serum,/ });
  await expect(row).toContainText('42 zł');
  await row.click();
  const title = page.getByRole('heading', { name: product.name, exact: true });
  await expect(title).toBeVisible();
  await button(cart.pickup).click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: salon.name, exact: true }),
  ).toBeVisible();
  await button(cart.close).click();
  await page.getByRole('link', { name: salon.name, exact: true }).click();
  await expect(row).toContainText('42 zł');
  await row.click();
  await expect(title).toBeVisible();
  expect(errors).toEqual([]);
});

const service = {
  id: '22400000-0000-4000-8000-000000000001',
  name: 'Laminacja',
  durationMinutes: 45,
  priceGrosze: 9000,
  priceFromGrosze: 9000,
  priceToGrosze: 9000,
  wishPhotos: true,
};
const staff = ['Kaja', 'Ola'].map((name) => ({
  id: name,
  displayName: name,
  prices: [],
  serviceIds: [service.id],
  languages: [],
  specialties: [],
  rating: null,
  reviewCount: 0,
}));
const location = {
  ...salon,
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  categories: [],
  services: [service],
  staff,
  wishQuestions: { mood: true, drinks: ['tea'], note: true },
};

// Keep the API pending until the two presses are delivered, even on a fast CI runner.
async function doubleSubmit(page: Page, button: Locator, endpoint: string, json: object) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requests: unknown[] = [];
  await page.route(endpoint, async (route) => {
    requests.push(route.request().postDataJSON());
    await gate;
    await route.fulfill({ json });
  });
  try {
    await button.dblclick();
    await expect.poll(() => requests.length).toBe(1);
  } finally {
    release();
  }
  return requests;
}

async function signedIn(page: Page, locale: string) {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'test-client'));
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { name: null, phone: null } }),
  );
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'client@example.com', locale } }),
  );
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/appointments?scope=*', (r) => r.fulfill({ json: { items: [] } }));
}

for (const locale of auditLocales) {
  test.describe(locale, () => {
    test.use({ locale });
    const t = DICTIONARIES[locale];
    const b = t.book;

    async function openSalonSerum(page: Page) {
      await page.route(locationUrl + '/reviews*', (route) =>
        route.fulfill({
          json: {
            enabled: true,
            count: 0,
            average: null,
            items: [],
            stars: [],
            staff: [],
            nextBefore: null,
          },
        }),
      );
      await page.getByRole('link', { name: salon.name, exact: true }).click();
      // The reviews placeholder above the shop changes height when the response arrives.
      await expect(
        page.getByRole('region', { name: t.salonReviews.title }).getByRole('status'),
      ).toHaveText(t.salonReviews.empty);
      await page.getByRole('button', { name: /^Serum,/ }).click();
    }

    test('shop search recovers offline and one pickup follows one signed-in booking', async ({
      page,
    }) => {
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      await signedIn(page, locale);
      await recentMarketSalons(page, salon);
      let empty = true;
      let offline = false;
      await page.route(shopUrl, (route) =>
        offline
          ? route.abort('internetdisconnected')
          : route.fulfill({ json: salonStock(empty ? [] : [product]) }),
      );
      await page.route(locationUrl, (r) =>
        r.fulfill({
          json: {
            ...location,
            photos: [],
            languages: [],
            openingHours: [],
            todayHours: { date: '2027-01-12', intervals: [] },
          },
        }),
      );
      const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      const slot = {
        time: '10:00',
        date,
        start: date + 'T09:00:00Z',
        staffIds: ['Kaja'],
        discountPercent: 20,
      };
      await page.route(locationUrl + '/availability?*', (r) =>
        r.fulfill({ json: { slots: [slot] } }),
      );
      const hold = {
        ...slot,
        holdId: 'audit-hold',
        holdToken: 'test-hold',
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        serviceName: service.name,
        staffName: 'Kaja',
        priceGrosze: 7200,
        listPriceGrosze: 9000,
        happyHourPercent: 20,
        currency: 'PLN',
      };
      const heldUrl = '**/v1/public/holds/' + hold.holdId;
      let photosReads = 0;
      await page.route(heldUrl + '/photos', (r) =>
        ++photosReads === 1 ? r.abort('internetdisconnected') : r.fulfill({ json: { items: [] } }),
      );
      const pickups: unknown[] = [];
      await page.route('**/v1/public/appointments/test-visit/products', (r) => {
        pickups.push(r.request().postDataJSON());
        return r.fulfill({ json: {} });
      });

      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
      const heading = (name: string) => page.getByRole('heading', { name, exact: true });
      await enlargeText(heading('Market'));
      await expect(page.getByRole('status')).toHaveText(t.shop.empty);
      await expectFits(page.getByRole('status'));
      offline = true;
      empty = false;
      await openClientTab(page, 'home');
      await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
      const search = page.getByLabel(t.shop.search, { exact: true });
      await search.fill(product.name);
      await expect(page.getByRole('alert')).toHaveText(t.error.network);
      await expect(search).toHaveValue(product.name);

      offline = false;
      await button(t.retry).click();
      await button(/^Serum,/).click();
      await expectFits(heading(product.name));
      await button(cartText[locale].pickup).click();
      await expect(
        page.getByRole('dialog').getByRole('heading', { name: salon.name, exact: true }),
      ).toBeVisible();
      await expect(button(t.shop.bookAndPickUp)).toHaveCount(0);
      await button(cartText[locale].close).click();
      await openSalonSerum(page);
      await button(t.shop.bookAndPickUp + ': ' + salon.name).click();
      await expectFits(heading(b.pickService));
      await button(/^Laminacja,/).click();
      await expectFits(heading(b.chooseMaster));
      await button(/^Kaja(,|$)/).click();
      await expectFits(heading(b.pickTime));
      const discountedTime = button(/^10:00.*−20%$/);
      await expectFits(discountedTime);
      await expect(discountedTime.getByText(/90/)).toHaveCSS(
        'text-decoration-line',
        'line-through',
      );
      const holds = await doubleSubmit(page, discountedTime, locationUrl + '/holds', hold);
      await page.getByRole('textbox', { name: b.name, exact: true }).fill('Alex Nowak');
      await page.getByRole('textbox', { name: b.phone, exact: true }).fill('600100200');
      await expect(page.getByRole('checkbox', { name: b.acceptTerms })).toHaveCount(0);
      await button(b.next).click();
      // The wishes are a row of the summary, not a step before it.
      await page.getByTestId('summary-wishes').click();
      await button(t.wishStep.photosQ).click();
      const photos = page.getByRole('region', { name: t.wishStep.photosQ });
      await expect(photos.getByRole('alert')).toHaveText(t.error.network);
      await photos.getByRole('button', { name: t.retry }).click();
      await expect(photos.getByRole('button', { name: t.wishStep.photosAdd })).toBeEnabled();
      await expectFits(photos.getByRole('heading'));
      const note = page.getByRole('textbox', { name: t.wishStep.noteQ });
      await note.fill('Bez lakieru');
      await button(b.next).click();
      const confirmations = await doubleSubmit(
        page,
        button(b.reserve),
        '**/v1/client/holds/' + hold.holdId + '/confirm',
        {
          manageToken: 'test-visit',
          appointment: {
            id: 'visit',
            status: 'confirmed',
            ...slot,
            service: { name: service.name },
            staff: { displayName: 'Kaja' },
          },
        },
      );
      await expectFits(heading(b.doneTitle));
      await expect(page.getByRole('status')).toContainText(
        fill(t.visitProducts.brought, { n: '1' }),
      );
      expect(holds).toEqual([expect.objectContaining({ serviceId: service.id, staffId: 'Kaja' })]);
      expect(confirmations).toEqual([
        expect.objectContaining({
          name: 'Alex Nowak',
          phone: '+48600100200',
          locale,
          wishes: { mood: null, drink: null, note: 'Bez lakieru' },
        }),
      ]);
      expect(pickups).toEqual([{ productId: product.id, quantity: 1 }]);
      expect(photosReads).toBe(2);
    });

    test('pickup waits for the existing visits, including after an offline failure', async ({
      page,
    }) => {
      await recentMarketSalons(page, salon);
      await signedIn(page, locale);
      await page.route(shopUrl, (r) => r.fulfill({ json: salonStock([product]) }));
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
      const row = page.getByRole('button', { name: /^Serum,/ });
      await expect(row).toBeVisible();
      await mockMarketSalon(page, salon);
      const upcomingUrl = '**/v1/client/appointments?scope=upcoming';
      const upcoming = {
        id: 'existing-visit',
        salon,
        status: 'confirmed',
        timezone: location.timezone,
        start: new Date(Date.now() + 86400000).toISOString(),
      };
      await page.route(upcomingUrl, (r) => r.fulfill({ json: { items: [upcoming] } }));
      let pending!: () => void;
      const gate = new Promise<void>((r) => {
        pending = r;
      });
      const bookNew = page.getByRole('button', { name: t.shop.bookAndPickUp, exact: false });
      const reserve = page
        .getByRole('button')
        .filter({ hasText: t.shop.reserve.split('{when}')[0]!.trim() });
      // The Market card offers the same visit: its own read comes before the salon's one.
      await row.click();
      await expect(reserve).toBeEnabled();
      let attempts = 0;
      await page.route(
        upcomingUrl,
        async (r) => {
          attempts++;
          await gate;
          await r.abort('internetdisconnected');
        },
        { times: 1 },
      );
      try {
        await openSalonSerum(page);
        await enlargeText(page.getByRole('heading', { name: product.name, exact: true }));
        await expect.poll(() => attempts).toBe(1);
        await expect(bookNew).toHaveCount(0);
        await expect(reserve).toHaveCount(0);
      } finally {
        pending();
      }
      await expect(page.getByRole('alert')).toHaveText(t.error.network);
      await expect(bookNew).toHaveCount(0);
      await expect(reserve).toHaveCount(0);
      await page.getByRole('button', { name: t.retry }).click();
      await expectFits(reserve);
      await expect(reserve).toBeEnabled();
      await expect(
        page.getByText(salon.name, { exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await expect(reserve).toHaveAccessibleName(new RegExp(product.name + ': ' + salon.name));
      await expect(
        page.getByRole('button', { name: cartText[locale].pickup, exact: true }),
      ).toHaveCount(0);
      await expect(bookNew).toHaveCount(0);
    });

    test('waitlist retains the name offline and submits one request on retry', async ({ page }) => {
      await signedIn(page, locale);
      await page.route(locationUrl, (r) => r.fulfill({ json: { ...location, staff: [staff[0]] } }));
      await page.route(locationUrl + '/availability?*', (r) => r.fulfill({ json: { slots: [] } }));
      await page.goto(app.url + '/b/' + salon.slug + '?service=' + service.id);
      await enlargeText(page.getByRole('heading', { name: b.pickTime, exact: true }));
      await page.getByRole('button', { name: t.waitlist.open }).click();
      const day = page
        .getByRole('button', { name: new RegExp('^' + t.waitlist.wait + ':') })
        .first();
      await day.click();
      const name = page.getByRole('textbox', { name: b.name, exact: true });
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      await expectFits(page.getByRole('alert').filter({ hasText: t.waitlist.nameNeeded }));
      await name.fill('Alex Nowak');
      const waitUrl = '**/v1/client/waitlist/locations/' + salon.slug;
      await page.route(waitUrl, (r) => r.abort('internetdisconnected'), { times: 1 });
      await day.click();
      await expect(page.getByRole('alert')).toHaveText(t.error.network);
      await expect(name).toHaveValue('Alex Nowak');
      const requests = await doubleSubmit(
        page,
        page.getByRole('button', { name: t.retry }),
        waitUrl,
        { alreadyWaiting: false },
      );
      await expect(day).toHaveAttribute('aria-pressed', 'true');
      await expectFits(page.getByRole('status'));
      expect(requests).toEqual([
        expect.objectContaining({ serviceId: service.id, name: 'Alex Nowak', locale }),
      ]);
    });

    test('empty services and empty availability explain the next step', async ({ page }) => {
      await signedIn(page, locale);
      let acceptingBookings = false;
      await page.route(locationUrl, (r) =>
        r.fulfill({
          json: {
            ...location,
            services: acceptingBookings ? [service] : [],
            staff: acceptingBookings ? [staff[0]] : [],
          },
        }),
      );
      await page.route(locationUrl + '/availability?*', (r) => r.fulfill({ json: { slots: [] } }));
      const link = app.url + '/b/' + salon.slug + '?service=' + service.id;
      await page.goto(link);
      await enlargeText(page.getByRole('heading', { name: b.pickService, exact: true }));
      await expectFits(page.getByText(b.salonClosed, { exact: true }));
      acceptingBookings = true;
      await page.reload();
      await enlargeText(page.getByRole('heading', { name: b.pickTime, exact: true }));
      await expectFits(page.getByText(b.noSlotsAtAll, { exact: true }));
      await page.getByRole('button', { name: t.waitlist.open }).click();
      await expectFits(page.getByRole('heading', { name: t.waitlist.title, exact: true }));
    });
  });
}
