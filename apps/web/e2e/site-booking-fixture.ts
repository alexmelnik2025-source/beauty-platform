import type { Page } from '@playwright/test';

/** A salon page whose whole booking is answered here: one service, two specialists, three times. */
export const SITE_SALON = 'studio-a11y';
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const DAY = '2027-01-12';
/** The clock of the page: the same day, at 7:00 UTC. */
export const SITE_NOW = `${DAY}T07:00:00Z`;

/** `extend`: how the salon answers "Extend"; `extended` counts the requests. */
export async function mockSiteBooking(
  page: Page,
  hold: { seconds?: number; extend?: 'ok' | 'refused' | 'last'; again?: 'refused' } = {},
) {
  const state = { extended: 0 };
  const serviceId = 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa';
  const staff = ['Ola', 'Jan'].map((displayName) => ({
    id: displayName,
    displayName,
    bio: null,
    languages: [],
    specialties: [],
    customSpecialty: null,
    serviceIds: [serviceId],
    prices: [],
    photoUrl: null,
    rating: null,
    reviewCount: 0,
  }));
  const slots = ['11:00', '11:30', '13:00'].map((time) => ({
    date: DAY,
    time,
    start: `${DAY}T${time}:00+01:00`,
    staffIds: ['Ola', 'Jan'],
  }));
  const salon = {
    slug: SITE_SALON,
    name: 'Studio A11y',
    addressLine: 'Marszałkowska 1',
    city: 'Warszawa',
    postalCode: '00-001',
    phone: '+48500100200',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    defaultLocale: 'pl',
    languages: ['pl'],
    description: null,
    voucherOffer: null,
    openingHours: [],
    todayHours: null,
    photos: ['one', 'two'].map((id) => ({ id, url: PIXEL })),
    wishQuestions: { mood: false, drinks: [], note: false },
    codeChannels: ['email'],
    loyaltyEnabled: false,
    categories: [],
    services: [
      {
        id: serviceId,
        categoryId: null,
        name: 'Strzyżenie',
        description: null,
        durationMinutes: 30,
        priceGrosze: 8000,
        priceFromGrosze: 8000,
        priceToGrosze: 8000,
        durationFromMinutes: 30,
        durationToMinutes: 30,
        photoUrl: null,
        wishPhotos: false,
      },
    ],
    staff,
  };
  const visit = {
    id: 'visit',
    status: 'confirmed',
    date: DAY,
    time: '11:00',
    start: slots[0]!.start,
    end: slots[1]!.start,
    timezone: salon.timezone,
    currency: 'PLN',
    changeableUntil: slots[0]!.start,
    canChange: true,
    canChangeWishes: false,
    awaitingApproval: false,
    discountGrosze: 0,
    wishes: { mood: null, drink: null, note: null },
    wishQuestions: salon.wishQuestions,
    service: { id: serviceId, name: 'Strzyżenie', priceGrosze: 8000, durationMinutes: 30 },
    staff: { id: 'Ola', displayName: 'Ola' },
    salon: { ...salon },
  };
  await page.clock.install({ time: new Date(SITE_NOW) });
  await page.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const now = await page.evaluate(() => Date.now()).catch(() => Date.parse(SITE_NOW));
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path.endsWith(`/locations/${SITE_SALON}`)) return json(salon);
    if (path.endsWith('/availability'))
      return json({ timezone: salon.timezone, serviceId, durationMinutes: 30, slots });
    if (path.endsWith('/free-today')) return json({ date: DAY, staffIds: [] });
    if (
      path.endsWith('/holds') &&
      hold.again === 'refused' &&
      route.request().postDataJSON().releaseHoldToken
    )
      return json(
        {
          error: {
            code: 'SLOT_TAKEN',
            message: 'no longer',
            details: [{ path: 'releaseHoldToken', message: 'HOLD_NOT_EXTENDABLE' }],
          },
        },
        409,
      );
    if (path.endsWith('/holds'))
      return json(
        {
          holdId: 'hold',
          holdToken: 'hold-token',
          expiresAt: new Date(now + (hold.seconds ?? 600) * 1000).toISOString(),
          ...slots[0]!,
          end: slots[1]!.start,
          staffId: 'Ola',
          staffName: 'Ola',
          serviceName: 'Strzyżenie',
          priceGrosze: 8000,
          listPriceGrosze: null,
          happyHourPercent: null,
          currency: 'PLN',
        },
        201,
      );
    if (path.endsWith('/holds/hold/extend')) {
      state.extended += 1;
      if (hold.extend === 'refused')
        return json({ error: { code: 'HOLD_NOT_EXTENDABLE', message: 'no longer' } }, 409);
      return json({
        expiresAt: new Date(now + 600_000).toISOString(),
        extensionsLeft: hold.extend === 'last' ? 0 : 9,
      });
    }
    if (path.endsWith('/holds/hold/code'))
      return json({ channel: 'email', codeExpiresAt: new Date(now + 600_000).toISOString() }, 202);
    if (path.endsWith('/holds/hold/confirm'))
      return json({
        appointment: visit,
        manageToken: 'manage',
        signedIn: false,
        accountCreated: false,
      });
    if (route.request().method() === 'POST' && path.endsWith('/auth/code')) return json({}, 202);
    if (path.includes('/v1/client/'))
      return json({ error: { code: 'UNAUTHENTICATED', message: 'sign in' } }, 401);
    return json({
      items: [],
      salons: [],
      products: [],
      offered: [],
      reserved: [],
      reservations: [],
      available: [],
      orders: [],
      fulfillment: [],
      currency: 'PLN',
      canReview: false,
      review: null,
      total: 0,
    });
  });
  return state;
}
