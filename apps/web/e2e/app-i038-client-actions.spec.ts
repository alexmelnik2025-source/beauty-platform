import { expect, test, type Page } from '@playwright/test';
import type {
  ClientAppointment,
  PublicLocation,
  Hold,
  ShippingOrder,
} from '../../mobile-client/src/api';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { expectFits } from './app-audit-client-fixture';
import { missingOrderEmail } from '../../mobile-client/src/screens/orderWords';
import { serveApp } from './mobile-app';
import { openClientTab } from './client-tabs';
import { mockClientMarket, mockEmptyBasket } from './market-fixture';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
const date = '2099-01-12';
const salon = {
  name: 'Studio I038',
  slug: 'studio-i038',
  addressLine: 'Polna 2',
  postalCode: '00-001',
  state: null,
  city: 'Warszawa',
  phone: null,
};
const service = {
  id: 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa',
  name: 'Strzyżenie',
  durationMinutes: 30,
  priceGrosze: 8000,
};
const staff = { id: 'ola', displayName: 'Ola' };
const wishQuestions = { mood: false, note: false, drinks: [] };
const slot = { date, time: '11:00', start: date + 'T10:00:00Z' };
const timezone = 'Europe/Warsaw';
const currency = 'PLN';
const email = 'anna@example.test';
const contact = { email, name: 'Anna Nowak', phone: '+48600100200' };
const location: PublicLocation = {
  ...salon,
  timezone,
  currency,
  defaultLocale: 'pl',
  languages: ['pl'],
  description: null,
  voucherOffer: null,
  bookingHorizonDays: 60,
  openingHours: [],
  todayHours: { date, intervals: [] },
  photos: [],
  wishQuestions,
  codeChannels: ['email'],
  categories: [],
  services: [
    {
      ...service,
      categoryId: null,
      description: null,
      priceFromGrosze: 8000,
      priceToGrosze: 8000,
      durationFromMinutes: 30,
      durationToMinutes: 30,
      wishPhotos: false,
    },
  ],
  staff: [
    {
      ...staff,
      handle: 'staff',
      skills: [],
      bio: null,
      languages: [],
      specialties: [],
      customSpecialty: null,
      serviceIds: [service.id],
      prices: [],
      photoUrl: null,
      rating: null,
      reviewCount: 0,
    },
  ],
};
const base = 'public/locations/' + salon.slug;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route('**/v1/' + path, (r) => r.fulfill({ json }));
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'i038'));
  await page.route('**/v1/**', (r) => r.abort());
  await mockClientMarket(page, 'i038');
  await mockEmptyBasket(page);
  await reply(page, 'client/me', {
    id: 'anna',
    email,
    locale: 'pl',
    receiveVisitSummary: false,
    birthday: null,
  });
  await reply(page, 'client/me/contact', contact);
  await reply(page, 'client/me/summary', {
    completed: 0,
    salons: 0,
    firstVisitAt: null,
    spent: [],
  });
  for (const path of ['waitlist', 'favorites', 'appointments?scope=*'])
    await reply(page, 'client/' + path, { items: [] });
  await reply(page, base + '/availability?*', {
    timezone,
    serviceId: service.id,
    durationMinutes: 30,
    slots: [{ ...slot, staffIds: [staff.id], discountPercent: null }],
  });
});
async function open(page: Page, path = '') {
  await page.goto(app.url + path);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
}
test('booking keeps the phone and lets the client repair a malformed name', async ({ page }) => {
  await reply(page, 'client/me/contact', { ...contact, name: { invalid: true } });

  await reply(page, base, location);
  const hold: Hold = {
    ...slot,
    holdId: 'hold',
    changeableUntil: slot.start,
    holdToken: 'i038',
    expiresAt: date + 'T07:10:00Z',
    end: date + 'T10:30:00Z',
    staffId: staff.id,
    staffName: staff.displayName,
    serviceName: service.name,
    priceGrosze: 8000,
    listPriceGrosze: null,
    happyHourPercent: null,
    currency,
  };
  await reply(page, base + '/holds', hold);
  await open(page, '/pl/b/' + salon.slug + '?service=' + service.id);
  await button(page, '11:00').click();
  await expect(page.getByText(t.book.badName)).toBeVisible();
  await expect(page.getByLabel('Telefon', { exact: true })).toHaveValue(contact.phone);
  await page.getByLabel('Imię i nazwisko', { exact: true }).fill(contact.name);
  await button(page, 'Dalej').click();
  await expectFits(button(page, 'Umów wizytę'));
  await expect(button(page, 'Umów wizytę')).toBeInViewport();
});
test('a malformed staff label leaves move and cancellation available', async ({ page }) => {
  const visit: ClientAppointment = {
    ...slot,
    time: '10:00',
    start: date + 'T09:00:00Z',
    end: date + 'T09:30:00Z',
    id: 'visit',
    status: 'confirmed',
    salon,
    staff,
    service,
    timezone,
    currency,
    discountGrosze: 0,
    coupons: [],
    canChange: true,
    changeableUntil: date + 'T08:30:00Z',
    awaitingApproval: false,
    wishes: { mood: null, drink: null, note: null },
    wishQuestions,
    canChangeWishes: false,
    bookAgain: null,
    canRate: false,
  };
  const broken = { ...visit, staff: { ...staff, displayName: { invalid: true } } };
  await reply(page, 'client/appointments?scope=upcoming', { items: [broken] });
  const path = 'client/appointments/visit';
  await reply(page, path, broken);
  await reply(page, path + '/photos', { items: [], deleteAfter: null });
  await reply(page, path + '/coupons', { tier: null, applied: [], available: [] });
  await reply(page, path + '/products', {
    currency,
    canChange: true,
    reservations: [],
    totalGrosze: 0,
    available: [],
  });
  await open(page);
  await openClientTab(page, 'visits');
  await expect(
    page.getByText('Brak imienia specjalisty · Studio I038', { exact: true }),
  ).toBeVisible();
  await button(page, /10:00 Strzyżenie, Studio I038/).click();
  await expect(
    page.getByText('Strzyżenie · Brak imienia specjalisty · 30 min', { exact: true }),
  ).toBeVisible();
  const v = t.visit;
  await button(page, v.move).click();
  await button(page, '11:00').click();
  await expectFits(button(page, v.moveYes));
  await button(page, v.moveYes).click({ trial: true });
  await button(page, v.moveNo).click();
  await button(page, v.moveClose).click();
  await button(page, v.cancel).click();
  await expectFits(button(page, v.cancelYes));
  await button(page, v.cancelYes).click({ trial: true });
  await button(page, v.cancelNo).click();
  await expect(button(page, v.move)).toBeEnabled();
});
test('a signed-in delivery does not depend on a broken read-only email', async ({ page }) => {
  await reply(page, base, location);
  await reply(page, 'client/me/contact', { ...contact, email: '' });
  await reply(page, 'client/shop/orders', { orders: [] });
  const productId = 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaa1';
  const delivery = {
    name: contact.name,
    phone: contact.phone,
    street: salon.addressLine,
    postalCode: salon.postalCode,
    city: salon.city,
    country: 'PL',
  };
  const order: ShippingOrder = {
    ...delivery,
    id: 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaa2',
    locationId: 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaa3',
    status: 'new',
    createdAt: date + 'T07:00:00Z',
    email,
    currency,
    paymentMethod: 'cod',
    shippingGrosze: 500,
    totalGrosze: 1700,
    carrier: null,
    trackingNumber: null,
    items: [{ productId, name: 'Serum', unitPriceGrosze: 1200, quantity: 1 }],
  };
  const orders: unknown[] = [];
  await page.route('**/v1/client/locations/' + salon.slug + '/shop/orders', (r) => {
    expect(r.request().method()).toBe('POST');
    orders.push(r.request().postDataJSON());
    return r.fulfill({ status: 201, json: order });
  });
  await reply(page, base + '/products', {
    currency,
    fulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 500,
    products: [
      {
        id: productId,
        name: 'Serum',
        priceGrosze: 1200,
        available: true,
        category: 'hair_care',
        brand: null,
        photoId: null,
        description: null,
        catalogProductId: null,
      },
    ],
  });
  await open(page, '/pl/b/' + salon.slug);
  await button(page, /^Serum/).click();
  await button(page, /^Dostawa kurierem/).click();
  await expect(page.getByText(missingOrderEmail.pl)).toBeVisible();
  for (const key of ['street', 'postalCode', 'city'] as const)
    await page
      .getByLabel(t.shipping[key], { exact: true })
      .fill(key === 'street' ? salon.addressLine : salon[key]);
  await expectFits(button(page, t.shipping.submit));
  await button(page, t.shipping.submit).click();
  await expect(page.getByRole('heading', { name: t.shipping.done })).toBeVisible();
  expect(orders).toEqual([
    {
      ...delivery,
      locale: 'pl',
      expectedShippingGrosze: 500,
      items: [{ productId, quantity: 1, expectedPriceGrosze: 1200 }],
    },
  ]);
});
