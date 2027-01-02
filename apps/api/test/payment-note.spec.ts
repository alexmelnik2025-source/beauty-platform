import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { DaySettlement } from '../src/reports/settlement';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const tz = 'Europe/Warsaw';
const date = addDays(localToday(Date.now(), tz), -1);
const text = 'Paid 80, brings 20 tomorrow';

let ctx: TestContext, owner: SignedInUser, anna: SignedInUser, ola: SignedInUser;
let orgId: string, locationId: string, base: string, serviceId: string, customerId: string;
const staff: string[] = [];

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  staff.length = 0;
  owner = await signUp(ctx, 'owner@example.com');
  anna = await signUp(ctx, 'anna@example.com');
  ola = await signUp(ctx, 'ola@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { settlementMode: 'reminder' },
  });
  serviceId = (
    await ctx
      .http()
      .post(base + '/services')
      .set(owner.auth)
      .send({ name: 'Combo', durationMinutes: 30, priceGrosze: 10000 })
      .expect(201)
  ).body.id;
  for (const user of [anna, ola]) {
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        role: 'staff',
        userId: user.userId,
        permissionOverrides: { viewAllAppointments: true },
        locations: { create: { locationId } },
      },
    });
    const person = await ctx
      .http()
      .post(base + '/staff')
      .set(owner.auth)
      .send({ displayName: 'Person', serviceIds: [serviceId] })
      .expect(201);
    staff.push(person.body.id);
    await ctx.prisma.staffMember.update({
      where: { id: person.body.id },
      data: { userId: user.userId },
    });
  }
  customerId = (
    await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Jan', phone: '+48500000001', email: 'jan@example.com' },
    })
  ).id;
});

async function visit(staffId = staff[0]!, autoCompletedAt: Date | null = null) {
  const startAt = new Date(zonedToInstant(date, staffId === staff[0] ? 600 : 700, tz));
  const endAt = new Date(+startAt + 30 * 60_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId,
      customerId,
      status: 'completed',
      autoCompletedAt,
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 10000,
    },
  });
}
const pay = (id: string, paymentNote?: string | null, tipGrosze = 0, user = anna) =>
  ctx
    .http()
    .post(`${base}/appointments/${id}/payment`)
    .set(user.auth)
    .send({
      version: 1,
      paid: true,
      paymentNote,
      checkout: { method: 'cash', tipGrosze, totalGrosze: 10000 + tipGrosze },
    });
const edit = (id: string, paymentNote: string | null, user = anna) =>
  ctx.http().put(`${base}/appointments/${id}/payment-note`).set(user.auth).send({ paymentNote });
const day = async (user = anna) =>
  (
    await ctx
      .http()
      .get(base + '/reports/settlement')
      .query({ date })
      .set(user.auth)
      .expect(200)
  ).body as DaySettlement;

it('is saved with the payment and shown with the tip in the report of the day', async () => {
  const mine = await visit();
  const other = await visit(staff[1]);
  expect((await pay(mine.id, `  ${text} `, 1500).expect(200)).body).toMatchObject({
    paymentNote: text,
    tipGrosze: 1500,
    note: null,
  });
  await pay(other.id, 'Ola only', 500, ola).expect(200);
  const own = await day();
  expect(own.tipsGrosze).toBe(1500);
  expect(own.notes).toEqual([
    {
      visitId: mine.id,
      staffId: staff[0],
      time: '10:00',
      customer: 'Jan',
      amountGrosze: 10000,
      note: text,
    },
  ]);
  const all = await day(owner);
  expect(all.tipsGrosze).toBe(2000);
  expect(all.notes!.map((n) => n.note).sort()).toEqual(['Ola only', text].sort());
  // Without shifts to settle the owner still reads the notes.
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { settlementMode: 'managers' },
  });
  expect(await day(owner)).toMatchObject({ controlled: false, tipsGrosze: 2000 });
  expect((await day(owner)).notes).toHaveLength(2);
});

