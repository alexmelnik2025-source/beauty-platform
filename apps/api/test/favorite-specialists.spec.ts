import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, zonedToInstant } from '../src/scheduling/time';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';
import { makeSalon, type MadeSalon } from './search-fixture';

const DAY = '2027-03-10';
const NOON = zonedToInstant(DAY, 720, 'Europe/Warsaw');
const ANNA = 'anna.client@example.com';
const url = '/v1/client/favorite-specialists';
type Auth = { Authorization: string };

let ctx: TestContext;
let salon: MadeSalon;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  vi.useFakeTimers({ toFake: ['Date'], now: NOON });
  salon = await makeSalon(ctx, {
    name: 'GESTALT',
    services: {
      'Strzyżenie męskie': { price: 14000, minutes: 60 },
      Broda: { price: 8000, minutes: 30 },
    },
    staff: [
      {
        name: 'Nazar',
        does: { 'Strzyżenie męskie': null, Broda: null },
        specialties: ['barber'],
        skills: ['curly_hair'],
        hours: [600, 765],
      },
      { name: 'Ilya', does: { 'Strzyżenie męskie': null }, hours: null },
      { name: 'Recepcja', does: {} },
    ],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

async function signIn(email: string): Promise<Auth> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}
const put = (auth: Auth, staff: string | undefined, status = 204) =>
  ctx.http().put(`${url}/${staff}`).set(auth).expect(status);
const list = async (auth: Auth) => {
  const res = await ctx.http().get(url).set(auth).expect(200);
  const shape = registeredResponseSchema('FavoriteSpecialists').safeParse(res.body);
  expect(shape.error?.issues ?? []).toEqual([]);
  return res.body.items;
};

describe('client app: favourite specialists (owner 02.01.2027)', () => {
  it('needs a client session', async () => {
    await ctx.http().get(url).expect(401);
    await ctx.http().put(`${url}/${salon.staff.Nazar}`).expect(401);
    await ctx.http().delete(`${url}/${salon.staff.Nazar}`).expect(401);
  });

  it('before any visit: saved once, newest first, with the nearest free time; nothing is sent', async () => {
    const anna = await signIn(ANNA);
    const sent = await ctx.prisma.notificationOutbox.count();
    await put(anna, salon.staff.Nazar);
    vi.setSystemTime(NOON + 1000);
    await put(anna, salon.staff.Ilya);
    await put(anna, salon.staff.Nazar);
    const items = await list(anna);
    expect(items.map((i: { name: string }) => i.name)).toEqual(['Ilya', 'Nazar']);
    // A second after noon: 12:15, the last start of his shortest service today.
    expect(items[1]).toEqual({
      staffId: salon.staff.Nazar,
      name: 'Nazar',
      photoUrl: null,
      specialties: ['barber'],
      customSpecialty: null,
      skills: ['curly_hair'],
      rating: null,
      reviewCount: 0,
      salon: {
        slug: salon.slug,
        name: 'GESTALT',
        addressLine: 'ul. Prosta 1',
        city: 'Warszawa',
        timezone: 'Europe/Warsaw',
      },
      bookable: true,
      serviceId: salon.services.Broda,
      nearestTime: { start: new Date(NOON + 900_000).toISOString(), date: DAY, time: '12:15' },
      noTimesUntil: null,
      addedAt: new Date(NOON).toISOString(),
    });
    expect(items[0]).toMatchObject({
      bookable: true,
      nearestTime: null,
      serviceId: salon.services['Strzyżenie męskie'],
    });
    const { bookingHorizonDays } = await ctx.prisma.location.findUniqueOrThrow({
      where: { id: salon.locationId },
    });
    expect(items[0].noTimesUntil).toBe(addDays(DAY, bookingHorizonDays));
    expect(await ctx.prisma.notificationOutbox.count()).toBe(sent);
    // Nobody else sees the list.
    expect(await list(await signIn('bob.client@example.com'))).toEqual([]);

    for (let i = 0; i < 2; i++)
      await ctx.http().delete(`${url}/${salon.staff.Nazar}`).set(anna).expect(204);
    expect(await list(anna)).toHaveLength(1);
  });

  it('one who left is "no longer takes bookings here", and never where they went', async () => {
    const anna = await signIn(ANNA);
    await put(anna, salon.staff.Nazar);
    await makeSalon(ctx, {
      name: 'Nowy salon',
      services: { Broda: { price: 9000 } },
      staff: [{ name: 'Nazar', does: { Broda: null } }],
    });
    await ctx.prisma.staffMember.update({
      where: { id: salon.staff.Nazar },
      data: { active: false },
    });
    const items = await list(anna);
    expect(items).toMatchObject([
      {
        name: 'Nazar',
        bookable: false,
        photoUrl: null,
        specialties: [],
        skills: [],
        serviceId: null,
        nearestTime: null,
        noTimesUntil: null,
        salon: { name: 'GESTALT' },
      },
    ]);
    expect(JSON.stringify(items)).not.toContain('Nowy salon');
    await put(anna, salon.staff.Nazar, 404);
  });

  it('only who can be booked, and 100 at most', async () => {
    const anna = await signIn(ANNA);
    await put(anna, salon.staff.Recepcja, 404);
    await put(anna, 'nobody', 404);
    const { id: personId } = await ctx.prisma.person.findFirstOrThrow({ where: { email: ANNA } });
    const extra = await ctx.prisma.staffMember.createManyAndReturn({
      data: Array.from({ length: 99 }, (_, i) => ({
        locationId: salon.locationId,
        displayName: `S${i}`,
      })),
      select: { id: true },
    });
    await ctx.prisma.clientFavoriteStaff.createMany({
      data: extra.map(({ id: staffId }) => ({ personId, staffId })),
    });
    const both = await Promise.all(
      [salon.staff.Nazar, salon.staff.Ilya].map((id) => ctx.http().put(`${url}/${id}`).set(anna)),
    );
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
    expectError(both.find((r) => r.status === 409)!.body, 'TOO_MANY_FAVORITES');
  });

  it('is in the client’s data', async () => {
    const anna = await signIn(ANNA);
    await put(anna, salon.staff.Nazar);
    const data = await ctx.http().get('/v1/client/export').set(anna).expect(200);
    expect(data.body.favoriteSpecialists).toEqual([
      { specialist: 'Nazar', salon: 'GESTALT', since: new Date(NOON).toISOString() },
    ]);
  });
});
