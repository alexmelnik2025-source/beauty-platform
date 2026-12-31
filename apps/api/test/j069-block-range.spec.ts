import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, resetState, type TestContext } from './helpers';

/** J069: a block of a whole month, also when the clocks change in it. */

let ctx: TestContext;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});

const block = (start: string, end: string) =>
  ctx
    .http()
    .post(`${salon.base}/time-blocks`)
    .set(salon.owner.auth)
    .send({ staffId: salon.staffId, start, end });

it('blocks the whole of October, one hour longer than 31 days, and March', async () => {
  const october = await block(at('2027-10-01', 0), at('2027-11-01', 0)).expect(201);
  expect(october.body).toMatchObject({ start: at('2027-10-01', 0), end: at('2027-11-01', 0) });
  await block(at('2027-03-01', 0), at('2027-04-01', 0)).expect(201);
  // The same by stretching a shorter block.
  const short = await block(at('2028-10-01', 0), at('2028-10-05', 0)).expect(201);
  await ctx
    .http()
    .patch(`${salon.base}/time-blocks/${short.body.id}`)
    .set(salon.owner.auth)
    .send({ version: short.body.version, end: at('2028-11-01', 0) })
    .expect(200);
  // The day of the change stays closed to its last hour.
  const late = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(salon.owner.auth)
    .send({
      serviceId: salon.serviceId,
      staffId: salon.staffId,
      start: at('2027-10-31', 23),
      allowOutsideHours: true,
      customer: { name: 'Ewa', phone: '+48600000009' },
    });
  expect(late.status).toBe(409);
});

it('still refuses 32 days', async () => {
  await block(at('2027-10-01', 0), at('2027-11-02', 0)).expect(400);
  await block(at('2027-06-01', 0), at('2027-07-03', 0)).expect(400);
});
