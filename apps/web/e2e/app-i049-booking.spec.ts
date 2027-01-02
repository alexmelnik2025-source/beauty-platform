import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addDays } from '../../mobile-client/src/api';
import { formatDay } from '../../mobile-client/src/format';
import { serveApp } from './mobile-app';

test.use({ isMobile: true, viewport: { width: 320, height: 800 } });

test('changing booking days reuses calendar labels and confirms the selected time', async ({
  page,
}) => {
  const today = '2027-01-12';
  const timezone = 'Europe/Warsaw';
  const currency = 'PLN';
  const salon = {
    slug: 'studio-i049',
    name: 'Studio I049',
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
    phone: null,
  };
  const service = { id: randomUUID(), name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 };
  const staff = Array.from({ length: 15 }, (_, i) => ({
    id: randomUUID(),
    displayName: 'Anna ' + (i + 1),
    bio: null,
    languages: [],
    specialties: [],
    customSpecialty: null,
    serviceIds: [service.id],
    prices: [],
    photoUrl: null,
    rating: null,
    reviewCount: 0,
  }));
  const wishQuestions = { mood: false, note: false, drinks: [] };
  const intervals = [{ start: '09:00', end: '17:00' }];
  const base = '**/v1/public/locations/' + salon.slug;
  const clients = Array.from({ length: 500 }, () => randomUUID());
  const email = 'anna@example.com';
  await page.clock.setFixedTime(new Date(today + 'T07:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'booking-test'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({
      json: { id: clients[0], email, locale: 'pl', receiveVisitSummary: false, birthday: null },
    }),
  );
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { email, name: 'Anna Nowak', phone: '+48600100200' } }),
  );
  await page.route('**/v1/client/appointments?scope=*', (r) => r.fulfill({ json: { items: [] } }));
  await page.route(base, (r) =>
    r.fulfill({
      json: {
        ...salon,
        timezone,
        currency,
        defaultLocale: 'pl',
        languages: ['pl'],
        description: null,
        voucherOffer: null,
        openingHours: Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, intervals })),
        todayHours: { date: today, intervals },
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
        staff,
      },
    }),
  );
  await page.route(base + '/reviews*', (r) =>
    r.fulfill({
      json: {
        enabled: true,
        count: 0,
        average: null,
        stars: [0, 0, 0, 0, 0],
        staff: [],
        items: [],
        nextBefore: null,
      },
    }),
  );
  const products = Array.from({ length: 300 }, (_, i) => ({
    id: randomUUID(),
    name: 'Wosk ' + i,
    brand: null,
    priceGrosze: 4200,
    available: true,
    catalogProductId: null,
    category: null,
    description: null,
    photoId: null,
  }));
  await page.route(base + '/products', (r) =>
    r.fulfill({ json: { currency, fulfillment: ['pickup_at_salon'], products } }),
  );
  // Only free staff IDs cross the public API. Rotate 60 visits a day through the salon's clients.
  const slots = Array.from({ length: 21 }, (_, day) => {
    const date = addDays(today, day);
    const visits = Array.from({ length: 60 }, (_, i) => ({
      client: clients[1 + ((day * 60 + i) % 499)],
      person: staff[i % 15],
      index: ((i % 15) + Math.floor(i / 15) * 4) % 16,
    }));
    return Array.from({ length: 16 }, (_, index) => {
      const time = String(9 + Math.floor(index / 2)).padStart(2, '0') + (index % 2 ? ':30' : ':00');
      const staffIds = staff
        .filter((person) => !visits.some((v) => v.person === person && v.index === index))
        .map((p) => p.id);
      return {
        date,
        time,
        start: date + 'T' + time + ':00+01:00',
        staffIds,
        discountPercent: null,
      };
    });
  }).flat();
  await page.route(base + '/availability?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    return r.fulfill({
      json: {
        timezone,
        serviceId: service.id,
        durationMinutes: 30,
        slots: slots.filter((s) => s.date >= params.get('from')! && s.date <= params.get('to')!),
      },
    });
  });
  const date = addDays(today, 1);
  const { time, start, staffIds } = slots.find((s) => s.date === date && s.time === '11:00')!;
  const { id, displayName } = staff.find((p) => p.id === staffIds[0])!;
  const visit = { date, time, start, end: date + 'T11:30:00+01:00', currency };
  const holdId = randomUUID();
  await page.route(base + '/holds', (r) => {
    expect(Date.parse(r.request().postDataJSON().start)).toBe(Date.parse(start));
    return r.fulfill({
      json: {
        ...visit,
        holdId,
        holdToken: randomUUID(),
        expiresAt: today + 'T07:10:00Z',
        staffId: id,
        staffName: displayName,
        serviceName: service.name,
        priceGrosze: 8000,
        listPriceGrosze: null,
        happyHourPercent: null,
      },
    });
  });
  await page.route('**/v1/client/holds/' + holdId + '/confirm', (r) =>
    r.fulfill({
      json: {
        signedIn: true,
        accountCreated: false,
        manageToken: randomUUID(),
        appointment: {
          ...visit,
          id: randomUUID(),
          status: 'confirmed',
          discountGrosze: 0,
          timezone,
          service,
          staff: { id, displayName },
          salon,
          changeableUntil: today + 'T11:00:00Z',
          canChange: true,
          awaitingApproval: false,
          wishes: { mood: null, drink: null, note: null },
          wishQuestions,
          canChangeWishes: false,
        },
      },
    }),
  );
  const app = await serveApp('mobile-client');
  try {
    await page.goto(app.url + '/pl/b/' + salon.slug);
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const book = button('Umów wizytę');
    await expect(book).toBeVisible();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await book.click();
    await button(/^Strzyżenie,/).click();
    await button(/^Dowolny specjalista,/).click();
    await expect(button(time)).toBeVisible();
    const tomorrow = button(formatDay(date, 'pl'));
    // Count work, not milliseconds, so CI speed cannot affect the assertion.
    const labels = await tomorrow.evaluate((el) => {
      const original = Intl.DateTimeFormat;
      let count = 0;
      Intl.DateTimeFormat = new Proxy(original, {
        construct(target, args) {
          if (args[1]?.weekday === 'short') count++;
          return Reflect.construct(target, args);
        },
      });
      return new Promise<number>((resolve) => {
        const observer = new MutationObserver(() => {
          if (el.getAttribute('aria-pressed') !== 'true') return;
          observer.disconnect();
          Intl.DateTimeFormat = original;
          resolve(count);
        });
        observer.observe(el, { attributes: true });
        (el as HTMLElement).click();
      });
    });
    await expect(page.getByTestId('booking-selection')).toHaveText(formatDay(date, 'pl'));
    await button(time).click();
    await expect(page.getByText(/^11:00 ·/)).toBeVisible();
    await button('Umów wizytę').click();
    await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
    expect(labels).toBeLessThanOrEqual(2);
  } finally {
    app.server.close();
  }
});
