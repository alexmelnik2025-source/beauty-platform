import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, zonedToInstant } from '../src/scheduling/time';
import { VocabularyService } from '../src/search/vocabulary.service';
import { createTestApp, resetState, type TestContext } from './helpers';
import { makeSalon, north, WARSAW, type MadeSalon, type SpecialistFixture } from './search-fixture';

const TZ = 'Europe/Warsaw';
/** A Wednesday; the clock of the tests stands on it, whatever the time outside. */
const DAY = '2027-03-10';
const at = (time: string, day = DAY) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return new Date(zonedToInstant(day, h * 60 + m, TZ));
};

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
  ctx.app.get(VocabularyService).maxAgeMs = 0;
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  vi.useFakeTimers({ toFake: ['Date'], now: at('12:00') });
});
afterEach(() => {
  vi.useRealTimers();
});

const search = async (body: object) => {
  const res = await ctx.http().post('/v1/public/offers/search').send(body).expect(200);
  const shape = registeredResponseSchema('OfferSearch').safeParse(res.body);
  expect(shape.error?.issues ?? []).toEqual([]);
  return res.body;
};
type Body = Awaited<ReturnType<typeof search>>;
const who = (body: Body): string[] =>
  body.items.map((i: { specialistName: string }) => i.specialistName);
const times = (body: Body, name: string): string[] =>
  body.items
    .find((i: { specialistName: string }) => i.specialistName === name)
    .times.map((t: { time: string }) => t.time);

/** The specialist's chair is taken. */
const busy = (salon: MadeSalon, staff: string, from: string, to: string) =>
  ctx.prisma.timeBlock.create({
    data: {
      locationId: salon.locationId,
      staffId: salon.staff[staff] ?? null,
      startAt: at(from),
      endAt: at(to),
    },
  });

const CUT = 'Strzyżenie męskie';
const barber = (name: string, more: Partial<SpecialistFixture> = {}): SpecialistFixture => ({
  name,
  does: { [CUT]: null },
  specialties: ['barber'],
  skills: ['curly_hair'],
  hours: [600, 1200],
  ...more,
});
const cut = (price = 14000, minutes = 60) => ({ [CUT]: { price, minutes } });

/** "Męskie strzyżenie, kręcone, Warszawa, dziś po 17:00, do 5 km, do 200 zł." */
const CONTROL = {
  q: 'Strzyżenie męskie',
  skills: ['curly_hair'],
  date: DAY,
  fromMinute: 17 * 60,
  maxPriceGrosze: 20000,
  currency: 'PLN',
  near: WARSAW,
  radiusKm: 5,
};