it('saves nothing when the payment is refused and keeps to 300 characters', async () => {
  const { id } = await visit();
  await ctx
    .http()
    .post(`${base}/appointments/${id}/payment`)
    .set(anna.auth)
    .send({
      version: 1,
      paid: true,
      paymentNote: text,
      checkout: { method: 'cash', tipGrosze: 0, totalGrosze: 1 },
    })
    .expect(409);
  expect(
    (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } })).paymentNote,
  ).toBeNull();
  await pay(id, 'x'.repeat(301)).expect(400);
  await pay(id, 'x'.repeat(300)).expect(200);
  await edit(id, 'x'.repeat(301)).expect(400);
});

it('an edit keeps the shift finished and leaves no text in the history', async () => {
  const { id } = await visit();
  await pay(id, text).expect(200);
  const before = (await day()).staff[0]!;
  await ctx
    .http()
    .put(base + '/reports/settlement')
    .set(anna.auth)
    .send({ date, staffId: before.id, snapshot: before.snapshot })
    .expect(200);
  const changed = (await edit(id, 'Paid in full').expect(200)).body;
  expect(changed).toMatchObject({ paymentNote: 'Paid in full', version: 2 });
  const after = (await day()).staff[0]!;
  expect(after).toMatchObject({ settled: true, snapshot: before.snapshot });
  await edit(id, ' ').expect(200);
  expect((await day()).notes).toEqual([]);
  const events = await ctx.prisma.appointmentEvent.findMany({ where: { appointmentId: id } });
  expect(events.filter((e) => e.type === 'payment_note')).toHaveLength(2);
  for (const words of [text, 'Paid in full']) expect(JSON.stringify(events)).not.toContain(words);
});

it('only those who may change the payment may change or read the note', async () => {
  const { id } = await visit();
  await edit(id, text, ola).expect(403);
  await pay(id, text).expect(200);
  await edit(id, 'x', ola).expect(403);
  const seen = await ctx.http().get(`${base}/appointments/${id}`).set(ola.auth).expect(200);
  expect(seen.body.paymentNote).toBeNull();
  await edit(id, 'By the owner', owner).expect(200);
  // A visit completed by itself: once paid, only management corrects it.
  const auto = await visit(staff[1], new Date());
  await pay(auto.id, 'first', 0, ola).expect(200);
  await edit(auto.id, 'second', ola).expect(403);
  expect((await day(ola)).staff[0]!.visits[0]!.noteLocked).toBe(true);
  expect((await day()).staff[0]!.visits[0]!.noteLocked).toBeUndefined();
  await edit(auto.id, 'second', owner).expect(200);
});

it('needs a visit that took place and a payment', async () => {
  const { id } = await visit();
  await ctx.prisma.appointment.update({ where: { id }, data: { status: 'confirmed' } });
  await edit(id, text, owner).expect(409);
  await ctx
    .http()
    .post(`${base}/appointments/${id}/payment`)
    .set(owner.auth)
    .send({ version: 1, paid: false, paymentNote: text })
    .expect(400);
});

it('stays out of both client exports and goes when the client is erased', async () => {
  const { id } = await visit();
  await pay(id, text).expect(200);
  const email = 'jan@example.com';
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const session = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  const jan = { Authorization: `Bearer ${session.body.token}` };
  for (const path of [
    '/v1/client/export',
    '/v1/client/appointments?scope=past',
    `/v1/client/appointments/${id}`,
  ]) {
    const res = await ctx.http().get(path).set(jan).expect(200);
    expect(res.text, path).toContain(id);
    expect(res.text, path).not.toContain(text);
    expect(res.text, path).not.toContain('paymentNote');
  }
  const card = `/v1/organizations/${orgId}/customers/${customerId}`;
  const file = await ctx.http().get(`${card}/export`).set(owner.auth).expect(200);
  expect(file.body.visits[0]).not.toHaveProperty('paymentNote');
  expect(file.text).not.toContain(text);
  await ctx.http().post(`${card}/anonymize`).set(owner.auth).send({ version: 1 }).expect(200);
  const erased = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
  expect(erased).toMatchObject({ paymentNote: null, priceGrosze: 10000 });
});
