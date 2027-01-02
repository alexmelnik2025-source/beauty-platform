import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  at,
  bookInSalon,
  dayAhead,
  drainDue,
  drainNow,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import {
  createTestApp,
  expectError,
  LOCATION,
  PASSWORD,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;
let start: string;
let path: string;
let memberId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  const member = await ctx.prisma.membership.update({
    where: { userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId } },
    data: { locations: { create: { locationId: salon.locationId } } },
  });
  memberId = member.id;
  start = at(dayAhead(2), 10);
  const visit = await bookInSalon(ctx, salon, start);
  path = salon.base + '/appointments/' + visit.id + '/reschedule';
  await drainDue(ctx);
});

const change = (version: number, values: object = {}, actor = salon.owner) =>
  ctx
    .http()
    .post(path)
    .set(actor.auth)
    .send({ version, start, ...values });

it.each(['owner', 'manager', 'reception', 'specialist'] as const)(
  '%s can undo once, with no client change sent even after the queue is due',
  async (role) => {
    if (role === 'reception')
      await ctx.prisma.membership.update({
        where: { id: memberId },
        data: { staffAccess: 'reception' },
      });
    const actor = role === 'owner' || role === 'manager' ? salon[role] : salon.kasia;
    const edit =
      role === 'specialist'
        ? { durationMinutes: 45 }
        : { start: at(dayAhead(2), 12), staffId: salon.otherStaffId };
    const saved = await change(1, edit, actor).expect(200);
    const queued = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: { type: 'client_changed' },
    });
    expect(queued.nextAttemptAt.getTime() - queued.createdAt.getTime()).toBeGreaterThanOrEqual(
      10_000,
    );
    await drainDue(ctx);
    const undo = () =>
      change(saved.body.version, { durationMinutes: 30, staffId: salon.staffId }, actor);
    const results = await Promise.all([undo(), undo()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 200)!.body).toMatchObject({
      start,
      staff: { id: salon.staffId },
      durationMinutes: 30,
      version: 3,
    });
    await drainNow(ctx);
    expect(
      await ctx.prisma.notificationOutbox.findMany({ where: { type: 'client_changed' } }),
    ).toEqual([expect.objectContaining({ status: 'skipped' })]);
  },
);

it('checks current access on undo and keeps the newer version', async () => {
  await change(1, { durationMinutes: 45 }, salon.kasia).expect(200);
  const undo = () => change(2, { durationMinutes: 30 }, salon.kasia);
  await ctx.prisma.membership.update({
    where: { id: memberId },
    data: { permissionOverrides: { changeOwnAppointments: false } },
  });
  await undo().expect(403);
  const branch = await ctx
    .http()
    .post('/v1/organizations/' + salon.orgId + '/locations')
    .set(salon.owner.auth)
    .send({ ...LOCATION, name: 'Drugi' })
    .expect(201);
  await ctx.prisma.membership.update({
    where: { id: memberId },
    data: {
      permissionOverrides: {},
      locations: { deleteMany: {}, create: { locationId: branch.body.id } },
    },
  });
  await undo().expect(404);
  await ctx.prisma.membership.delete({ where: { id: memberId } });
  await undo().expect(404);
  await change(2, {}, await signUp(ctx, 'outside@example.com')).expect(404);
  await change(2, { durationMinutes: 60 }, salon.manager).expect(200);
  expectError((await change(2, { durationMinutes: 30 }).expect(409)).body, 'VERSION_CONFLICT');
  expect(
    (await ctx.http().get(path.replace('/reschedule', '')).set(salon.owner.auth).expect(200)).body
      .durationMinutes,
  ).toBe(60);
});

it('only the author can reverse the exact recent extension of a running visit', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(start) + 60_000 });
  try {
    // Refresh auth after advancing to the visit.
    const login = async (actor: Salon['owner']) => {
      const res = await ctx
        .http()
        .post('/v1/auth/login')
        .send({ email: actor.email, password: PASSWORD })
        .expect(200);
      actor.auth = { Authorization: 'Bearer ' + res.body.accessToken };
    };
    await login(salon.owner);
    await login(salon.manager);
    await change(1, { durationMinutes: 45 }).expect(200);
    await change(2, { durationMinutes: 35 }).expect(400);
    await change(2, { durationMinutes: 30 }, salon.manager).expect(400);
    await change(2, { durationMinutes: 30 }).expect(200);
    await change(3, { durationMinutes: 45 }).expect(200);
    await ctx.prisma
      .$executeRaw`UPDATE appointment_event SET created_at = now() - interval '1 minute' WHERE type = 'rescheduled'`;
    await change(4, { durationMinutes: 30 }).expect(400);
  } finally {
    vi.useRealTimers();
  }
});
