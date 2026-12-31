import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppointmentsService } from '../src/booking/appointments.service';
import { settlementSchema } from '../src/reports/settlement';
import { localToday } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const tz = 'Europe/Warsaw';
let ctx: TestContext, owner: SignedInUser, base: string, visit: object;

beforeEach(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
  owner = await signUp(ctx, 'j092-owner@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'J092');
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = await post('/services', {
    name: 'Cut',
    durationMinutes: 5,
    priceGrosze: 9000,
  }).expect(201);
  const staff = await post('/staff', { displayName: 'Ola', serviceIds: [service.body.id] });
  visit = {
    serviceId: service.body.id,
    staffId: staff.body.id,
    start: new Date(Math.floor(Date.now() / 300_000) * 300_000).toISOString(),
    alreadyHappened: true,
    customer: { name: 'Jan', phone: '+48600100200' },
  };
});
afterEach(async () => {
  vi.restoreAllMocks();
  await ctx.app.close();
});

function post(path: string, body: object, key?: string) {
  const request = ctx
    .http()
    .post(base + path)
    .set(owner.auth);
  if (key) void request.set('Idempotency-Key', key);
  return request.send(body);
}

const day = () => localToday(Date.now(), tz);
const settlement = async () =>
  settlementSchema.parse(
    (
      await ctx
        .http()
        .get(base + '/reports/settlement')
        .query({ date: day() })
        .set(owner.auth)
        .expect(200)
    ).body,
  );

/** The server died after saving the action and before saving its answer. */
const lostAnswer = (expired: boolean) =>
  ctx.prisma.idempotencyKey.updateMany({
    data: { completed: false, ...(expired && { expiresAt: new Date(0) }) },
  });

it('finishes the booking it was working on before closing the database', async () => {
  const appointments = ctx.app.get(AppointmentsService);
  const create = appointments.create.bind(appointments);
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const working = vi.spyOn(appointments, 'create').mockImplementation(async (...args) => {
    await gate;
    return create(...args);
  });
  const disconnect = vi.spyOn(ctx.prisma, '$disconnect');
  await ctx.app.listen(0, '127.0.0.1');
  const sent = fetch(`${await ctx.app.getUrl()}${base}/appointments`, {
    method: 'POST',
    headers: {
      ...owner.auth,
      'content-type': 'application/json',
      'idempotency-key': 'j092-booking',
      connection: 'close',
    },
    body: JSON.stringify(visit),
  });
  await vi.waitFor(() => expect(working).toHaveBeenCalled());
  const stopping = vi.spyOn(ctx.app.getHttpServer(), 'close');
  const closed = ctx.app.close();
  await vi.waitFor(() => expect(stopping).toHaveBeenCalled());
  const early = disconnect.mock.calls.length;
  release();
  expect((await sent).status).toBe(201);
  await closed;
  expect(early).toBe(0);
  expect(disconnect).toHaveBeenCalled();
});

it('neither loses nor doubles a visit, a payment and a day whose answers were lost', async () => {
  const book = () => post('/appointments', visit, 'j092-booking');
  const booked = await book().expect(201);
  await lostAnswer(false);
  expectError((await book().expect(409)).body, 'REQUEST_IN_PROGRESS');
  await lostAnswer(true);
  await book().expect(409);
  const { id, version } = booked.body as { id: string; version: number };
  expect(await ctx.prisma.appointment.findMany({ select: { id: true } })).toEqual([{ id }]);

  const pay = () =>
    post(
      `/appointments/${id}/payment`,
      {
        version,
        paid: true,
        checkout: { method: 'card', tipGrosze: 500, totalGrosze: 9500, payTipNow: true },
      },
      `checkout-${id}-${version}`,
    );
  const paid = await pay().expect(200);
  expect(paid.body).toMatchObject({ paymentMethod: 'card', tipGrosze: 500 });
  await lostAnswer(true);
  await pay().expect(409);
  const after = await ctx.http().get(`${base}/appointments/${id}`).set(owner.auth).expect(200);
  expect(after.body).toEqual(paid.body);

  const location = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: location.body.version, controlledAccounting: true })
    .expect(200);
  const { staff } = await settlement();
  expect(staff[0]).toMatchObject({ missing: 0, tipsOutGrosze: 500, cardGrosze: 9000 });
  const finish = () =>
    ctx
      .http()
      .put(base + '/reports/settlement')
      .set(owner.auth)
      .send({ staffId: staff[0]!.id, date: day(), snapshot: staff[0]!.snapshot });
  await finish().expect(200);
  const settled = await settlement();
  await finish();
  expect(await settlement()).toEqual(settled);
  expect(settled.staff[0]).toMatchObject({ settled: true, tipsOutGrosze: 500, cardGrosze: 9000 });

  const close = () =>
    ctx
      .http()
      .put(base + '/reports/till-close')
      .set(owner.auth)
      .send({ date: day(), countedCashGrosze: 0, fiscal: { totalGrosze: 9000 } });
  const first = await close().expect(200);
  const second = await close().expect(200);
  expect(second.body.expectedCashGrosze).toBe(first.body.expectedCashGrosze);
  expect(await ctx.prisma.tillClose.count()).toBe(1);
});
