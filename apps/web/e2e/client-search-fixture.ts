import type { Page, Route } from '@playwright/test';
import type { paths } from '@beauty/api-client';
import type { DirectorySalon } from '../../mobile-client/src/api';
import type {
  FavoriteSpecialistItem,
  Offer,
  OfferQuery,
  OfferSearch,
  SearchAlert,
  Suggestions,
} from '../../mobile-client/src/offers';
import { mockBookingAccount } from './booking-account';

/** The salons, people and hours of the approved pictures of the search (02.01.2027). */
export const TODAY = '2027-01-02';
export const SERVICE = 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa';
export const SUBJECT = 'Strzyżenie męskie, włosy kręcone';
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);

const salon = (
  slug: string,
  name: string,
  latitude: number,
  longitude: number,
): Offer['salon'] => ({
  slug,
  name,
  addressLine: 'ul. Łopuszańska 57/U1',
  city: 'Warszawa',
  postalCode: '02-232',
  state: null,
  latitude,
  longitude,
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
});
export const gestalt = salon('gestalt', 'GESTALT BARBERSHOP', 52.1867, 20.9302);

export function offer(
  staffId: string,
  specialistName: string,
  place: Offer['salon'],
  more: {
    price?: number;
    minutes?: number;
    rating?: number;
    reviews?: number;
    km?: number;
    times?: string[];
    date?: string;
  } & Partial<Omit<Offer, 'times' | 'rating'>> = {},
): Offer {
  const {
    price = 14000,
    minutes = 60,
    rating = 4.9,
    reviews = 38,
    km = 2.1,
    times = [],
    date = TODAY,
    ...rest
  } = more;
  return {
    staffId,
    specialistName,
    specialistPhotoUrl: null,
    specialties: ['barber'],
    customSpecialty: null,
    skills: ['curly_hair', 'fade'],
    languages: ['pl'],
    rating,
    reviewCount: reviews,
    salon: place,
    service: {
      id: SERVICE,
      name: 'Strzyżenie męskie',
      durationMinutes: minutes,
      priceGrosze: price,
    },
    times: times.map((time) => ({
      start: `${date}T${time}:00+01:00`,
      date,
      time,
      priceGrosze: price,
      discountPercent: null,
    })),
    workPhotoUrl: null,
    works: [],
    distanceKm: km,
    matchedBy: 'service',
    moreInSalon: 0,
    ...rest,
  } as Offer;
}

export const nazar = offer('nazar', 'Nazar', gestalt, { times: ['17:15', '17:45', '18:30'] });
export const marta = offer(
  'marta',
  'Marta',
  salon('przyklad', 'Salon Przykład', 52.2105, 20.9795),
  {
    price: 16000,
    minutes: 50,
    rating: 4.8,
    reviews: 21,
    km: 3.4,
    times: ['17:30', '18:00', '19:15'],
  },
);
export const kamil = offer('kamil', 'Kamil', salon('barber', 'Barber Przykład', 52.176, 20.99), {
  price: 12000,
  minutes: 45,
  rating: 4.7,
  reviews: 12,
  km: 4.6,
  times: ['18:15', '19:00'],
});

export const found = (items: Offer[], more: Partial<OfferSearch> = {}): OfferSearch => ({
  items,
  total: items.length,
  totalIsComplete: true,
  page: 1,
  pageSize: 20,
  pageCount: items.length ? 1 : 0,
  searchedFor: 'service',
  correctedQuery: null,
  understoodSkills: ['curly_hair'],
  alternatives: [],
  ...more,
});

export const noHints: Suggestions = {
  services: [],
  specialists: [],
  salons: [],
  correctedQuery: null,
};
export const curlyHints: Suggestions = {
  services: [
    { q: 'Strzyżenie męskie', skills: ['curly_hair'], specialists: 3 },
    { q: 'Strzyżenie damskie', skills: ['curly_hair'], specialists: 2 },
    { q: 'Pielęgnacja loków', skills: [], specialists: 1 },
  ],
  specialists: [
    {
      staffId: 'nazar',
      name: 'Nazar',
      photoUrl: null,
      specialties: ['barber'],
      customSpecialty: null,
      salonSlug: gestalt.slug,
      salonName: gestalt.name,
    },
  ],
  salons: [],
  correctedQuery: null,
};

export const gestaltRow = {
  slug: gestalt.slug,
  name: gestalt.name,
  latitude: gestalt.latitude,
  longitude: gestalt.longitude,
  addressLine: gestalt.addressLine,
  postalCode: gestalt.postalCode,
  city: gestalt.city,
  state: null,
  timezone: gestalt.timezone,
  currency: 'PLN',
  languages: ['pl'],
  todayHours: [{ start: '10:00', end: '20:00' }],
  rating: 4.9,
  reviewCount: 112,
  distanceKm: 2.1,
  priceFromGrosze: 5000,
  priceServiceName: null,
} as unknown as DirectorySalon;

type Directory =
  paths['/v1/public/locations']['get']['responses'][200]['content']['application/json'];
export const directory = (items: DirectorySalon[], more: Partial<Directory> = {}): Directory =>
  ({
    items,
    total: items.length,
    page: 1,
    pageSize: 50,
    pageCount: items.length ? 1 : 0,
    languageCounts: { pl: 3, uk: 2, ru: 1 },
    specialtyCounts: { barber: 2, hairdresser: 1 },
    openNowCount: 1,
    correctedQuery: null,
    ...more,
  }) as Directory;

