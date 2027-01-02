import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { addDays, localToday } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** N35, "Najpierw wygodne": the salon's choice and the mark on free times. */
let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
});

const url = (location = locationId) => `/v1/organizations/${orgId}/locations/${location}`;
const patch = (user: SignedInUser, body: object) =>
  ctx.http().patch(url()).set(user.auth).send(body);
const post = async (path: string, body: object) =>
  (await ctx.http().post(`${url()}${path}`).set(owner.auth).send(body).expect(201)).body
    .id as string;

it('is off until the salon chooses it; then the times carry the mark, and none goes missing', async () => {
  const slug = (await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } })).slug;
  const cut = await post('/services', { name: 'Cut', durationMinutes: 60, priceGrosze: 5000 });
  const beard = await post('/services', {
    name: 'Beard',
    durationMinutes: 20,
    bufferMinutes: 10,
    priceGrosze: 3000,
  });
  const staffId = await post('/staff', { displayName: 'Anna', serviceIds: [cut, beard] });
  await ctx
    .http()
    .put(`${url()}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '11:00' }],
      })),
    })
    .expect(200);
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { onlineBookingEnabled: true, ...LEGAL_TEXTS },
  });
  const day = addDays(localToday(Date.now(), 'Europe/Warsaw'), 5);
  const query = `serviceId=${cut}&from=${day}&to=${day}`;
  const online = () =>
    ctx.http().get(`/v1/public/locations/${slug}/availability?${query}`).expect(200);
  const inSalon = () =>
    ctx.http().get(`${url()}/availability?${query}`).set(owner.auth).expect(200);

  const before = (await online()).body;
  expect(before.slots.map((slot: { time: string }) => slot.time)).toEqual([
    ...['09:00', '09:15', '09:30', '09:45', '10:00'],
  ]);
  expect(JSON.stringify(before)).not.toContain('handy');
  expect((await ctx.http().get(url()).set(owner.auth).expect(200)).body.handyTimesFirst).toBe(
    false,
  );

  const { version } = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  const saved = await patch(owner, { version, handyTimesFirst: true }).expect(200);
  expect(saved.body.handyTimesFirst).toBe(true);
  for (const read of [online, inSalon]) {
    const { slots } = (await read()).body as { slots: { time: string; handy?: boolean }[] };
    expect(slots.filter((slot) => slot.handy).map((slot) => slot.time)).toEqual([
      ...['09:00', '09:30', '10:00'],
    ]);
    expect(slots.map(({ handy: _, ...slot }) => slot)).toEqual(before.slots);
  }
  await patch(owner, { version: version + 1, handyTimesFirst: false }).expect(200);
  expect((await online()).body).toEqual(before);
});

it.each(['yes', 1, null])('refuses %j', async (handyTimesFirst) => {
  const res = await patch(owner, { version: 1, handyTimesFirst }).expect(400);
  expectError(res.body, 'VALIDATION_ERROR');
});

it('follows the right to the settings: this branch, this organisation, still in the team', async () => {
  const other = (
    await ctx.prisma.location.create({
      data: {
        organizationId: orgId,
        name: 'Second',
        slug: 'second-branch',
        addressLine: 'Długa 1',
        city: 'Warszawa',
        postalCode: '00-001',
        country: 'PL',
      },
    })
  ).id;
  const member = async (
    name: string,
    role: 'reception' | 'manager' | 'staff',
    right: boolean | undefined,
    branch = locationId,
  ) => {
    const user = await signUp(ctx, `${name}@example.com`);
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role: role === 'manager' ? 'manager' : 'staff',
        ...(role === 'reception' ? { staffAccess: 'reception' as const } : {}),
        ...(right === undefined
          ? {}
          : {
              staffAccess: 'specialist_pro' as const,
              permissionOverrides: { manageSettings: right },
            }),
        locations: { create: [{ locationId: branch }] },
      },
    });
    return user;
  };
  let version = 1;
  const allowed = [
    await member('manager', 'manager', undefined),
    await member('with-right', 'staff', true),
  ];
  const refused = [
    await member('reception', 'reception', undefined),
    await member('without-right', 'staff', undefined),
    await member('other-branch', 'manager', undefined, other),
  ];
  const stranger = await signUp(ctx, 'stranger@example.com');
  await createOrgWithLocation(ctx, stranger, 'Other');
  for (const user of [...refused, stranger]) {
    const { status } = await patch(user, { version, handyTimesFirst: true });
    expect([403, 404]).toContain(status);
  }
  const row = () => ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  expect(await row()).toMatchObject({ handyTimesFirst: false, version: 1 });
  for (const user of [owner, ...allowed])
    await patch(user, { version: version++, handyTimesFirst: version % 2 === 0 }).expect(200);
  // Out of the team: the right goes with it.
  const gone = allowed[1]!;
  await ctx.prisma.membership.deleteMany({ where: { userId: gone.userId } });
  const { status } = await patch(gone, { version, handyTimesFirst: false });
  expect([401, 403, 404]).toContain(status);
  expect(await row()).toMatchObject({ handyTimesFirst: true, version });
});
