import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { at, bookInSalon, dayAhead, setUpSalon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  PASSWORD,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;

async function prepare() {
  ctx = await createTestApp();
  await resetState(ctx);
  const day = dayAhead(1);
  const start = at(day, 10);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(at(day, 9, 59)) });

  const salon = await setUpSalon(ctx);
  await ctx.prisma.membership.update({
    where: { userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId } },
    data: { locations: { create: { locationId: salon.locationId } } },
  });
  const other = await signUp(ctx, 'another@example.com');
  const branch = await createOrgWithLocation(ctx, other, 'Other');
  const visit = await bookInSalon(ctx, salon, start);
  await bookInSalon(ctx, salon, at(day, 10, 45), { name: 'Next', phone: '+48600000003' });

  return { day, start, salon, branch, visit, other };
}
let fixture: Awaited<ReturnType<typeof prepare>>;
beforeAll(async () => {
  fixture = await prepare();
});
afterAll(async () => {
  vi.useRealTimers();
  await ctx.app.close();
});

it('I022: only extend a visit in progress, keeping its start, specialist and next slot protected', async () => {
  const { day, start, salon, branch, visit, other } = fixture;
  vi.setSystemTime(Date.parse(at(day, 10, 5)));
  const url = '/appointments/' + visit.id + '/reschedule';
  const data = { version: visit.version, start, durationMinutes: 45 };
  const change = (extra: object) =>
    ctx
      .http()
      .post(salon.base + url)
      .set(salon.kasia.auth)
      .send({ ...data, ...extra });
  await ctx
    .http()
    .post('/v1/organizations/' + branch.orgId + '/locations/' + branch.locationId + url)
    .set(other.auth)
    .send(data)
    .expect(404);
  for (const extra of [{ start: at(day, 9, 55) }, { durationMinutes: 20 }]) {
    expectError((await change(extra).expect(400)).body, 'IN_THE_PAST');
  }
  const reassigned = await ctx
    .http()
    .post(salon.base + url)
    .set(salon.owner.auth)
    .send({ ...data, staffId: salon.otherStaffId })
    .expect(400);
  expectError(reassigned.body, 'IN_THE_PAST');
  expectError((await change({ durationMinutes: 60 }).expect(409)).body, 'SLOT_TAKEN');
  const saved = await change({}).expect(200);
  expect(saved.body).toMatchObject({
    start,
    end: at(day, 10, 45),
    durationMinutes: 45,
    staff: { id: salon.staffId },
  });
  // At the exact end the visit is no longer in progress. Sign in again after the clock jump.
  vi.setSystemTime(Date.parse(at(day, 10, 45)));
  const login = await ctx
    .http()
    .post('/v1/auth/login')
    .send({ email: salon.kasia.email, password: PASSWORD })
    .expect(200);
  const ended = await ctx
    .http()
    .post(salon.base + url)
    .set('Authorization', 'Bearer ' + login.body.accessToken)
    .send({ start, version: saved.body.version, durationMinutes: 60 })
    .expect(400);
  expectError(ended.body, 'IN_THE_PAST');
});