type Answer = OfferSearch | ((route: Route) => Promise<void> | void);

/**
 * The search with the server replaced. `answer` and the other fields can be changed during a
 * test; `asked` holds the bodies of the searches in the order they were sent.
 */
export async function mockSearch(
  page: Page,
  options: { signedIn?: boolean; place?: boolean; locale?: string } = {},
) {
  const server = {
    asked: [] as OfferQuery[],
    answer: ((): Answer => found([nazar, marta, kamil])) as (query: OfferQuery) => Answer,
    hints: (() => noHints) as (q: string) => Suggestions,
    salons: [gestaltRow],
    favorites: [] as FavoriteSpecialistItem[],
    alerts: [] as SearchAlert[],
    /** Every address the app asked for, to check that the phone's place is in none of them. */
    urls: [] as string[],
  };
  await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`));
  page.on('request', (request) => server.urls.push(request.url()));
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], salons: [] } }));
  await page.route('https://tile.openstreetmap.org/**', (r) =>
    r.fulfill({ contentType: 'image/png', body: PIXEL }),
  );
  if (options.signedIn) await mockBookingAccount(page, options.locale ?? 'pl');
  await page.addInitScript((allowed) => {
    const place = { coords: { latitude: 52.2, longitude: 20.9476, accuracy: 10 }, timestamp: 1 };
    Object.defineProperty(navigator, 'permissions', {
      value: { query: async () => ({ state: allowed ? 'granted' : 'prompt' }) },
    });
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition(success: (found: unknown) => void, fail: (reason: unknown) => void) {
          if (allowed) success(place);
          else fail({ code: 1 });
        },
      },
    });
  }, options.place ?? false);
  await page.route('**/v1/public/locations?*', (r) =>
    r.fulfill({ json: directory(server.salons) }),
  );
  await page.route('**/v1/public/offers/suggestions', (r) =>
    r.fulfill({ json: server.hints((r.request().postDataJSON() as { q: string }).q) }),
  );
  await page.route('**/v1/public/offers/search', (r) => {
    const query = r.request().postDataJSON() as OfferQuery;
    server.asked.push(query);
    const answer = server.answer(query);
    return typeof answer === 'function' ? answer(r) : r.fulfill({ json: answer });
  });
  await page.route('**/v1/client/favorite-specialists', (r) =>
    r.fulfill({ json: { items: server.favorites } }),
  );
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/search-alerts', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { items: server.alerts } });
    const body = r.request().postDataJSON() as Partial<SearchAlert>;
    const alert = {
      id: 'alert',
      q: null,
      specialty: null,
      skills: [],
      language: [],
      fromMinute: null,
      toMinute: null,
      maxPriceGrosze: null,
      currency: null,
      specialist: null,
      ...body,
      salon: null,
      status: 'waiting',
      createdAt: `${TODAY}T14:00:00Z`,
      notifiedAt: null,
    } as SearchAlert;
    server.alerts.push(alert);
    return r.fulfill({ status: 201, json: alert });
  });
  await page.route('**/v1/client/search-alerts/*', (r) => {
    server.alerts.length = 0;
    return r.fulfill({ status: 204 });
  });
  const base = `**/v1/public/locations/${gestalt.slug}`;
  const staff = [
    nazar,
    offer('ilian', 'Ilian', gestalt, { rating: 4.8, reviews: 41, skills: [] }),
  ].map((person) => ({
    id: person.staffId,
    displayName: person.specialistName,
    photoUrl: null,
    prices: [],
    serviceIds: [SERVICE],
    specialties: person.specialties,
    customSpecialty: null,
    skills: person.skills,
    languages: ['pl'],
    rating: person.rating,
    reviewCount: person.reviewCount,
    portfolio: [],
  }));
  await page.route(base, (r) =>
    r.fulfill({
      json: {
        ...gestalt,
        phone: null,
        languages: ['pl'],
        photos: [],
        categories: [],
        services: [
          {
            id: SERVICE,
            name: 'Strzyżenie męskie',
            durationMinutes: 60,
            priceGrosze: 14000,
            priceFromGrosze: 14000,
            priceToGrosze: 14000,
            wishPhotos: false,
          },
        ],
        staff,
        rating: 4.9,
        reviewCount: 112,
        weeklyHours: [],
        todayHours: [],
        wishQuestions: { note: true, mood: true, drinks: [] },
      },
    }),
  );
  await page.route(base + '/products', (r) =>
    r.fulfill({ json: { currency: 'PLN', fulfillment: [], products: [] } }),
  );
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({
      json: {
        slots: nazar.times.map(({ start, date, time }) => ({
          start,
          date,
          time,
          staffIds: ['nazar'],
        })),
        durationMinutes: 60,
      },
    }),
  );
  await page.route(base + '/holds', (r) => {
    const { start } = r.request().postDataJSON() as { start: string };
    return r.fulfill({
      json: {
        start,
        date: TODAY,
        time: start.slice(11, 16),
        holdId: 'hold',
        holdToken: 'token',
        expiresAt: `${TODAY}T14:10:00Z`,
        staffId: 'nazar',
        staffName: 'Nazar',
        serviceName: 'Strzyżenie męskie',
        currency: 'PLN',
        priceGrosze: 14000,
        listPriceGrosze: null,
      },
    });
  });
  return server;
}
