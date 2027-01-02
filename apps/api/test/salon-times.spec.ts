import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { makeVisit } from './booking-fixture';
import { createTestApp, resetState, type TestContext } from './helpers';
import { makeSalon, type MadeSalon } from './search-fixture';

/** Owner 02.01.2027: nearest time of a salon, a lost time, the specialist's page. */
const TZ = 'Europe/Warsaw';
let ctx: TestContext;
let salon: MadeSalon;
/** Two days from now: a whole day, whatever the hour the tests run at. */
let day: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  ctx.app.get(RateLimiterService).enabled = false;
  day = addDays(localToday(Date.now(), TZ), 2);
  salon = await makeSalon(ctx, {
    name: 'Times',
    services: {
      Strzyżenie: { price: 14_000, minutes: 60 },
      Broda: { price: 8_000, minutes: 30 },
    },
    staff: [
      { name: 'Nazar', does: { Strzyżenie: null, Broda: null }, hours: [600, 840] },
      { name: 'Ołeh', does: { Strzyżenie: 16_000 }, hours: [600, 840], specialties: ['barber'] },
      { name: 'Iga', does: { Broda: 9_000 }, hours: [600, 840] },
    ],
  });
});

const at = (minute: number, date = day) => zonedToInstant(date, minute, TZ);
const visit = (staff: string, minute: number, minutes = 60, date = day, service = 'Strzyżenie') =>
  makeVisit(ctx, salon, { service, staff, start: at(minute, date), minutes });
const path = (rest: string, slug = salon.slug) => `/v1/public/locations/${slug}/${rest}`;
const shaped = <T extends { body: unknown }>(name: string, res: T) => {
  expect(registeredResponseSchema(name).safeParse(res.body).error).toBeUndefined();
  return res;
};
const lostTime = async (minute: number, extra: Record<string, unknown> = {}) =>
  shaped(
    'TimeAlternatives',
    await ctx
      .http()
      .post(path('alternatives'))
      .send({
        serviceId: salon.services.Strzyżenie,
        staffId: salon.staff.Nazar,
        start: new Date(at(minute)).toISOString(),
        ...extra,
      })
      .expect(200),
  ).body;
const page = async (key: string, query = '') =>
  shaped(
    'SpecialistPage',
    await ctx
      .http()
      .get(path(`specialists/${key}${query}`))
      .expect(200),
  ).body;
const nearest = async () =>
  shaped('PublicNearestTime', await ctx.http().get(path('nearest-time')).expect(200)).body;
type Time = { date: string; time: string };
const clock = (times: Time[]) =>
  times.map((t) => `${t.date === day ? '' : t.date} ${t.time}`.trim());

