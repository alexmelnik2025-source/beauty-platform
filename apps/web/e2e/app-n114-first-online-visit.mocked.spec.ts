import { expect, test, type Page } from '@playwright/test';
import type { BookingConfirmed } from '@beauty/api-client';
import { formatPrice } from '../../mobile-client/src/format';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { DICTIONARIES as clientWords } from '../../mobile-client/src/i18n';
import { weekdayName } from '../../mobile-business/src/day';
import type { ServiceList, StaffList, WorkingHours } from '../../mobile-business/src/api';
import { auditBase, installAuditSession, salon, useAuditPreview } from './audit-business';
import { serveApp } from './mobile-app';
import { salonVisit } from './visit-fixture';
import { setHours } from './schedule-form';
import { mockBookingAccount } from './booking-account';

const ownerUrl = useAuditPreview();
let client: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  client = await serveApp('mobile-client');
});
test.afterAll(() => client?.server.close());
const date = '2027-01-12';
const now = new Date(date + 'T07:00:00Z');
const base = '**' + auditBase;
const serviceId = 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

type Language = 'pl' | 'de';

// The owner starts with an account only. Each reload reads back the preceding writes.
async function newSalon(page: Page, locale: Language) {
  await page.clock.setFixedTime(now);
  await installAuditSession(page, 'owner');
  const org = {
    id: 'org',
    role: 'owner',
    name: 'Studio Fala',
    country: 'PL',
    nip: null,
    address: null,
  };
  const location = { ...salon, slug: 'fala' };
  let companyCreated = false,
    opened = false;
  const staff: StaffList = [];
  const services: ServiceList = [];
  let weekly: WorkingHours['weekly'] = [];
  const appointments: ReturnType<typeof salonVisit>[] = [];

  await page.route(base + '/reports/till-close?*', (r) =>
    r.fulfill({
      json: {
        date,
        currency: location.currency,
        expectedCashGrosze: 0,
        visitsCashGrosze: 0,
        visitsProductsGrosze: 0,
        visitsVoucherGrosze: 0,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        otherPayments: [],
        movements: [],
        close: null,
        unclosedDay: null,
      },
    }),
  );
  await page.route(base + '/reports?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        scope: 'location',
        location: { currency: location.currency },
        totals: {
          visits: appointments.length,
          paid: 0,
          revenueGrosze: 0,
          averageTicketGrosze: 0,
          completed: 0,
          upcoming: appointments.length,
          noShow: 0,
          cancelledByClient: 0,
          cancelledBySalon: 0,
          clients: appointments.length,
          newClients: appointments.length,
          online: appointments.length,
        },
      },
    }),
  );
  await page.route(base + '/photos/profile', (r) =>
    r.fulfill({
      json: {
        cover: false,
        salon: false,
        description: false,
        address: true,
        hours: true,
        services: true,
        portraits: false,
        images: false,
        portfolio: false,
      },
    }),
  );

  await page.route('**/v1/me', (r) =>
    r.fulfill({
      json: { user: { id: 'owner', locale }, organizations: companyCreated ? [org] : [] },
    }),
  );
  await page.route('**/v1/organizations', (r) => {
    expect(r.request().postDataJSON()).toMatchObject({ name: org.name });
    companyCreated = true;
    return r.fulfill({ status: 201, json: org });
  });
  await page.route('**/v1/organizations/org', (r) => r.fulfill({ json: org }));
  await page.route('**/v1/organizations/org/locations', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: opened ? [location] : [] });
    expect(companyCreated).toBe(true);
    expect(r.request().method()).toBe('POST');
    Object.assign(location, r.request().postDataJSON());
    opened = true;
    return r.fulfill({ status: 201, json: location });
  });
  await page.route(base, (r) => {
    if (r.request().method() === 'PATCH') {
      Object.assign(location, r.request().postDataJSON());
      location.version++;
    }
    return r.fulfill({ json: location });
  });
  await page.route(base + '/legal-templates', (r) =>
    r.fulfill({
      json: {
        bookingTerms: 'Regulamin {NIP}',
        privacyPolicy: 'Polityka {NIP}',
        missing: ['{NIP}'],
      },
    }),
  );
  await page.route(base + '/staff-prices', (r) =>
    r.fulfill({ json: { prices: [], durations: [] } }),
  );
  for (const path of ['/service-categories', '/staff/staff/time-off'])
    await page.route(base + path, (r) => r.fulfill({ json: [] }));
  await page.route(base + '/services', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: services });
    services.push({
      id: serviceId,
      active: true,
      sortOrder: 0,
      version: 1,
      staffIds: [],
      ...r.request().postDataJSON(),
    });
    return r.fulfill({ status: 201, json: services[0] });
  });
  await page.route(base + '/staff', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: staff });
    staff.push({
      id: 'staff',
      active: true,
      languages: [],
      specialties: [],
      version: 1,
      ...r.request().postDataJSON(),
    });
    return r.fulfill({ status: 201, json: staff[0] });
  });
  await page.route(base + '/staff/staff/working-hours', (r) => {
    if (r.request().method() === 'PUT') weekly = r.request().postDataJSON().days;
    return r.fulfill({ json: { timezone: location.timezone, weekly, overrides: [] } });
  });
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location,
        staff: staff.map((person) => ({
          ...person,
          days: [{ date, intervals: weekly.find((d) => d.weekday === 2)?.intervals ?? [] }],
        })),
        appointments,
        timeOff: [],
        blocks: [],
      },
    }),
  );

  return {
    org,
    location,
    staff,
    services,
    appointments,
    get weekly() {
      return weekly;
    },
  };
}

