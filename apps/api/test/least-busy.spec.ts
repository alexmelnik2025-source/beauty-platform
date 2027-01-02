import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, bookInSalon, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, resetState, type TestContext } from './helpers';

/** "Any specialist" falls to the one with the smaller part of the working day taken. */

let ctx: TestContext;
let salon: Salon;
const day = dayAhead(3);

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  await hours(salon.staffId, 9 * 60, 17 * 60);
  await hours(salon.otherStaffId, 9 * 60, 17 * 60);
});

async function hours(staffId: string, startMinute: number, endMinute: number) {
  await ctx.prisma.workingHours.deleteMany({ where: { staffId } });
  await ctx.prisma.workingHours.createMany({
    data: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ staffId, weekday, startMinute, endMinute })),
  });
}

let booked = 0;
const visit = async (staffId: string, hour: number, minutes: number, date = day) => {
  // Booked on a free day first, then put where the test wants it.
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(6), 9 + (booked++ % 6)));
  const startAt = new Date(at(date, hour));
  const end = new Date(startAt.getTime() + minutes * 60_000);
  await ctx.prisma.appointment.update({
    where: { id },
    data: { staffId, startAt, endAt: end, blockedUntil: end, durationMinutes: minutes },
  });
  return id;
};

const chosen = async () =>
  (
    await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({ serviceId: salon.serviceId, start: at(day, 15) })
      .expect(201)
  ).body.staffId;

it('counts minutes, not visits', async () => {
  await visit(salon.staffId, 9, 240);
  await visit(salon.otherStaffId, 9, 20);
  await visit(salon.otherStaffId, 10, 20);
  expect(await chosen()).toBe(salon.otherStaffId);
});

it('counts them against the specialist’s own working time', async () => {
  await visit(salon.staffId, 15 - 1, 60);
  await visit(salon.otherStaffId, 9, 90);
  await hours(salon.staffId, 14 * 60, 17 * 60); // 60 of 180 minutes; the other 90 of 480.
  expect(await chosen()).toBe(salon.otherStaffId);
});

it('looks only at the salon’s day and keeps visits that took place', async () => {
  await visit(salon.otherStaffId, 9, 30);
  // The evening before is within 12 hours of a morning visit, but it is another day.
  await hours(salon.staffId, 9 * 60, 22 * 60);
  await visit(salon.staffId, 20, 120, dayAhead(2));
  expect(await chosen()).toBe(salon.staffId);
});
