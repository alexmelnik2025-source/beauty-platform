import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApp, resetState, type TestContext } from './helpers';
import { bookInSalon, outboxRows, setUpSalon, type Salon } from './audit-notif-helpers';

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

function series(start: string, end: string) {
  return ctx
    .http()
    .post(`${salon.base}/time-blocks/series`)
    .set(salon.owner.auth)
    .send({
      staffId: salon.staffId,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      weeks: 2,
    });
}

it.each([
  ['2027-03-20T23:00Z', '2027-03-21T23:00Z', '2027-03-27T23:00Z', '2027-03-28T22:00Z'],
  ['2027-10-23T22:00Z', '2027-10-24T22:00Z', '2027-10-30T22:00Z', '2027-10-31T23:00Z'],
  ['2027-03-27T23:00Z', '2027-03-28T22:00Z', '2027-04-03T22:00Z', '2027-04-04T22:00Z'],
  ['2027-10-30T22:00Z', '2027-10-31T23:00Z', '2027-11-06T23:00Z', '2027-11-07T23:00Z'],
])(
  'keeps both Warsaw midnights for weekly days off starting %s',
  async (start, end, nextStart, nextEnd) => {
    const { body } = await series(start, end).expect(201);
    expect(body.items).toMatchObject(
      [
        [start, end],
        [nextStart, nextEnd],
      ].map(([a, b]) => ({
        start: new Date(a!).toISOString(),
        end: new Date(b!).toISOString(),
      })),
    );
  },
);

it('rejects a 25-hour block outside the autumn switch', async () => {
  await series('2027-10-23T22:00Z', '2027-10-24T23:00Z').expect(400);
});

it.each([
  ['2027-03-14T08:30Z', '2027-03-11T09:30Z', '2027-03-14T05:30Z'],
  ['2027-11-07T09:30Z', '2027-11-04T08:30Z', '2027-11-07T06:30Z'],
])(
  'schedules reminders three local days and three elapsed hours before %s in New York',
  async (start, days, hours) => {
    await ctx.prisma.location.update({
      where: { id: salon.locationId },
      data: { timezone: 'America/New_York' },
    });
    const visit = await bookInSalon(ctx, salon, new Date(start).toISOString());
    const reminders = (await outboxRows(ctx, visit.id)).filter((row) =>
      row.type.startsWith('client_reminder'),
    );
    expect(reminders).toMatchObject([
      { type: 'client_reminder_days', status: 'pending', nextAttemptAt: new Date(days) },
      { type: 'client_reminder', status: 'pending', nextAttemptAt: new Date(hours) },
    ]);
  },
);

it.each([
  ['2027-03-28', '2027-03-27T23:00Z', '2027-03-28T22:00Z'],
  ['2027-10-31', '2027-10-30T22:00Z', '2027-10-31T23:00Z'],
])('reports only paid visits between Warsaw midnights on %s', async (date, start, end) => {
  const halfHour = 30 * 60_000;
  for (const time of [
    Date.parse(start) - halfHour,
    Date.parse(start),
    Date.parse(end) - halfHour,
    Date.parse(end),
  ]) {
    const visit = await bookInSalon(ctx, salon, new Date(time).toISOString());
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { status: 'completed', paidAt: new Date(time + halfHour), paymentMethod: 'cash' },
    });
  }
  const { body } = await ctx
    .http()
    .get(`${salon.base}/reports/day-report`)
    .set(salon.owner.auth)
    .query({ date })
    .expect(200);
  expect(body.staff).toMatchObject([
    {
      rows: [
        { time: '00:00', amountGrosze: 8000 },
        { time: '23:30', amountGrosze: 8000 },
      ],
    },
  ]);
});

it('skips the autumn day off if its last hour already has a visit', async () => {
  await bookInSalon(ctx, salon, '2027-10-31T22:30:00.000Z');
  const { body } = await series('2027-10-23T22:00Z', '2027-10-24T22:00Z').expect(201);
  expect(body.skippedDates).toEqual(['2027-10-31']);
  expect(body.items).toHaveLength(1);
});

it('leaves Monday available after the spring day off', async () => {
  await bookInSalon(ctx, salon, '2027-03-28T22:00:00.000Z');
  const { body } = await series('2027-03-20T23:00Z', '2027-03-21T23:00Z').expect(201);
  expect(body.skippedDates).toEqual([]);
  expect(body.items).toHaveLength(2);
});