describe('a lost time', () => {
  it('same specialist, same day first, nearest to it; others at that hour at their own price', async () => {
    await visit('Nazar', 660);
    const res = await lostTime(660);
    expect(res).toMatchObject({
      stillFree: false,
      currency: 'PLN',
      timezone: TZ,
      lost: { date: day, time: '11:00' },
    });
    expect(clock(res.nearest)).toEqual(['10:00', '12:00', '12:15']);
    expect(res.nearest.every((t: { staffName: string }) => t.staffName === 'Nazar')).toBe(true);
    expect(res.sameHour).toMatchObject([
      {
        name: 'Ołeh',
        service: { priceGrosze: 16_000, durationMinutes: 60 },
        times: [{ date: day, time: '11:00', priceGrosze: 16_000, discountPercent: null }],
      },
    ]);
    // Nothing is held or changed by asking.
    expect(await ctx.prisma.appointment.count()).toBe(1);
  });

  it('goes on to the next days when that day is full', async () => {
    await visit('Nazar', 600, 180);
    await visit('Ołeh', 600, 240);
    const res = await lostTime(660);
    const next = addDays(day, 1);
    expect(clock(res.nearest)).toEqual(['13:00', `${next} 10:00`, `${next} 10:15`]);
    expect(res.sameHour).toEqual([]);
  });

  it('their own duration decides: a longer service does not fit beside another visit', async () => {
    await ctx.prisma.staffService.update({
      where: {
        staffId_serviceId: {
          staffId: salon.staff.Ołeh!,
          serviceId: salon.services.Strzyżenie!,
        },
      },
      data: { durationMinutes: 90 },
    });
    await visit('Nazar', 660);
    expect((await lostTime(660)).sameHour).toMatchObject([
      { name: 'Ołeh', service: { durationMinutes: 90 } },
    ]);
    await visit('Ołeh', 735);
    expect((await lostTime(660)).sameHour).toEqual([]);
  });

  it('anyone: the nearest of all, and nobody is listed twice', async () => {
    await visit('Nazar', 660);
    await visit('Ołeh', 660);
    const res = await lostTime(660, { staffId: undefined });
    expect(clock(res.nearest)).toEqual(['10:00', '12:00', '12:15']);
    expect(res.sameHour).toEqual([]);
    expect(res.stillFree).toBe(false);
  });

  it('the client’s own hold is not in the way, a stranger’s is', async () => {
    const held = await ctx
      .http()
      .post(path('holds'))
      .send({
        serviceId: salon.services.Strzyżenie,
        staffId: salon.staff.Nazar,
        start: new Date(at(600)).toISOString(),
      })
      .expect(201);
    await visit('Nazar', 660);
    expect(clock((await lostTime(660)).nearest)).toEqual(['12:00', '12:15', '12:30']);
    const own = await lostTime(660, { holdToken: held.body.holdToken });
    expect(clock(own.nearest)).toEqual(['10:00', '12:00', '12:15']);
    const wrong = await lostTime(660, { holdToken: 'x'.repeat(40) });
    expect(wrong.nearest).toEqual((await lostTime(660)).nearest);
  });

  it('a happy hour is in the price; a time given back is free again', async () => {
    await ctx.prisma.happyHour.create({
      data: {
        locationId: salon.locationId,
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        startMinute: 660,
        endMinute: 720,
        discountPercent: 25,
      },
    });
    const res = await lostTime(660);
    expect(res.stillFree).toBe(true);
    expect(res.sameHour[0]).toMatchObject({
      service: { priceGrosze: 16_000 },
      times: [{ priceGrosze: 12_000, discountPercent: 25 }],
    });
  });

  it('a past time, another salon’s service, wrong input, too many questions', async () => {
    const past = await lostTime(0, { start: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    expect(past.stillFree).toBe(false);
    expect(past.nearest).toHaveLength(3);
    const post = (body: object) => ctx.http().post(path('alternatives')).send(body);
    const start = new Date(at(660)).toISOString();
    await post({ serviceId: randomUUID(), start }).expect(404);
    await post({ serviceId: salon.services.Broda, start: 'soon' }).expect(400);
    const limiter = ctx.app.get(RateLimiterService);
    limiter.reset();
    limiter.enabled = true;
    const ask = { serviceId: salon.services.Broda, start };
    for (let i = 0; i < 60; i++) await post(ask).expect(200);
    await post(ask).expect(429);
  });
});

describe('the nearest time on the first screen', () => {
  it('is of the service booked most lately, else of the first listed', async () => {
    expect((await nearest()).nearest).toMatchObject({
      serviceName: 'Strzyżenie',
      staffName: 'Nazar',
      priceGrosze: 14_000,
      durationMinutes: 60,
      discountPercent: null,
    });
    const ago = (days: number) => addDays(localToday(Date.now(), TZ), -days);
    // Long ago does not count.
    for (const d of [100, 110, 120]) await visit('Nazar', 600, 60, ago(d));
    await visit('Nazar', 600, 30, ago(5), 'Broda');
    expect((await nearest()).nearest).toMatchObject({ serviceName: 'Broda', priceGrosze: 8_000 });
    // Cancelled visits do not either.
    for (const d of [3, 4])
      await makeVisit(ctx, salon, {
        service: 'Strzyżenie',
        staff: 'Nazar',
        start: at(600, ago(d)),
        status: 'cancelled',
      });
    expect((await nearest()).nearest.serviceName).toBe('Broda');
    // A service nobody does any more cannot be offered.
    await ctx.prisma.staffService.deleteMany({ where: { serviceId: salon.services.Broda } });
    expect((await nearest()).nearest.serviceName).toBe('Strzyżenie');
  });

  it('is the earliest of all who do it, and none after 7 days', async () => {
    await ctx.prisma.staffMember.update({
      where: { id: salon.staff.Nazar },
      data: { services: { deleteMany: { serviceId: salon.services.Strzyżenie } } },
    });
    expect((await nearest()).nearest).toMatchObject({ staffName: 'Ołeh', priceGrosze: 16_000 });
    const today = localToday(Date.now(), TZ);
    await ctx.prisma.timeOff.createMany({
      data: [salon.staff.Nazar!, salon.staff.Ołeh!].map((staffId) => ({
        staffId,
        startsAt: new Date(at(0, today)),
        endsAt: new Date(at(0, addDays(today, 7))),
      })),
    });
    expect((await nearest()).nearest).toBeNull();
  });

  it('an empty salon has none; a closed one is not found', async () => {
    await ctx.prisma.staffMember.updateMany({ data: { active: false } });
    expect((await nearest()).nearest).toBeNull();
    await ctx.http().get(path('nearest-time', 'nowhere')).expect(404);
  });
});

describe('the specialist’s page', () => {
  it('shows who they are, their own prices and the nearest times', async () => {
    await ctx.prisma.staffMember.update({
      where: { id: salon.staff.Ołeh },
      data: { bio: 'Od 2014', handle: 'oleh', skills: ['fade'] },
    });
    const res = await page('OLEH');
    expect(res).toMatchObject({
      staffId: salon.staff.Ołeh,
      handle: 'oleh',
      name: 'Ołeh',
      bookable: true,
      salon: { slug: salon.slug, name: 'Times', currency: 'PLN' },
      profile: {
        bio: 'Od 2014',
        skills: ['fade'],
        specialties: ['barber'],
        rating: null,
        reviewCount: 0,
        works: [],
        services: [{ name: 'Strzyżenie', priceGrosze: 16_000, durationMinutes: 60 }],
      },
      timesFor: salon.services.Strzyżenie,
      others: [],
    });
    expect(res.times).toHaveLength(3);
    expect(res.times[0].priceGrosze).toBe(16_000);
    // Nothing private of the salon's card of a specialist.
    for (const secret of ['commission', 'userId', 'email', 'oldHandles'])
      expect(JSON.stringify(res)).not.toContain(secret);
  });

  it('times of the asked service, else of the one booked with them most', async () => {
    expect((await page(salon.staff.Nazar!)).timesFor).toBe(salon.services.Strzyżenie);
    await visit('Nazar', 600, 30, day, 'Broda');
    expect((await page(salon.staff.Nazar!)).timesFor).toBe(salon.services.Broda);
    const asked = await page(salon.staff.Nazar!, `?serviceId=${salon.services.Strzyżenie}`);
    expect(asked.timesFor).toBe(salon.services.Strzyżenie);
    // Not their service: theirs are shown.
    const notTheirs = await page(salon.staff.Iga!, `?serviceId=${salon.services.Strzyżenie}`);
    expect(notTheirs.timesFor).toBe(salon.services.Broda);
  });

  it('who left: says so, offers the others, and nothing about them', async () => {
    await ctx.prisma.staffMember.update({
      where: { id: salon.staff.Nazar },
      data: { active: false, bio: 'Teraz w innym salonie', handle: 'nazar' },
    });
    const res = await page('nazar', `?serviceId=${salon.services.Broda}`);
    expect(res).toMatchObject({
      name: 'Nazar',
      bookable: false,
      profile: null,
      timesFor: null,
      times: [],
    });
    expect(JSON.stringify(res)).not.toContain('innym salonie');
    // Who does the asked service first, then the rest with what they do.
    expect(
      res.others.map((o: { name: string; service: { name: string }; times: unknown[] }) => [
        o.name,
        o.service.name,
        o.times.length,
      ]),
    ).toEqual([
      ['Iga', 'Broda', 3],
      ['Ołeh', 'Strzyżenie', 3],
    ]);
    // Active, but without any service: as on the salon page, not bookable.
    await ctx.prisma.staffService.deleteMany({ where: { staffId: salon.staff.Iga } });
    expect((await page(salon.staff.Iga!)).bookable).toBe(false);
  });

  it('an earlier handle opens the same page; another salon’s specialist does not', async () => {
    await ctx.prisma.staffMember.update({
      where: { id: salon.staff.Nazar },
      data: { handle: 'nazar-b', oldHandles: ['nazar'] },
    });
    for (const key of ['nazar', 'nazar-b', salon.staff.Nazar!])
      expect(await page(key)).toMatchObject({ staffId: salon.staff.Nazar, handle: 'nazar-b' });
    const other = await makeSalon(ctx, {
      name: 'Other',
      services: { X: { price: 1 } },
      staff: [{ name: 'Nazar', does: { X: null } }],
    });
    for (const key of ['nazar', salon.staff.Nazar!, randomUUID(), 'no%20one', '%27'])
      await ctx
        .http()
        .get(path(`specialists/${key}`, other.slug))
        .expect(404);
  });
});

it('the salon page tells how many days ahead can be booked, and ranges reach that far', async () => {
  await ctx.prisma.location.update({
    where: { id: salon.locationId },
    data: { bookingHorizonDays: 60 },
  });
  const res = await ctx.http().get(`/v1/public/locations/${salon.slug}`).expect(200);
  expect(res.body.bookingHorizonDays).toBe(60);
  expect(res.body.staff[0].handle).toBe(salon.staff.Nazar);
  const today = localToday(Date.now(), TZ);
  const free = async (from: number, to: number) => {
    const answer = await ctx
      .http()
      .get(path('availability'))
      .query({
        serviceId: salon.services.Strzyżenie,
        from: addDays(today, from),
        to: addDays(today, to),
      })
      .expect(200);
    return (answer.body.slots as { start: string }[]).map((s) =>
      localToday(Date.parse(s.start), TZ),
    );
  };
  expect(new Set(await free(31, 60)).size).toBe(30);
  expect(await free(61, 65)).toEqual([]);
});