/** Each of them fails exactly one condition, or meets them all only as two different people. */
async function decoys(): Promise<void> {
  const one = (name: string, staff: SpecialistFixture[], more: object = {}) =>
    makeSalon(ctx, { name, at: north(1), services: cut(), staff, ...more });
  await one('Bez znaku', [barber('Nie-zaznaczony', { skills: ['fade'] })]);
  await one('Daleko', [barber('Daleki')], { at: north(5.2) });
  await one('Kraków', [barber('Krakus')], {
    city: 'Kraków',
    at: { latitude: 50.06, longitude: 19.94 },
  });
  await one('Bez mapy', [barber('Bez-miejsca')]).then((s) =>
    ctx.prisma.location.update({
      where: { id: s.locationId },
      data: { latitude: null, longitude: null },
    }),
  );
  await one('Drogo', [barber('Drogi', { does: { [CUT]: 20001 } })]);
  await one('Euro', [barber('Eurowy')], { currency: 'EUR', country: 'DE' });
  await one('Do piątej', [barber('Poranny', { hours: [600, 1020] })]);
  await one('Za krótko', [barber('Krótki', { hours: [1020, 1070] })]);
  await busy(await one('Zajęty', [barber('Zajęty')]), 'Zajęty', '16:30', '20:00');
  await busy(await one('Zamknięte', [barber('Zamknięty')]), 'cały salon', '12:00', '23:00');
  const away = await one('Urlop', [barber('Urlopowy')]);
  await ctx.prisma.timeOff.create({
    data: {
      staffId: away.staff.Urlopowy!,
      startsAt: at('00:00'),
      endsAt: at('00:00', addDays(DAY, 1)),
    },
  });
  const special = await one('Dzień specjalny', [barber('Specjalny')]);
  await ctx.prisma.workingHoursOverride.create({
    data: {
      staffId: special.staff.Specjalny!,
      date: new Date(`${DAY}T00:00:00Z`),
      startMinute: 600,
      endMinute: 900,
    },
  });
  await one('Offline', [barber('Offline')], { online: false });
  await one('Odszedł', [barber('Były', { active: false })]);
  await one('Inna usługa', [barber('Od-brody', { does: { Broda: null } })], {
    services: { ...cut(), Broda: { price: 8000 } },
  });
  await one(
    'Damskie',
    [barber('Od-damskich', { does: { 'Strzyżenie damskie': null }, specialties: ['hairdresser'] })],
    { services: { 'Strzyżenie damskie': { price: 15000, minutes: 60 } } },
  );
  // Two people who only together would do.
  await one(
    'Kręcone i strzyżenie osobno',
    [barber('Zna-loki', { does: { Broda: null } }), barber('Strzyże', { skills: [] })],
    { services: { ...cut(), Broda: { price: 8000 } } },
  );
  const pair = await one('Cena i czas osobno', [
    barber('Tani-zajęty'),
    barber('Wolny-drogi', { does: { [CUT]: 26000 } }),
  ]);
  await busy(pair, 'Tani-zajęty', '16:00', '20:00');
}