// The public link uses the service and specialist created by the owner.
// Only confirmation of the held slot adds a visit to the owner's calendar.
async function bookOnline(
  guest: Page,
  locale: Language,
  state: Awaited<ReturnType<typeof newSalon>>,
) {
  const { location, staff, services, appointments } = state;
  const b = clientWords[locale].book;
  await guest.clock.setFixedTime(now);
  await guest.route('**/v1/**', (r) => r.fulfill({ json: { items: [], salons: [] } }));
  await mockBookingAccount(guest, locale);
  const path = '**/v1/public/locations/' + location.slug;
  const person = staff[0]!;
  const service = services[0]!;
  const visit = salonVisit(date);
  const wishQuestions = { note: false, mood: false, drinks: [] };
  const slot = { date, time: visit.time, start: visit.start, staffIds: [person.id] };
  await guest.route(path, (r) =>
    r.fulfill({
      json: {
        slug: location.slug,
        name: location.name,
        addressLine: location.addressLine,
        city: location.city,
        currency: location.currency,
        timezone: location.timezone,
        services: [
          { ...service, priceFromGrosze: service.priceGrosze, priceToGrosze: service.priceGrosze },
        ],
        categories: [],
        staff: [{ ...person, prices: [] }],
        wishQuestions,
      },
    }),
  );
  await guest.route(path + '/products', (r) =>
    r.fulfill({ json: { currency: location.currency, fulfillment: [], products: [] } }),
  );
  await guest.route(path + '/availability?*', (r) => r.fulfill({ json: { slots: [slot] } }));
  let held = false;
  await guest.route(path + '/holds', (r) => {
    expect(r.request().postDataJSON()).toMatchObject({
      serviceId: service.id,
      staffId: person.id,
      start: slot.start,
    });
    held = true;
    return r.fulfill({
      json: {
        ...slot,
        holdId: 'first',
        holdToken: 'token',
        expiresAt: date + 'T07:10:00Z',
        staffName: person.displayName,
        serviceName: service.name,
        currency: location.currency,
        priceGrosze: service.priceGrosze,
        listPriceGrosze: null,
      },
    });
  });
  await guest.route('**/v1/client/holds/first/confirm', (r) => {
    expect(held).toBe(true);
    const body = r.request().postDataJSON();
    expect(body).toMatchObject({
      holdToken: 'token',
      name: 'Mira Fala',
      phone: '+48600100200',
      locale,
    });
    const { name, phone } = body;
    const appointment = {
      ...visit,
      firstVisit: true,
      service: { id: service.id, name: service.name },
      staff: { id: person.id, displayName: person.displayName },
      customer: { id: 'booking-client', name, phone, email: null, birthdayToday: false },
      priceGrosze: service.priceGrosze,
    };
    appointments.push(appointment);
    const { id, status, start, end, time, awaitingApproval } = appointment;
    const { slug, addressLine, city, postalCode, currency, timezone } = location;
    const confirmed: BookingConfirmed = {
      appointment: {
        id,
        status,
        start,
        end,
        date,
        time,
        awaitingApproval,
        currency,
        timezone,
        discountGrosze: 0,
        service: {
          ...appointment.service,
          durationMinutes: service.durationMinutes,
          priceGrosze: service.priceGrosze,
        },
        staff: appointment.staff,
        salon: {
          name: location.name,
          slug,
          addressLine,
          city,
          postalCode,
          state: null,
          phone: null,
        },
        changeableUntil: date + 'T09:00:00Z',
        canChange: true,
        wishes: { mood: null, drink: null, note: null },
        wishQuestions,
        canChangeWishes: true,
      },
      manageToken: 'first',
      signedIn: true,
      accountCreated: false,
    };
    return r.fulfill({ json: confirmed });
  });
  await guest.goto(client.url + '/' + locale + '/b/' + location.slug + '?service=' + service.id);
  await button(guest, slot.time).click();
  await guest.getByLabel(b.name, { exact: true }).fill('Mira Fala');
  await guest.getByLabel(b.phone, { exact: true }).fill('600100200');
  await button(guest, b.next).click();
  await button(guest, b.reserve).click();
  await expect(guest.getByRole('heading', { name: b.doneTitle })).toBeVisible();
  await expect(
    guest.getByText('Fala Cut · Ola · ' + formatPrice(8000, 'PLN', locale), { exact: true }),
  ).toBeVisible();
  expect(appointments).toHaveLength(1);
}

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const)
      test.describe([locale, width, colorScheme].join(' '), () => {
        test.use({ viewport: { width, height: 844 }, isMobile: true, locale, colorScheme });
        test('N114: owner opens a new salon and receives its first online booking', async ({
          page,
          context,
        }) => {
          const t = DICTIONARIES[locale];
          const tap = (name: string) => button(page, name).click();
          const fill = (name: string, value: string) =>
            page.getByRole('textbox', { name, exact: true }).fill(value);

          const state = await newSalon(page, locale);
          const { org, location, staff, services } = state;
          await page.goto(ownerUrl());
          await tap(t.salons.create);
          await fill(t.newSalon.orgName, org.name);
          await fill(t.newSalon.locationName, 'Fala');
          await fill(t.salon.address, 'Falowa 12');
          await fill(t.salon.city, 'Warszawa');
          await fill(t.salon.postalCode, '00123');
          await tap(t.newSalon.create);
          const card = page.getByRole('group', { name: t.setup.title });
          async function step(key: keyof typeof t.setup.steps) {
            await card.getByRole('button', { expanded: false }).click();
            if (key === 'online')
              await expect(card.getByRole('button', { name: t.setup.go })).toHaveCount(1);
            await tap(t.setup.go + ': ' + t.setup.steps[key] + ' — ' + t.setup.todoLabel);
          }
          await step('services');
          expect(location).toMatchObject({
            name: 'Fala',
            addressLine: 'Falowa 12',
            postalCode: '00-123',
            state: null,
            onlineBookingEnabled: false,
          });
          await tap(t.services.addService);
          await fill(t.services.name, 'Fala Cut');
          await fill(t.services.price.replace('{currency}', 'zł'), '80');
          await tap(t.services.save);
          await expect(button(page, 'Fala Cut')).toBeVisible();
          expect(services).toMatchObject([
            { name: 'Fala Cut', priceGrosze: 8000, durationMinutes: 30 },
          ]);
          await page.reload();
          await step('team');
          await tap(t.staffProfile.add);
          await fill(t.staffProfile.newName, 'Ola');
          await tap(t.staffProfile.create);
          await setHours(page, weekdayName(2, locale), '09:00', '18:00', t);
          await tap(t.schedule.saveWeek);
          await expect
            .poll(() => state.weekly)
            .toContainEqual({ weekday: 2, intervals: [{ start: '09:00', end: '18:00' }] });
          expect(staff).toMatchObject([{ displayName: 'Ola', serviceIds: [serviceId] }]);
          await page.reload();
          await step('legal');
          const w = t.settings;
          await tap(w.legal.title);
          for (const [title, copy] of [
            [w.legal.terms, 'Prosimy o punktualność.'],
            [w.legal.privacy, 'Dane służą wyłącznie do obsługi wizyty.'],
          ] as const) {
            await tap(title);
            await tap(w.legal.edit);
            await fill(title, copy);
            await tap(w.save);
            await expect(page.getByText(copy, { exact: true })).toBeVisible();
            await tap('‹ ' + w.back);
          }
          await page.reload();
          await step('online');

          await tap(t.salon.online);
          await page.getByRole('switch', { name: t.salon.online }).click();
          await tap(w.save);
          await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
          expect(location.onlineBookingEnabled).toBe(true);
          expect(location.bookingTerms).toBe('Prosimy o punktualność.');
          expect(location.privacyPolicy).toBe('Dane służą wyłącznie do obsługi wizyty.');

          const guest = await context.newPage();
          await bookOnline(guest, locale, state);
          await page.reload();
          const booked = page.getByTestId('calendar-visit-visit');
          await expect(booked).toBeVisible();
          await expect(
            booked.getByRole('button', { name: '12:00 Mira Fala · Fala Cut' }),
          ).toBeVisible();
          await expect(card).toHaveCount(0);
          for (const phone of [page, guest])
            expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        });
      });
