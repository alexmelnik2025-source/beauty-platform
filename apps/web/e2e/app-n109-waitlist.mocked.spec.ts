import { expect, test, type Locator, type Page } from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { waitlistOfferWords } from '../../mobile-client/src/screens/waitlistOfferWords';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const date = '2027-01-16';
const service = {
  id: '00000000-0000-4000-8000-000000000109',
  name: 'Fala',
  durationMinutes: 30,
  priceGrosze: 7000,
  priceFromGrosze: 7000,
  priceToGrosze: 7000,
};
const staff = {
  id: 'ola',
  displayName: 'Ola',
  serviceIds: [service.id],
  languages: [],
  prices: [],
};
const salon = {
  name: 'Studio N109',
  slug: 'studio',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  addressLine: '',
  postalCode: '',
  city: '',
  phone: null,
};
const entry = {
  id: 'entry',
  date,
  salon,
  serviceName: service.name,
  serviceId: service.id,
  staffName: staff.displayName,
  staffId: staff.id,
  autoBook: false,
};
const visit = {
  id: 'booked',
  date,
  time: '14:00',
  start: date + 'T13:00:00Z',
  end: date + 'T13:30:00Z',
  timezone: salon.timezone,
  salon,
  service,
  staff,
  status: 'confirmed',
  currency: 'PLN',
  coupons: [],
  wishes: {},
  wishQuestions: { drinks: [] },
};

async function checkWidth(element: Locator, width: number) {
  await expect(element).toBeVisible();
  await expect
    .poll(() =>
      element.evaluate((el, w) => {
        const box = el.getBoundingClientRect();
        return (
          box.left >= -1 &&
          box.right <= w + 1 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          document.documentElement.scrollWidth === w
        );
      }, width),
    )
    .toBe(true);
}

async function checkWaitlist(page: Page, locale: 'pl' | 'de', width: number) {
  const t = DICTIONARIES[locale];
  const words = waitlistOfferWords[locale];
  const day = formatDay(date, locale);
  const base = '**/v1/public/locations/studio';
  const list = '**/v1/client/waitlist';
  let joined = false;
  let booked = false;
  let offer: { time: string; expiresAt: string } | null = null;
  const writes: string[] = [];
  await page.clock.setFixedTime(new Date('2027-01-15T08:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'n109-client'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { id: 'anna', email: 'anna@example.test', locale } }),
  );
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { name: null, phone: null } }),
  );
  await page.route('**/v1/public/locations?*', (r) =>
    r.fulfill({ json: { items: [], openNowCount: 0 } }),
  );
  await page.route(base, (r) =>
    r.fulfill({ json: { ...salon, services: [service], staff: [staff] } }),
  );
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({ json: { durationMinutes: 30, slots: [] } }),
  );
  await page.route('**/v1/client/appointments?scope=*', (r) =>
    r.fulfill({
      json: { items: booked && r.request().url().endsWith('upcoming') ? [visit] : [] },
    }),
  );
  await page.route('**/v1/client/appointments/booked/products', (r) =>
    r.fulfill({
      json: {
        currency: 'PLN',
        canChange: false,
        reservations: [],
        available: [],
        totalGrosze: 0,
      },
    }),
  );
  await page.route(list + '/locations/studio', (r) => {
    expect(r.request().method()).toBe('POST');
    expect(r.request().postDataJSON()).toMatchObject({
      name: 'Anna',
      serviceId: service.id,
      staffId: staff.id,
      date,
      locale,
      acceptTerms: true,
    });
    writes.push('join');
    joined = true;
    return r.fulfill({ json: { date, alreadyWaiting: false, status: 'waiting' } });
  });
  await page.route(list, (r) => {
    const current = {
      ...entry,
      status: offer ? 'offered' : 'waiting',
      offer: offer && {
        ...offer,
        date,
        durationMinutes: 30,
        staffName: staff.displayName,
        needsPhone: true,
      },
    };
    return r.fulfill({ json: { items: joined && !booked ? [current] : [] } });
  });
  await page.route(list + '/entry/*', (r) => {
    const action = r.request().url().split('/').pop();
    expect(r.request().method()).toBe('POST');
    expect(offer).not.toBeNull();
    expect(action).toBe(offer?.time === '12:00' ? 'decline' : 'confirm');
    booked = action === 'confirm';
    expect(r.request().postDataJSON()).toEqual(booked ? { phone: '+48600111222' } : {});
    writes.push(action + ' ' + offer?.time);
    offer = null;
    return r.fulfill({
      json: { ...entry, status: booked ? 'booked' : 'waiting', offer: null },
    });
  });

  await page.goto(app.url + '/' + locale + '/b/studio?service=' + service.id);
  await page.getByRole('button', { name: t.waitlist.open }).click();
  const panel = page.getByRole('region', { name: t.waitlist.title });
  await enlargeText(panel.getByRole('heading'), width);
  await panel.getByRole('textbox', { name: t.book.name }).fill('Anna');
  const join = panel.getByRole('button', {
    name: t.waitlist.wait + ': ' + day,
    exact: true,
  });
  await checkWidth(join, width);
  await join.click();
  await expect(join).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('status')).toHaveText(fill(t.waitlist.joined, { day }));

  const waiting = page.getByText(t.waitlist.waiting, { exact: true });
  const confirm = page.getByRole('button', { name: words.confirm, exact: true });
  const decline = page.getByRole('button', { name: words.decline, exact: true });
  const appointment = page.getByRole('button', { name: '14:00 Fala, Studio N109' });
  async function openVisits() {
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await enlargeText(page.getByText(service.name, { exact: true }), width);
  }
  async function showOffer(time: string, minute: string) {
    offer = { time, expiresAt: '2027-01-15T08:' + minute + ':00Z' };
    await openVisits();
    await checkWidth(
      page.getByText(fill(words.offerCard, { day, time, until: '09:' + minute })),
      width,
    );
    await checkWidth(confirm, width);
    await checkWidth(decline, width);
  }
  async function stillWaiting(message: string) {
    await checkWidth(page.getByText(message), width);
    await expect(waiting).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(decline).toHaveCount(0);
    await expect(appointment).toHaveCount(0);
  }

  await openVisits();
  await expect(waiting).toBeVisible();
  await showOffer('12:00', '15');
  await decline.click();
  await stillWaiting(words.declinedStay);

  await showOffer('13:00', '30');
  // The server releases the hold as the deadline passes on the open screen.
  offer = null;
  await page.clock.setFixedTime(new Date('2027-01-15T08:30:00Z'));
  await stillWaiting(words.offerGone);
  expect(writes).toEqual(['join', 'decline 12:00']);

  await showOffer('14:00', '45');
  await page.getByRole('textbox', { name: t.book.phone }).fill('+48600111222');
  await confirm.click();
  await checkWidth(appointment, width);
  await expect(page.getByText(t.waitlist.title, { exact: true })).toHaveCount(0);
  expect(writes).toEqual(['join', 'decline 12:00', 'confirm 14:00']);
}

for (const locale of ['pl', 'de'] as const) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N109 ${locale} ${width}px ${colorScheme}`, () => {
        test.use({
          locale: locale === 'pl' ? 'pl-PL' : 'de-DE',
          viewport: { width, height: 844 },
          isMobile: true,
          colorScheme,
        });
        test('join, decline, miss the deadline and book the next opening', async ({ page }) => {
          await checkWaitlist(page, locale, width);
        });
      });
    }
  }
}