describe('offers: one specialist with one service meets every condition (owner 02.01.2027)', () => {
  it('control scenario, at any time of the day it is asked', async () => {
    await decoys();
    const gestalt = await makeSalon(ctx, {
      name: 'GESTALT BARBERSHOP',
      at: north(2.1),
      services: { ...cut(), Stylizacja: { price: 2000, minutes: 15 } },
      staff: [barber('Nazar', { does: { [CUT]: null, Stylizacja: null } })],
    });
    await busy(gestalt, 'Nazar', '17:00', '17:15');
    await busy(gestalt, 'Nazar', '18:45', '19:00');
    // The service is dearer than the limit, her own price is not; free from 18:00.
    const marta = await makeSalon(ctx, {
      name: 'Salon Przykład',
      at: north(4.9),
      services: cut(25000),
      staff: [barber('Marta', { does: { [CUT]: 20000 }, hours: [18 * 60, 1200] })],
    });
    for (const now of ['00:05', '12:00', '16:59']) {
      vi.setSystemTime(at(now));
      const res = await search(CONTROL);
      expect(who(res), now).toEqual(['Nazar', 'Marta']);
      expect(res, now).toMatchObject({
        total: 2,
        totalIsComplete: true,
        pageCount: 1,
        searchedFor: 'service',
        correctedQuery: null,
        understoodSkills: ['curly_hair'],
        alternatives: [],
      });
      expect(res.items[0], now).toMatchObject({
        staffId: gestalt.staff.Nazar,
        salon: { slug: gestalt.slug, name: 'GESTALT BARBERSHOP', currency: 'PLN' },
        service: { id: gestalt.services[CUT], name: CUT, durationMinutes: 60, priceGrosze: 14000 },
        matchedBy: 'service',
        distanceKm: 2.1,
        skills: ['curly_hair'],
        moreInSalon: 0,
      });
      expect(times(res, 'Nazar'), now).toEqual(['17:15', '17:30', '17:45']);
      expect(res.items[1].service.priceGrosze).toBe(20000);
      expect(res.items[1].times[0]).toEqual({
        start: at('18:00').toISOString(),
        date: DAY,
        time: '18:00',
        priceGrosze: 20000,
        discountPercent: null,
      });
    }
    // The same words typed by hand, in other languages.
    const { skills: _skills, ...typed } = CONTROL;
    for (const q of [
      'strzyżenie męskie kręcone włosy',
      'strzyżenie męskie, kręcone Warszawa',
      'мужская стрижка для кудрявых',
      'чоловіча стрижка кучеряве волосся',
      "men's haircut for curly hair",
    ])
      expect(who(await search({ ...typed, q })), q).toEqual(['Nazar', 'Marta']);

    // What is offered is what the booking page offers and the booking takes.
    for (const [salon, name] of [
      [gestalt, 'Nazar'],
      [marta, 'Marta'],
    ] as const) {
      const ids = { serviceId: salon.services[CUT]!, staffId: salon.staff[name]! };
      const page = await ctx
        .http()
        .get(`/v1/public/locations/${salon.slug}/availability`)
        .query({ ...ids, from: DAY, to: DAY })
        .expect(200);
      const offered = (await search(CONTROL)).items.find(
        (i: { staffId: string }) => i.staffId === ids.staffId,
      ).times;
      expect(offered.map((t: { start: string }) => t.start)).toEqual(
        page.body.slots
          .filter((s: { time: string }) => s.time >= '17:00')
          .slice(0, 3)
          .map((s: { start: string }) => s.start),
      );
      await ctx
        .http()
        .post(`/v1/public/locations/${salon.slug}/holds`)
        .send({ ...ids, start: offered[0].start })
        .expect(201);
    }
    // Held times are nobody else's: Nazar is free again only after that visit.
    const after = await search(CONTROL);
    expect(who(after)).toEqual(['Nazar', 'Marta']);
    expect(times(after, 'Nazar')).toEqual(['19:00']);
    expect(times(after, 'Marta')).toEqual(['19:00']);
  });

  it('at 19:30 the evening is over, and the answer says which one condition to change', async () => {
    await makeSalon(ctx, {
      name: 'Jutro',
      at: north(1),
      services: cut(),
      staff: [barber('Jutrzejszy')],
    });
    await makeSalon(ctx, {
      name: 'Ósmy km',
      at: north(7.4),
      services: cut(),
      staff: [barber('Nocny', { hours: [600, 1440] }), barber('Nocny 2', { hours: [600, 1440] })],
    });
    vi.setSystemTime(at('19:30'));
    const res = await search(CONTROL);
    expect(res).toMatchObject({ items: [], total: 0, totalIsComplete: true });
    expect(res.alternatives).toEqual([
      {
        condition: 'date',
        change: { date: addDays(DAY, 1) },
        specialists: 1,
        countIsComplete: true,
      },
      { condition: 'radius', change: { radiusKm: 8 }, specialists: 2, countIsComplete: true },
    ]);
  });

  it('each alternative changes one condition and finds as many as it says', async () => {
    const one = (name: string, staff: SpecialistFixture[], more: object = {}) =>
      makeSalon(ctx, { name, at: north(1), services: cut(), staff, ...more });
    await one('Wcześniej', [barber('Popołudniowy', { hours: [600, 16 * 60 + 30] })]);
    await one('Drożej', [barber('Drogi', { does: { [CUT]: 21500 } })]);
    await one('Dalej', [barber('Daleki'), barber('Daleka')], { at: north(7.4) });
    await one('Nie wiadomo', [barber('Bez znaku', { skills: [] })]);
    await one('Po polsku', [barber('Ukrainka', { languages: ['uk'], skills: [] })]);
    const asked = { ...CONTROL, language: ['pl'] };
    const res = await search(asked);
    expect(res.total).toBe(0);
    expect(
      res.alternatives.map((a: { condition: string; change: object; specialists: number }) => [
        a.condition,
        a.change,
        a.specialists,
      ]),
    ).toEqual([
      ['time', { fromMinute: 15 * 60 + 30 }, 1],
      ['radius', { radiusKm: 8 }, 2],
      ['price', { maxPriceGrosze: 22000 }, 1],
      ['skills', { skills: [] }, 1],
    ]);
    for (const { change, specialists } of res.alternatives)
      expect((await search({ ...asked, ...change })).total, JSON.stringify(change)).toBe(
        specialists,
      );
    // The skill typed in the words goes away with its word.
    const { skills: _s, ...typed } = asked;
    const words = await search({ ...typed, q: 'strzyżenie męskie kręcone' });
    expect(words.alternatives.at(-1)).toMatchObject({
      condition: 'skills',
      change: { skills: [], q: 'strzyżenie męskie' },
      specialists: 1,
    });
  });

  it('a happy hour counts only for its own hour', async () => {
    const salon = await makeSalon(ctx, {
      name: 'Happy',
      at: north(1),
      services: cut(22000),
      staff: [barber('Nazar')],
    });
    await ctx.prisma.happyHour.create({
      data: {
        locationId: salon.locationId,
        weekdays: [3],
        startMinute: 18 * 60,
        endMinute: 18 * 60 + 30,
        discountPercent: 20,
      },
    });
    const res = await search(CONTROL);
    expect(res.items[0].service.priceGrosze).toBe(22000);
    expect(res.items[0].times).toMatchObject([
      { time: '18:00', priceGrosze: 17600, discountPercent: 20 },
      { time: '18:15', priceGrosze: 17600, discountPercent: 20 },
    ]);
    expect((await search({ ...CONTROL, toMinute: 18 * 60 })).total).toBe(0);
    const free = await search({ ...CONTROL, maxPriceGrosze: undefined, currency: undefined });
    expect(
      free.items[0].times.map((t: { discountPercent: number | null }) => t.discountPercent),
    ).toEqual([null, null, null]);
  });

  it('sorts by time, price, distance and stars; two of a salon at most, with the number of others', async () => {
    const near = await makeSalon(ctx, {
      name: 'Blisko',
      at: north(1),
      services: cut(),
      staff: [
        barber('A', { hours: [15 * 60, 1200] }),
        barber('B', { hours: [16 * 60, 1200], does: { [CUT]: 9000 } }),
        barber('C', { hours: [17 * 60, 1200] }),
      ],
    });
    const far = await makeSalon(ctx, {
      name: 'Daleko',
      at: north(4),
      services: cut(10000),
      staff: [barber('D', { hours: [14 * 60, 1200] })],
    });
    const client = await ctx.prisma.customer.create({
      data: {
        organizationId: near.orgId,
        name: 'Anna',
        phone: '+48600100200',
        email: 'anna@example.com',
      },
    });
    await ctx.prisma.reviewSettings.createMany({
      data: [
        { locationId: near.locationId, enabled: true },
        { locationId: far.locationId, enabled: false },
      ],
    });
    const review = async (
      salon: MadeSalon,
      name: string,
      rating: number,
      hour: number,
      more = {},
    ) => {
      const start = at(`${hour}:00`, addDays(DAY, -3));
      const visit = await ctx.prisma.appointment.create({
        data: {
          locationId: salon.locationId,
          staffId: salon.staff[name]!,
          serviceId: salon.services[CUT]!,
          customerId: client.id,
          status: 'completed',
          source: 'online',
          startAt: start,
          endAt: new Date(start.getTime() + 3_600_000),
          blockedUntil: new Date(start.getTime() + 3_600_000),
          durationMinutes: 60,
          bufferMinutes: 0,
          priceGrosze: 14000,
        },
      });
      await ctx.prisma.visitReview.create({
        data: {
          appointmentId: visit.id,
          locationId: salon.locationId,
          staffId: salon.staff[name]!,
          rating,
          ...more,
        },
      });
    };
    await review(near, 'C', 5, 9);
    await review(near, 'C', 4, 10);
    await review(near, 'A', 4, 9);
    await review(near, 'B', 5, 9, { private: true });
    await review(far, 'D', 5, 9);

    const q = { q: 'strzyżenie', near: WARSAW, currency: 'PLN', date: DAY };
    const soonest = await search(q);
    expect(who(soonest)).toEqual(['D', 'A', 'B']);
    expect(soonest).toMatchObject({ total: 4, pageCount: 1 });
    expect(soonest.items.map((i: { moreInSalon: number }) => i.moreInSalon)).toEqual([0, 1, 1]);
    expect(who(await search({ ...q, sort: 'price' }))).toEqual(['B', 'D', 'A']);
    expect(who(await search({ ...q, sort: 'distance' }))).toEqual(['A', 'B', 'D']);
    const stars = await search({ ...q, sort: 'rating' });
    expect(who(stars)).toEqual(['C', 'A', 'D']);
    expect(
      stars.items.map((i: { rating: number | null; reviewCount: number }) => [
        i.rating,
        i.reviewCount,
      ]),
    ).toEqual([
      [4.5, 2],
      [4, 1],
      [null, 0],
    ]);
    // The same order when no day is asked for and only the page's calendars are read.
    const { date: _date, ...anyDay } = q;
    for (const [sort, names] of [
      ['rating', ['C', 'A', 'D']],
      ['price', ['B', 'D', 'A']],
      ['soonest', ['D', 'A', 'B']],
    ] as const) {
      const res = await search({ ...anyDay, sort });
      expect(who(res), sort).toEqual(names);
      expect([res.total, res.pageCount, res.totalIsComplete], sort).toEqual([4, 1, true]);
    }
    // Pages do not repeat anybody, and the salon's others are all in `salon`.
    const pages = [];
    for (const page of [1, 2, 3, 4])
      pages.push(...who(await search({ ...anyDay, sort: 'rating', page, pageSize: 1 })));
    expect(pages).toEqual(['C', 'A', 'D']);
    const all = await search({ ...q, salon: near.slug });
    expect(who(all)).toEqual(['A', 'B', 'C']);
    expect(all.items[0].moreInSalon).toBe(0);
    expect(who(await search({ ...q, perSalon: 1 }))).toEqual(['D', 'A']);
    expect((await search({ ...q, perSalon: 1 })).items[1].moreInSalon).toBe(2);
  });

  it('a part of the map, and a specialist with no free time at all', async () => {
    await makeSalon(ctx, {
      name: 'W środku',
      at: north(1),
      services: cut(),
      staff: [barber('Środek')],
    });
    await makeSalon(ctx, {
      name: 'Na północy',
      at: north(20),
      services: cut(),
      staff: [barber('Północ'), barber('Nigdy', { hours: null })],
    });
    const bounds = { south: 52.3, north: 52.6, west: 20.5, east: 21.5 };
    const res = await search({ q: 'strzyżenie', bounds });
    expect(who(res)).toEqual(['Północ', 'Nigdy']);
    expect(res.items[1].times).toEqual([]);
    expect(res.items[0].distanceKm).toBeNull();
    expect(who(await search({ q: 'strzyżenie', bounds, date: DAY }))).toEqual(['Północ']);
    // The other side of the 180th meridian.
    const wide = { south: 52, north: 53, west: 170, east: -170 };
    expect((await search({ q: 'strzyżenie', bounds: wide })).total).toBe(0);
  });

  it('a day is the salon’s own: after midnight in Warsaw it is still yesterday in New York', async () => {
    await makeSalon(ctx, {
      name: 'NY',
      country: 'US',
      currency: 'USD',
      timezone: 'America/New_York',
      at: { latitude: 40.7, longitude: -74 },
      services: { Haircut: { price: 5000, minutes: 60 } },
      staff: [barber('Joe', { does: { Haircut: null } })],
    });
    vi.setSystemTime(at('01:00', addDays(DAY, 1)));
    const res = await search({ q: 'haircut', date: DAY, fromMinute: 19 * 60 });
    expect(times(res, 'Joe')).toEqual(['19:00']);
    expect(res.items[0].times[0].start).toBe('2027-03-11T00:00:00.000Z');
  });

  it('shows a work of this specialist and this service only', async () => {
    const salon = await makeSalon(ctx, {
      name: 'Prace',
      services: { ...cut(), Broda: { price: 8000 } },
      staff: [barber('Nazar'), barber('Ilya', { does: { [CUT]: null, Broda: null } })],
    });
    const photo = (name: string, service: string) =>
      ctx.prisma.photo.create({
        data: {
          locationId: salon.locationId,
          artistId: salon.staff[name]!,
          exampleServiceId: salon.services[service]!,
          caption: `${name}: ${service}`,
          contentType: 'image/png',
          sizeBytes: 1,
          data: Buffer.from([1]),
        },
      });
    const own = await photo('Nazar', CUT);
    const other = await photo('Ilya', 'Broda');
    const res = await search({ q: 'strzyżenie', date: DAY, sort: 'rating' });
    const of = (name: string) =>
      res.items.find((i: { specialistName: string }) => i.specialistName === name);
    expect(of('Nazar').workPhotoUrl).toBe(`/v1/public/photos/${own.id}`);
    expect(of('Ilya').workPhotoUrl).toBeNull();
    expect(of('Ilya').works).toEqual([
      { id: other.id, url: `/v1/public/photos/${other.id}`, caption: 'Ilya: Broda' },
    ]);
  });

  it('the whole name of a salon is the salon, though one word is also a service', async () => {
    await makeSalon(ctx, { name: 'Studio Barbershop', services: cut(), staff: [barber('Ola')] });
    for (const q of ['Studio Barbershop', ' studio barbershop '])
      expect((await search({ q })).searchedFor).toBe('salon');
    expect((await search({ q: 'barbershop' })).searchedFor).not.toBe('salon');
  });

  it('a name, a salon and a typing mistake', async () => {
    const salon = await makeSalon(ctx, {
      name: 'GESTALT',
      services: { ...cut(), Stylizacja: { price: 2000 } },
      staff: [barber('Nazar', { does: { [CUT]: null, Stylizacja: null } }), barber('Ilya')],
    });
    const name = await search({ q: 'nazar' });
    expect(who(name)).toEqual(['Nazar']);
    expect(name.searchedFor).toBe('specialist');
    expect(name.items[0].matchedBy).toBe('specialist');
    expect((await search({ staffId: salon.staff.Ilya })).searchedFor).toBe('specialist');
    const place = await search({ q: 'gestalt' });
    expect([place.searchedFor, place.total]).toEqual(['salon', 2]);
    const typo = await search({ q: 'stryzenie', sort: 'price', currency: 'PLN' });
    expect(typo).toMatchObject({ correctedQuery: 'strzyżenie', total: 2, searchedFor: 'service' });
    expect(typo.items[0].service.name).toBe(CUT);
    // Written right but nobody is free: not a typing mistake.
    const full = await search({ q: 'strzyżenie', date: DAY, fromMinute: 1380 });
    expect([full.total, full.correctedQuery]).toEqual([0, null]);
    expect((await search({ q: 'qwertyuiop' })).alternatives).toEqual([]);
    expect((await search({ q: 'салон красоты' })).total).toBe(2);
  });

  it('takes no half of a condition', async () => {
    for (const body of [
      { radiusKm: 5 },
      { maxPriceGrosze: 20000 },
      { sort: 'distance' },
      { sort: 'price' },
      { fromMinute: 900, toMinute: 900 },
      { date: '2027-02-30' },
      { near: { latitude: 91, longitude: 0 } },
      { skills: ['magic'] },
      { rating: 4.5 },
      { page: 0 },
    ])
      await ctx.http().post('/v1/public/offers/search').send(body).expect(400);
  });
});
