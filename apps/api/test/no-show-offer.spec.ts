/**
 * AU-C8 (owner 08.12.2026): after «Nie przyszedł» one tap sends the client «Umów nowy termin» with
 * the booking link — once per visit, only when the salon switched it on (off by default until
 * the owner approves the words).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, bookOnline, dayAhead, drainNow, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  LOCATION,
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
  hour = 8;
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

it('sends only once when two administrators use different casing for the same visit UUID', async () => {
  await switchOn();
  const id = await noShowVisit();
  const results = await Promise.all([
    ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth),
    ctx.http().post(offer(salon.manager, id.toUpperCase())).set(salon.manager.auth),
  ]);
  await drainNow(ctx);
  expect(ctx.mail.sent.filter((m) => m.to === CLIENT.email)).toHaveLength(1);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  for (const visitId of [id, id.toUpperCase()]) {
    const state = await ctx
      .http()
      .get(offer(salon.owner, visitId))
      .set(salon.owner.auth)
      .expect(200);
    expect(state.body.sentAt).toEqual(expect.any(String));
  }
});

async function rebookOnline() {
  return bookOnline(ctx, salon, at(dayAhead(3), 12), {
    ...CLIENT,
    locale: 'pl',
    acceptTerms: true,
  });
}

it('does not offer another time once the client has rebooked the missed service', async () => {
  await switchOn();
  const id = await noShowVisit();
  const { appointmentId } = await rebookOnline();
  const url = offer(salon.owner, id);
  const state = await ctx.http().get(url).set(salon.owner.auth).expect(200);
  expect(state.body.available).toBe(false);
  await ctx.http().post(url).set(salon.owner.auth).expect(409);
  await ctx.prisma.appointment.update({
    where: { id: appointmentId },
    data: { status: 'cancelled' },
  });
  await ctx.http().post(url).set(salon.owner.auth).expect(200);
});

it('drops a queued offer if the client books the same service before delivery', async () => {
  await switchOn();
  const id = await noShowVisit();
  await ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth).expect(200);
  await rebookOnline();
  await drainNow(ctx);
  expect(
    ctx.mail.sent.filter((m) => m.to === CLIENT.email && m.subject.startsWith('Umów nowy termin')),
  ).toHaveLength(0);
});

it('denies a manager assigned to another branch or another organization without queuing mail', async () => {
  await switchOn();
  const id = await noShowVisit();
  const branch = await ctx.prisma.location.create({
    data: { ...LOCATION, organizationId: salon.orgId, country: 'PL', slug: 'second-branch' },
  });
  const manager = await ctx.prisma.membership.findFirstOrThrow({
    where: { userId: salon.manager.userId },
  });
  await ctx.prisma.membershipLocation.updateMany({
    where: { membershipId: manager.id },
    data: { locationId: branch.id },
  });
  const other = await createOrgWithLocation(ctx, salon.kasia, 'Other');
  const url = offer(salon.manager, id);
  const foreign = url.replace(salon.orgId, other.orgId);
  for (const path of [url, foreign]) {
    await ctx.http().get(path).set(salon.manager.auth).expect(404);
    await ctx.http().post(path).set(salon.manager.auth).expect(404);
  }
  expect(
    await ctx.prisma.notificationOutbox.count({ where: { type: 'client_no_show_rebook' } }),
  ).toBe(0);
});

it('does not queue or deliver an offer without an email address', async () => {
  await switchOn();
  const id = await noShowVisit();
  const url = offer(salon.owner, id);
  await ctx.http().post(url).set(salon.owner.auth).expect(200);
  await ctx.prisma.customer.updateMany({ where: { email: CLIENT.email }, data: { email: null } });
  const state = await ctx.http().get(url).set(salon.owner.auth).expect(200);
  expect(state.body.available).toBe(false);
  await ctx.http().post(url).set(salon.owner.auth).expect(409);
  await drainNow(ctx);
  expect(ctx.mail.sent.filter((m) => m.to === CLIENT.email)).toEqual([]);
});

it('keeps transactional mail after marketing opt-out and uses Warsaw time on the DST change', async () => {
  await switchOn();
  const id = await noShowVisit();
  const startAt = new Date('2025-03-30T01:30:00Z');
  const endAt = new Date('2025-03-30T02:00:00Z');
  const visit = await ctx.prisma.appointment.update({
    where: { id },
    data: { startAt, endAt, blockedUntil: endAt },
  });
  await ctx.prisma.consentRecord.create({
    data: { customerId: visit.customerId!, type: 'marketing', version: '1', granted: false },
  });
  await ctx.http().post(offer(salon.owner, id)).set(salon.owner.auth).expect(200);
  await drainNow(ctx);
  expect(ctx.mail.lastTo(CLIENT.email)?.text).toContain('30.03.2025 o 03:30');
});
