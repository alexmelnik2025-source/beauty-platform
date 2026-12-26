/**
 * AU-C8 (owner 08.12.2026): after «Nie przyszedł» one tap sends the client «Umów nowy termin» with
 * the booking link — once per visit, only when the salon switched it on (off by default until
 * the owner approves the words).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, dayAhead, drainNow, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  type SignedInUser,
  type TestContext,
} from './helpers';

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

const CLIENT = { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' };

let hour = 8;
async function noShowVisit(staffId = salon.staffId): Promise<string> {
  const customer = await ctx.prisma.customer.findFirst({ where: { email: CLIENT.email } });
  hour += 1;
  const res = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(salon.owner.auth)
    .send({
      serviceId: salon.serviceId,
      staffId,
      start: at(dayAhead(2), hour),
      allowOutsideHours: true,
      ...(customer ? { customerId: customer.id } : { customer: CLIENT }),
    })
    .expect(201);
  // Two days ago at 10:00, not came.
  const start = new Date(at(dayAhead(-2), 10));
  await ctx.prisma.appointment.update({
    where: { id: res.body.id },
    data: {
      status: 'no_show',
      startAt: start,
      endAt: new Date(start.getTime() + 30 * 60_000),
      blockedUntil: new Date(start.getTime() + 30 * 60_000),
    },
  });
  return res.body.id as string;
}

const offer = (user: SignedInUser, id: string) => `${salon.base}/appointments/${id}/rebook-offer`;

async function switchOn() {
  await ctx
    .http()
    .put(`${salon.base}/staff-alert-settings`)
    .set(salon.owner.auth)
    .send({ version: 0, noShowRebookOffer: true })
    .expect(200);
}

describe('AU-C8 «Wyślij propozycję nowego terminu»', () => {
  it('is off until the salon switches it on', async () => {
    const id = await noShowVisit();
    const state = await ctx.http().get(offer(salon.owner, id)).set(salon.owner.auth).expect(200);
    expect(state.body).toEqual({ enabled: false, available: true, sentAt: null });
    const res = await ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth).expect(409);
    expect(res.body.error.code).toBe('FEATURE_OFF');
  });

  it('sends one transactional e-mail with the booking link, once per visit', async () => {
    await switchOn();
    const id = await noShowVisit();
    const sent = await ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth).expect(200);
    expect(sent.body).toMatchObject({ enabled: true, available: true });
    expect(sent.body.sentAt).toEqual(expect.any(String));
    const again = await ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth).expect(409);
    expect(again.body.error.code).toBe('ALREADY_SENT');
    await drainNow(ctx);
    const mails = ctx.mail.sent.filter((m) => m.to === CLIENT.email);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe('Umów nowy termin — Barber Centrum');
    expect(mails[0]!.text).toContain('Dzień dobry Jan Nowak,');
    expect(mails[0]!.text).toMatch(/byliśmy umówieni \d\d\.\d\d\.\d{4} o 10:00 \(Strzyżenie\)/);
    expect(mails[0]!.text).toContain(`/pl/b/${salon.slug}?service=${salon.serviceId}`);
  });

  it('only for a «Nie przyszedł» visit; a specialist only for their own', async () => {
    await switchOn();
    const id = await noShowVisit();
    await ctx.prisma.appointment.update({ where: { id }, data: { status: 'completed' } });
    const res = await ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth).expect(409);
    expect(res.body.error.code).toBe('NOT_A_NO_SHOW');

    const membership = await ctx.prisma.membership.findFirstOrThrow({
      where: { userId: salon.kasia.userId },
    });
    await ctx.prisma.membershipLocation.create({
      data: { membershipId: membership.id, locationId: salon.locationId },
    });
    const others = await noShowVisit(salon.otherStaffId);
    await ctx.http().post(offer(salon.kasia, others)).set(salon.kasia.auth).expect(403);
    const own = await noShowVisit();
    await ctx.http().post(offer(salon.kasia, own)).set(salon.kasia.auth).expect(200);
  });

  it('nothing goes when the visit was corrected before the e-mail left', async () => {
    await switchOn();
    const id = await noShowVisit();
    await ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth).expect(200);
    await ctx.prisma.appointment.update({ where: { id }, data: { status: 'completed' } });
    await drainNow(ctx);
    expect(ctx.mail.sent.filter((m) => m.to === CLIENT.email)).toEqual([]);
  });
});

it('rejects a visit from another salon without queuing an offer', async () => {
  await switchOn();
  const id = await noShowVisit();
  const other = await createOrgWithLocation(ctx, salon.manager, 'Other');
  const url = `/v1/organizations/${other.orgId}/locations/${other.locationId}/appointments/${id}/rebook-offer`;
  await ctx.http().post(url).set(salon.manager.auth).expect(404);
  const state = await ctx.http().get(offer(salon.owner, id)).set(salon.owner.auth).expect(200);
  expect(state.body.sentAt).toBeNull();
});

it('queues one transactional offer in the client language for two concurrent senders', async () => {
  await switchOn();
  const id = await noShowVisit();
  await ctx.prisma.customer.updateMany({ where: { email: CLIENT.email }, data: { locale: 'en' } });
  const results = await Promise.all(
    [salon.owner, salon.manager].map((user) => ctx.http().post(offer(user, id)).set(user.auth)),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  await drainNow(ctx);
  expect(ctx.mail.sent.filter((m) => m.to === CLIENT.email)).toMatchObject([
    { subject: 'Book a new time — Barber Centrum', lang: 'en' },
  ]);
});

it('drops queued offers after erasure', async () => {
  await switchOn();
  const id = await noShowVisit();
  await ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth).expect(200);
  await ctx.prisma.customer.updateMany({
    where: { email: CLIENT.email },
    data: { anonymizedAt: new Date() },
  });
  await drainNow(ctx);
  expect(ctx.mail.sent.filter((m) => m.to === CLIENT.email)).toEqual([]);
});
