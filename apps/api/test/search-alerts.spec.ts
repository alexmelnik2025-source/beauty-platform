import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { SearchAlertsService } from '../src/client/search-alerts.service';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, zonedToInstant } from '../src/scheduling/time';
import { PeopleService } from '../src/search/people.service';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';
import { makeSalon, north, WARSAW, type MadeSalon, type SpecialistFixture } from './search-fixture';

const DAY = '2027-03-10';
const at = (time: string, day = DAY) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return new Date(zonedToInstant(day, h * 60 + m, 'Europe/Warsaw'));
};
const ANNA = 'anna.client@example.com';
const url = '/v1/client/search-alerts';
const PHONE = 'ExponentPushToken[abcdefghijkl]';
type Auth = { Authorization: string };

let ctx: TestContext;
let alerts: SearchAlertsService;
let nazar: MadeSalon;
let others: MadeSalon;
let visit: { id: string };
beforeAll(async () => {
  ctx = await createTestApp();
  alerts = ctx.app.get(SearchAlertsService);
});
afterAll(async () => {
  await ctx.app.close();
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
/** The whole evening of a specialist is taken by one visit. */
const fill = (salon: MadeSalon, name: string, more: object = {}) =>
  ctx.prisma.appointment.create({
    data: {
      locationId: salon.locationId,
      staffId: salon.staff[name]!,
      serviceId: salon.services[CUT]!,
      status: 'confirmed',
      source: 'manual',
      startAt: at('16:30'),
      endAt: at('20:00'),
      blockedUntil: at('20:00'),
      durationMinutes: 210,
      bufferMinutes: 0,
      priceGrosze: 14000,
      ...more,
    },
  });
const free = (id: string) =>
  ctx.prisma.appointment.update({ where: { id }, data: { status: 'cancelled' } });
const minutes = (n: number) => vi.setSystemTime(at('12:00').getTime() + n * 60_000);

const WANTED = {
  q: CUT,
  skills: ['curly_hair'],
  date: DAY,
  fromMinute: 17 * 60,
  maxPriceGrosze: 20000,
  currency: 'PLN',
  near: WARSAW,
  radiusKm: 5,
};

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
const create = async (auth: Auth, body: object = WANTED) => {
  const res = await ctx.http().post(url).set(auth).send(body).expect(201);
  const shape = registeredResponseSchema('SearchAlert').safeParse(res.body);
  expect(shape.error?.issues ?? []).toEqual([]);
  return res.body;
};
const list = async (auth: Auth) => (await ctx.http().get(url).set(auth).expect(200)).body.items;

beforeEach(async () => {
  await resetState(ctx);
  vi.useFakeTimers({ toFake: ['Date'], now: at('11:50') });
  const cut = { [CUT]: { price: 14000, minutes: 60 } };
  nazar = await makeSalon(ctx, {
    name: 'GESTALT',
    at: north(2),
    services: cut,
    staff: [barber('Nazar')],
  });
  // Nobody of them answers the search, free or not.
  others = await makeSalon(ctx, {
    name: 'Daleko',
    at: north(9),
    services: cut,
    staff: [barber('Daleki')],
  });
  await makeSalon(ctx, {
    name: 'Obok',
    at: north(1),
    services: cut,
    staff: [
      barber('Bez znaku', { skills: [] }),
      barber('Drogi', { does: { [CUT]: 25000 } }),
      barber('Poranny', { hours: [600, 900], skills: ['fade'] }),
    ],
  });
  visit = await fill(nazar, 'Nazar');
  minutes(0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('"Powiadom mnie" for an empty search (owner 02.01.2027)', () => {
  it('one message when somebody who meets everything becomes free, then it is over', async () => {
    const anna = await signIn(ANNA);
    await ctx
      .http()
      .post('/v1/client/push-devices')
      .set(anna)
      .send({ token: PHONE, platform: 'ios', locale: 'pl' });
    const alert = await create(anna);
    expect(alert).toMatchObject({
      q: CUT,
      skills: ['curly_hair'],
      date: DAY,
      fromMinute: 1020,
      toMinute: null,
      maxPriceGrosze: 20000,
      status: 'waiting',
      notifiedAt: null,
    });
    // The client's place is nowhere: neither the point nor the radius.
    const stored = await ctx.prisma.searchAlert.findFirstOrThrow({ include: { offers: true } });
    const text = JSON.stringify(stored);
    for (const word of ['52.2', '21.0', 'near', 'radius', 'latitude'])
      expect(text).not.toContain(word);
    expect(stored.offers.map((o) => o.staffId)).toEqual([nazar.staff.Nazar]);
    expect(stored.expiresAt).toEqual(at('00:00', addDays(DAY, 1)));

    minutes(5);
    expect(await alerts.sweep()).toBe(0);
    await free(visit.id);
    ctx.mail.clear();
    expect(await alerts.sweep()).toBe(1);
    expect(await alerts.sweep()).toBe(0);
    // The database decides by its own clock what is due.
    vi.useRealTimers();
    await ctx.prisma.notificationOutbox.updateMany({ data: { nextAttemptAt: new Date() } });
    await ctx.app.get(OutboxService).drain();
    const mails = ctx.mail.sent.filter((m) => m.to === ANNA);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe('Zwolnił się termin: GESTALT');
    expect(mails[0]!.text).toContain('u Nazar');
    expect(mails[0]!.text).toContain('17:00, 17:15, 17:30');
    expect(mails[0]!.text).toContain(
      `/pl/b/${nazar.slug}?service=${nazar.services[CUT]}&staff=${nazar.staff.Nazar}`,
    );
    expect(ctx.clientPush.to(PHONE)).toHaveLength(1);
    expect(ctx.clientPush.to(PHONE)[0]).toMatchObject({
      title: 'Zwolnił się termin',
      data: { type: 'search_alert', searchAlertId: alert.id },
    });
    expect(ctx.clientPush.to(PHONE)[0]!.body).toContain('17:00');
    expect(await list(anna)).toMatchObject([{ id: alert.id, status: 'notified' }]);
  });

  it('looks again only at what changed, and at the rest every ten minutes', async () => {
    const anna = await signIn(ANNA);
    await create(anna);
    const looked = vi.spyOn(ctx.app.get(PeopleService), 'candidates');
    minutes(3);
    await alerts.sweep();
    expect(looked).not.toHaveBeenCalled();
    // Somebody else's calendar.
    await fill(others, 'Daleki');
    await alerts.sweep();
    expect(looked).not.toHaveBeenCalled();
    // Nazar's, but another hour: looked at, nobody free.
    await fill(nazar, 'Nazar', {
      startAt: at('10:00'),
      endAt: at('10:30'),
      blockedUntil: at('10:30'),
    });
    expect(await alerts.sweep()).toBe(0);
    expect(looked).toHaveBeenCalledTimes(1);
    // Once more, in case a booking was being saved just then; and then no more.
    for (const minute of [5, 6, 7]) {
      minutes(minute);
      await alerts.sweep();
    }
    expect(looked).toHaveBeenCalledTimes(2);
    // New working hours leave no trace in the calendar: noticed within ten minutes.
    await ctx.prisma.workingHours.updateMany({
      where: { staffId: nazar.staff.Nazar },
      data: { endMinute: 1320 },
    });
    minutes(8);
    expect(await alerts.sweep()).toBe(0);
    minutes(16);
    expect(await alerts.sweep()).toBe(1);
    looked.mockRestore();
  });

  it('a block taken away and a hold that ran out also free the time', async () => {
    const anna = await signIn(ANNA);
    await free(visit.id);
    const block = await ctx.prisma.timeBlock.create({
      data: { locationId: nazar.locationId, startAt: at('16:00'), endAt: at('21:00') },
    });
    await create(anna);
    minutes(3);
    expect(await alerts.sweep()).toBe(0);
    await ctx.prisma.timeBlock.update({
      where: { id: block.id },
      data: { deletedAt: new Date() },
    });
    expect(await alerts.sweep()).toBe(1);

    await fill(nazar, 'Nazar', {
      status: 'held',
      holdExpiresAt: at('12:08'),
      holdTokenHash: 'held',
    });
    await create(anna);
    minutes(6);
    expect(await alerts.sweep()).toBe(0);
    minutes(9);
    expect(await alerts.sweep()).toBe(1);
  });

  it('names the specialist and the salon asked for, so that the app opens the same search', async () => {
    const anna = await signIn(ANNA);
    expect(await create(anna)).toMatchObject({ specialist: null, salon: null });
    const body = { ...WANTED, staffId: nazar.staff.Nazar, salon: nazar.slug };
    const names = {
      specialist: { id: nazar.staff.Nazar, name: 'Nazar' },
      salon: { slug: nazar.slug, name: 'GESTALT' },
    };
    expect(await create(anna, body)).toMatchObject(names);
    expect((await list(anna))[0]).toMatchObject(names);
  });

  it('asks everything again: one who no longer fits is not offered', async () => {
    const anna = await signIn(ANNA);
    await create(anna);
    await ctx.prisma.staffMember.update({
      where: { id: nazar.staff.Nazar },
      data: { skills: [] },
    });
    await free(visit.id);
    minutes(2);
    expect(await alerts.sweep()).toBe(0);
  });

  it('says why an alert makes no sense', async () => {
    const anna = await signIn(ANNA);
    const refused = async (body: object, status: number, code: string) => {
      const res = await ctx.http().post(url).set(anna).send(body).expect(status);
      expectError(res.body, code);
    };
    await ctx.http().post(url).send(WANTED).expect(401);
    await refused({ ...WANTED, fromMinute: 900 }, 409, 'OFFERS_AVAILABLE');
    await refused({ ...WANTED, skills: ['nail_art'] }, 409, 'NOBODY_TO_WATCH');
    await refused({ ...WANTED, date: '2027-03-01' }, 400, 'ALERT_DATE');
    await refused({ ...WANTED, fromMinute: 540, toMinute: 600 }, 400, 'ALERT_DATE');
    await refused({ ...WANTED, date: undefined }, 400, 'VALIDATION_ERROR');
    expect(await ctx.prisma.searchAlert.count()).toBe(0);

    // The same conditions again are the same alert, from another place too.
    const first = await create(anna);
    const again = await create(anna, { ...WANTED, near: north(1) });
    expect(again.id).toBe(first.id);
    for (let i = 1; i < 5; i++) await create(anna, { ...WANTED, fromMinute: 1020 + i });
    await refused({ ...WANTED, fromMinute: 1030 }, 409, 'TOO_MANY_ALERTS');
  });

  it('cancelled by its owner only, and over with its hours', async () => {
    const anna = await signIn(ANNA);
    const bob = await signIn('bob.client@example.com');
    const alert = await create(anna);
    expect(await list(bob)).toEqual([]);
    await ctx.http().delete(`${url}/${alert.id}`).set(bob).expect(204);
    expect(await list(anna)).toHaveLength(1);
    await ctx.http().delete(`${url}/${alert.id}`).set(anna).expect(204);
    expect(await list(anna)).toEqual([]);
    await free(visit.id);
    expect(await alerts.sweep()).toBe(0);

    visit = await fill(nazar, 'Nazar');
    await create(anna);
    const data = await ctx.http().get('/v1/client/export').set(anna).expect(200);
    expect(data.body.searchAlerts.map((a: { status: string }) => a.status)).toEqual([
      'cancelled',
      'waiting',
    ]);
    vi.setSystemTime(at('00:01', addDays(DAY, 1)));
    await free(visit.id);
    expect(await alerts.sweep()).toBe(0);
    expect(await list(anna)).toEqual([]);
    vi.setSystemTime(at('00:02', addDays(DAY, 2)));
    await alerts.sweep();
    expect(await ctx.prisma.searchAlert.count()).toBe(0);
  });
});
