import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { WaitlistService } from '../src/waitlist/waitlist.service';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** J076: the client leaves (or is removed) in the very moment a freed time is held for them. */

const TZ = 'Europe/Warsaw';
const noon = () => zonedToInstant(localToday(Date.now(), TZ), 12 * 60, TZ);
const ANNA = 'anna.client@example.com';

let ctx: TestContext;
let waitlist: WaitlistService;
let owner: SignedInUser;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;
let token: string;

beforeAll(async () => {
  ctx = await createTestApp();
  waitlist = ctx.app.get(WaitlistService);
});
afterAll(async () => {
  await ctx.app.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const join = (email: string) =>
  ctx.http().post(`/v1/public/locations/${slug}/waitlist`).send({
    serviceId,
    staffId,
    date: day,
    name: 'Anna Kowalska',
    email,
    locale: 'pl',
    acceptTerms: true,
  });

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  slug = org.slug;
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  const post = (path: string, body: object) =>
    ctx.http().post(`${base}${path}`).set(owner.auth).send(body);
  serviceId = (
    await post('/services', {
      name: 'Strzyżenie',
      durationMinutes: 45,
      priceGrosze: 8000,
    }).expect(201)
  ).body.id;
  staffId = (await post('/staff', { displayName: 'Kasia', serviceIds: [serviceId] }).expect(201))
    .body.id;
  // One visit fits a day.
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '09:45' }],
      })),
    })
    .expect(200);
  const { version } = (await ctx.http().get(base).set(owner.auth).expect(200)).body;
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);

  // Anna waits for a full day, and the visit that filled it is cancelled.
  day = addDays(localToday(Date.now(), TZ), 3);
  const visit = await post('/appointments', {
    serviceId,
    staffId,
    start: new Date(zonedToInstant(day, 540, TZ)).toISOString(),
    customer: { name: 'Jan Nowak', phone: '+48600000001' },
  }).expect(201);
  await join(ANNA).expect(201);
  await ctx.app.get(OutboxService).drain();
  token = ctx.mail.lastTo(ANNA)!.text.match(/\/pl\/w\/([\w-]+)/)![1]!;
  await post(`/appointments/${visit.body.id}/cancel`, {
    version: visit.body.version,
    reason: 'Choroba',
  }).expect(200);
});

/** The client is off the list, the time is free again and no offer is sent. */
async function expectLeft() {
  expect(await ctx.prisma.waitlistEntry.findFirstOrThrow()).toMatchObject({ status: 'cancelled' });
  expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(0);
  const mails = ctx.mail.allTo(ANNA).length;
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.allTo(ANNA)).toHaveLength(mails);
  // Free on the booking page: nobody else has to wait for the hold to run out.
  expect((await join('bob.client@example.com').expect(409)).body.error.code).toBe(
    'SLOTS_AVAILABLE',
  );
}

it('"Wypisz się" also works when the time was offered while the request was on its way', async () => {
  const service = waitlist as unknown as { leave(entry: unknown): Promise<void> };
  const leave = service.leave.bind(waitlist);
  // The entry was read as waiting; the round of offers finishes before it is changed.
  vi.spyOn(service, 'leave').mockImplementationOnce(async (entry) => {
    expect(await waitlist.sweep(noon())).toBe(1);
    await leave(entry);
  });
  const left = await ctx.http().post(`/v1/public/waitlist/${token}/cancel`).expect(200);
  expect(left.body.status).toBe('cancelled');
  await expectLeft();
});

it('"Usuń z listy" gives back a time held while the salon was removing the client', async () => {
  const { id } = await ctx.prisma.waitlistEntry.findFirstOrThrow();
  const original = ctx.prisma.$transaction.bind(ctx.prisma) as (...args: unknown[]) => unknown;
  let raced = false;
  vi.spyOn(ctx.prisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
    if (!raced) {
      raced = true;
      expect(await waitlist.sweep(noon())).toBe(1);
    }
    return original(...args);
  }) as never);
  const removed = await ctx.http().post(`${base}/waitlist/${id}/remove`).set(owner.auth);
  expect(removed.status).toBeLessThan(300);
  expect(raced).toBe(true);
  await expectLeft();
});
