import type { Page } from '@playwright/test';
import type { ClientAppointment } from '../../mobile-client/src/api';
import { mockBookingAccount } from './booking-account';

export async function mockBookingSteps(
  page: Page,
  time = '11:00',
  wishQuestions: ClientAppointment['wishQuestions'] = { note: true, mood: true, drinks: [] },
  wishPhotos = false,
  session: 'guest' | 'signed-in' = 'signed-in',
  locale = 'pl',
) {
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], salons: [] } }));
  if (session === 'signed-in') await mockBookingAccount(page, locale);
  const serviceId = 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa';
  const date = '2027-01-12';
  const service = {
    id: serviceId,
    name: 'Strzyżenie',
    durationMinutes: 30,
    priceGrosze: 8000,
    priceFromGrosze: 8000,
    priceToGrosze: 8000,
    wishPhotos,
  };
  const staff = ['Ola', 'Jan'].map((displayName) => ({
    id: displayName,
    displayName,
    prices: [],
    serviceIds: [serviceId],
    specialties: [],
    languages: [],
    rating: 4.8,
    reviewCount: 5,
  }));
  const base = '**/v1/public/locations/studio-nz';
  const slot = { date, time, start: date + 'T' + time + ':00+01:00', staffIds: ['Ola'] };
  await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
  await page.route(base, (r) =>
    r.fulfill({
      json: {
        slug: 'studio-nz',
        name: 'Studio NZ',
        addressLine: 'Marszałkowska 1',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        services: [service],
        categories: [],
        staff,
        wishQuestions,
      },
    }),
  );
  await page.route(base + '/products', (r) =>
    r.fulfill({ json: { currency: 'PLN', fulfillment: [], products: [] } }),
  );
  await page.route(base + '/availability?*', (r) => r.fulfill({ json: { slots: [slot] } }));
  await page.route(base + '/holds', (r) =>
    r.fulfill({
      json: {
        ...slot,
        holdId: 'nz',
        holdToken: 'token',
        expiresAt: new Date(date + 'T07:10:00Z').toISOString(),
        staffName: 'Ola',
        serviceName: service.name,
        currency: 'PLN',
        priceGrosze: 8000,
        listPriceGrosze: null,
      },
    }),
  );
  return {
    path: '/' + locale + '/b/studio-nz?service=' + serviceId,
    slot,
    service,
    staff: staff[0]!,
  };
}
