/**
 * AU-C4 and AU-C10 (owner 08.12.2026): on the 1st at 09:00 of the salon clock the owners get
 * «Podsumowanie miesiąca» and each specialist with an account gets «Twoje rozliczenie» — feed
 * row, push and e-mail, once. A specialist sees only their own numbers, never anyone else's.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pushMessage } from '../src/push/push-texts';
import { addDays } from '../src/scheduling/time';
import { dueMonth, monthRange } from '../src/staff-alerts/monthly';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import { at, dayAhead, deliverPush, drainNow, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createTestApp,
  createOrgWithLocation,
  LOCATION,
  resetState,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;
/** A day of the month the reports are about, and the 1st of the month after it. */
let day: string;
let month: string;
let first: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  day = dayAhead(0);
  month = day.slice(0, 7);
  first = addDays(monthRange(month).to, 1);
  await ctx.prisma.staffMember.update({
    where: { id: salon.staffId },
    data: { commissionPermille: 400 },
  });
  await ctx.prisma.staffMember.update({
    where: { id: salon.otherStaffId },
    data: { commissionPermille: 500 },
  });
});

const jobs = () => ctx.app.get(StaffAlertsJobs);

/** The monthly e-mails sent to `to` (not the sign-up ones). */
const monthlyMails = (to: string) =>
  ctx.mail.sent.filter((m) => m.to === to && /Podsumowanie|rozliczenie/.test(m.subject));

const feed = async (user: SignedInUser, type: string) =>
  (
    (await ctx.http().get('/v1/me/notifications').set(user.auth).expect(200)).body as {
      type: string;
      data: Record<string, unknown>;
    }[]
  ).filter((n) => n.type === type);

let hour = 9;
/** A paid visit of 80 zł with `staffId` on `day`; its id. */
async function paidVisit(staffId: string): Promise<string> {
  hour += 1;
  const res = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(salon.owner.auth)
    .send({
      serviceId: salon.serviceId,
      staffId,
      start: at(dayAhead(3), hour),
      allowOutsideHours: true,
      customer: { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' },
    })
    .expect(201);
  await ctx.prisma.appointment.update({
    where: { id: res.body.id },
    // Book a future slot, then put the completed visit in the statement month.
    data: {
      startAt: new Date(at(day, hour)),
      endAt: new Date(at(day, hour, 30)),
      status: 'completed',
      paidAt: new Date(at(day, hour)),
      paymentMethod: 'cash',
    },
  });
  return res.body.id as string;
}

async function settings(body: Record<string, unknown>) {
  const current = await ctx
    .http()
    .get(`${salon.base}/staff-alert-settings`)
    .set(salon.owner.auth)
    .expect(200);
  await ctx
    .http()
    .put(`${salon.base}/staff-alert-settings`)
    .set(salon.owner.auth)
    .send({ version: current.body.version, ...body })
    .expect(200);
}

/** Kasia works in this location (a specialist's access to it). */
async function kasiaInLocation(viewOwnEarnings = true) {
  const membership = await ctx.prisma.membership.findFirstOrThrow({
    where: { userId: salon.kasia.userId },
  });
  await ctx.prisma.membership.update({
    where: { id: membership.id },
    data: { permissionOverrides: { viewOwnEarnings } },
  });
  await ctx.prisma.membershipLocation.create({
    data: { membershipId: membership.id, locationId: salon.locationId },
  });
}

describe('AU-C4 «Podsumowanie miesiąca» and AU-C10 «Twoje rozliczenie»', () => {
  it('on the 1st at 09:00 of the salon clock, once; owners the salon, Kasia only her own', async () => {
    await kasiaInLocation();
    hour = 9;
    await paidVisit(salon.staffId);
    await paidVisit(salon.otherStaffId);
    await paidVisit(salon.otherStaffId);

    expect(await jobs().run(new Date(at(first, 8, 59)))).toBe(0);
    expect(await jobs().run(new Date(addDays(first, -1) + 'T12:00:00Z'))).toBe(0);
    expect(await jobs().run(new Date(at(first, 9, 0)))).toBe(2);
    expect(await jobs().run(new Date(at(first, 10, 0)))).toBe(0);

    const [summary] = await feed(salon.owner, 'summary.monthly');
    expect(summary!.data.monthly).toMatchObject({
      month,
      revenueGrosze: 24000,
      visits: 3,
      noShows: 0,
      payouts: expect.arrayContaining([
        { staffName: 'Kasia', payoutGrosze: 3200 },
        { staffName: 'Ola', payoutGrosze: 8000 },
      ]),
    });
    // Managers get neither; the owner has no statement (no specialist of their own).
    expect(await feed(salon.manager, 'summary.monthly')).toEqual([]);
    expect(await feed(salon.owner, 'statement.monthly')).toEqual([]);

    const kasia = await feed(salon.kasia, 'statement.monthly');
    expect(kasia).toHaveLength(1);
    expect(kasia[0]!.data.statement).toMatchObject({
      month,
      staffName: 'Kasia',
      visits: 1,
      revenueGrosze: 8000,
      commissionPercent: 40,
      commissionGrosze: 3200,
      payoutGrosze: 3200,
    });
    // Nothing of Ola, nor the salon's totals, anywhere in Kasia's feed.
    const kasiaFeed = JSON.stringify(
      (await ctx.http().get('/v1/me/notifications').set(salon.kasia.auth).expect(200)).body,
    );
    expect(kasiaFeed).not.toContain('Ola');
    expect(kasiaFeed).not.toMatch(/(?<![\w-])24000(?![\w-])/);
    expect(kasia[0]!.data.monthly).toBeUndefined();

    await drainNow(ctx);
    const ownerMail = monthlyMails('owner@example.com');
    expect(ownerMail).toHaveLength(1);
    const label = `${month.slice(5, 7)}.${month.slice(0, 4)}`;
    expect(ownerMail[0]!.subject).toBe(`Podsumowanie miesiąca ${label} — Barber Centrum`);
    expect(ownerMail[0]!.text).toContain(
      `/pl/app/reports?from=${month}-01&to=${monthRange(month).to}`,
    );
    const kasiaMail = monthlyMails('kasia@example.com');
    expect(kasiaMail).toHaveLength(1);
    expect(kasiaMail[0]!.subject).toBe(`Twoje rozliczenie za ${label} — Barber Centrum`);
    expect(kasiaMail[0]!.text).not.toContain('Ola');

    for (const [user, name] of [
      [salon.owner, 'owner'],
      [salon.kasia, 'kasia'],
    ] as const) {
      await ctx
        .http()
        .post('/v1/me/push-subscriptions')
        .set(user.auth)
        .send({
          endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
          keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' },
        })
        .expect(204);
    }
    await deliverPush(ctx);
    expect(
      ctx.push.sent
        .map((p) => p.title)
        .filter((t) => /Podsumowanie|rozliczenie/.test(t))
        .sort(),
    ).toEqual([`Podsumowanie miesiąca ${label}`, `Twoje rozliczenie za ${label}`]);
  });

  it('the statement and the summary count the commission on products like «Wypłaty»', async () => {
    await kasiaInLocation();
    hour = 9;
    // Owner 08.12.2026: Kasia also gets 10% of the products sold at her visits.
    const visit = await paidVisit(salon.staffId);
    await paidVisit(salon.otherStaffId);
    await ctx.prisma.productSale.create({
      data: {
        locationId: salon.locationId,
        appointmentId: visit,
        name: 'Pomada',
        quantity: 1,
        unitPriceGrosze: 4500,
      },
    });
    await ctx.prisma.staffMember.update({
      where: { id: salon.staffId },
      data: { productCommissionPermille: 100 },
    });

    // The numbers of «Raporty» → «Wypłaty dla zespołu» for the month.
    const report = await ctx
      .http()
      .get(`${salon.base}/reports?from=${month}-01&to=${monthRange(month).to}`)
      .set(salon.owner.auth)
      .expect(200);
    const row = (report.body.payouts as { staffId: string }[]).find(
      (p) => p.staffId === salon.staffId,
    );
    expect(row).toMatchObject({
      productsGrosze: 4500,
      productCommissionPercent: 10,
      productCommissionGrosze: 450,
      payoutGrosze: 3650,
    });

    expect(await jobs().run(new Date(at(first, 9, 0)))).toBe(2);
    const [summary] = await feed(salon.owner, 'summary.monthly');
    expect(summary!.data.monthly).toMatchObject({
      payouts: expect.arrayContaining([
        { staffName: 'Kasia', payoutGrosze: 3650 },
        { staffName: 'Ola', payoutGrosze: 4000 },
      ]),
    });
    const statement = {
      staffName: 'Kasia',
      revenueGrosze: 8000,
      commissionGrosze: 3200,
      productsGrosze: 4500,
      productCommissionPercent: 10,
      productCommissionGrosze: 450,
      tipsGrosze: 0,
      payoutGrosze: 3650,
    };
    const [kasia] = await feed(salon.kasia, 'statement.monthly');
    expect(kasia!.data.statement).toMatchObject(statement);

    const page = await ctx
      .http()
      .get(`${salon.base}/my-statement?month=${month}`)
      .set(salon.kasia.auth)
      .expect(200);
    expect(page.body).toMatchObject(statement);

    await drainNow(ctx);
    const [mail] = monthlyMails('kasia@example.com');
    expect(mail!.text).toMatch(/Produkty: 4,50\szł \(10%\)/);
    expect(mail!.text).toMatch(/Do wypłaty: 36,50\szł/);
  });

  it('each can be switched off; nothing for a month without visits', async () => {
    expect(await jobs().run(new Date(at(first, 9, 0)))).toBe(0);

    await kasiaInLocation();
    hour = 9;
    await paidVisit(salon.staffId);
    await settings({ monthlySummary: false });
    expect(await jobs().run(new Date(at(first, 9, 5)))).toBe(1);
    expect(await feed(salon.owner, 'summary.monthly')).toEqual([]);
    expect(await feed(salon.kasia, 'statement.monthly')).toHaveLength(1);

    await ctx.prisma.notification.deleteMany({});
    await ctx.prisma.notificationOutbox.deleteMany({});
    await settings({ monthlySummary: true, masterStatement: false });
    expect(await jobs().run(new Date(at(first, 9, 10)))).toBe(1);
    expect(await feed(salon.kasia, 'statement.monthly')).toEqual([]);
    expect(await feed(salon.owner, 'summary.monthly')).toHaveLength(1);
    await drainNow(ctx);
    expect(monthlyMails('kasia@example.com')).toEqual([]);
  });

  it('a specialist without visits that month gets no statement', async () => {
    await kasiaInLocation();
    hour = 9;
    await paidVisit(salon.otherStaffId);
    expect(await jobs().run(new Date(at(first, 9, 0)))).toBe(1);
    expect(await feed(salon.kasia, 'statement.monthly')).toEqual([]);
  });
});

describe('AU-C10 «Moje rozliczenie» page', () => {
  const url = (query: string) => `${salon.base}/my-statement?${query}`;

  it('a specialist sees only her own statement; owners may pick anyone', async () => {
    hour = 9;
    await paidVisit(salon.staffId);
    await paidVisit(salon.otherStaffId);
    await kasiaInLocation();

    const own = await ctx
      .http()
      .get(url(`month=${month}`))
      .set(salon.kasia.auth)
      .expect(200);
    expect(own.body).toMatchObject({ staffName: 'Kasia', revenueGrosze: 8000, payoutGrosze: 3200 });
    expect(JSON.stringify(own.body)).not.toContain('Ola');

    await ctx
      .http()
      .get(url(`month=${month}&staffId=${salon.otherStaffId}`))
      .set(salon.kasia.auth)
      .expect(403);
    const mine = await ctx
      .http()
      .get(url(`month=${month}&staffId=${salon.staffId}`))
      .set(salon.kasia.auth)
      .expect(200);
    expect(mine.body.staffName).toBe('Kasia');

    const ola = await ctx
      .http()
      .get(url(`month=${month}&staffId=${salon.otherStaffId}`))
      .set(salon.owner.auth)
      .expect(200);
    expect(ola.body).toMatchObject({ staffName: 'Ola', payoutGrosze: 4000 });

    await ctx.http().get(url('month=2026-13')).set(salon.kasia.auth).expect(400);
    // The owner is no specialist: without staffId there is no statement of their own.
    await ctx
      .http()
      .get(url(`month=${month}`))
      .set(salon.owner.auth)
      .expect(404);
  });

  it('rejects next month instead of returning a zero statement', async () => {
    await kasiaInLocation();
    const next = first.slice(0, 7);
    const res = await ctx
      .http()
      .get(url(`month=${next}`))
      .set(salon.kasia.auth)
      .expect(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('future'),
    });
  });

  it('opens the new month at midnight in the salon time zone', async () => {
    await kasiaInLocation();
    await ctx.prisma.location.update({
      where: { id: salon.locationId },
      data: { timezone: 'America/New_York' },
    });
    const clock = vi.spyOn(Date, 'now');
    try {
      clock.mockReturnValue(Date.parse('2026-01-01T04:59:59Z'));
      await ctx.http().get(url('month=2026-01')).set(salon.kasia.auth).expect(400);
      clock.mockReturnValue(Date.parse('2026-01-01T05:00:00Z'));
      await ctx.http().get(url('month=2026-01')).set(salon.kasia.auth).expect(200);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps past earnings for the owner when the specialist leaves and scopes managers to their branch', async () => {
    await kasiaInLocation();
    day = addDays(monthRange(month).from, -1);
    hour = 9;
    await paidVisit(salon.staffId);
    const query = `month=${day.slice(0, 7)}&staffId=${salon.staffId}`;
    const branch = await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/locations`)
      .set(salon.owner.auth)
      .send(LOCATION)
      .expect(201);
    await ctx
      .http()
      .get(`/v1/organizations/${salon.orgId}/locations/${branch.body.id}/my-statement?${query}`)
      .set(salon.manager.auth)
      .expect(404);
    for (const user of [salon.manager, salon.kasia]) {
      const res = await ctx.http().get(url(query)).set(user.auth).expect(200);
      expect(res.body.payoutGrosze).toBe(3200);
    }
    const member = await ctx.prisma.membership.findFirstOrThrow({
      where: { userId: salon.kasia.userId },
    });
    await ctx
      .http()
      .delete(`/v1/organizations/${salon.orgId}/members/${member.id}`)
      .set(salon.owner.auth)
      .expect(204);
    await ctx.http().get(url(query)).set(salon.kasia.auth).expect(404);
    const retained = await ctx.http().get(url(query)).set(salon.owner.auth).expect(200);
    expect(retained.body.payoutGrosze).toBe(3200);
  });

  it('a stranger to the location gets nothing', async () => {
    // Kasia without access to the location.
    await ctx
      .http()
      .get(url(`month=${month}`))
      .set(salon.kasia.auth)
      .expect(404);
  });
});

describe('monthly push texts', () => {
  it('have words in every language and open the right page', () => {
    const data = {
      locationId: 'l',
      date: '2026-12-01',
      time: '09:00',
      monthly: {
        month: '2026-11',
        currency: 'PLN',
        revenueGrosze: 100,
        ownerEarningsGrosze: 50,
        visits: 1,
        noShows: 0,
        payouts: [],
        topServices: [],
      },
      statement: {
        month: '2026-11',
        currency: 'PLN',
        staffName: 'Kasia',
        visits: 1,
        revenueGrosze: 100,
        commissionPercent: 40,
        commissionGrosze: 40,
        productsGrosze: 0,
        productCommissionPercent: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 0,
        payoutGrosze: 40,
      },
    };
    for (const locale of [
      'pl',
      'en',
      'uk',
      'ru',
      'tr',
      'sq',
      'lt',
      'de',
      'fr',
      'es',
      'it',
      'pt',
    ] as const) {
      for (const type of ['summary.monthly', 'statement.monthly']) {
        const message = pushMessage(locale, { type, appointmentId: null, data });
        expect(message.title).not.toMatch(/\{|undefined/);
        expect(message.url.startsWith(`/${locale}/app/`)).toBe(true);
      }
    }
    expect(pushMessage('pl', { type: 'summary.monthly', appointmentId: null, data }).url).toBe(
      '/pl/app/reports?from=2026-11-01&to=2026-11-30',
    );
    expect(pushMessage('pl', { type: 'statement.monthly', appointmentId: null, data }).url).toBe(
      '/pl/app/statement?month=2026-11',
    );
  });
});

it('uses local month boundaries, including the New York clock change', () => {
  expect(dueMonth('America/New_York', new Date('2026-11-01T13:59Z'))).toBeNull();
  expect(dueMonth('America/New_York', new Date('2026-11-01T14:00Z'))).toBe('2026-10');
  expect(dueMonth('Pacific/Kiritimati', new Date('2026-12-31T19:00Z'))).toBe('2026-12');
});

it('does not publish a statement without access to this location', async () => {
  await ctx.prisma.membership.updateMany({
    where: { userId: salon.kasia.userId },
    data: { permissionOverrides: { viewOwnEarnings: true } },
  });
  hour = 9;
  await paidVisit(salon.staffId);
  await jobs().run(new Date(at(first, 9)));
  expect(await feed(salon.kasia, 'statement.monthly')).toEqual([]);
});

it('checks location access again before mailing a queued statement', async () => {
  hour = 9;
  await kasiaInLocation();
  await paidVisit(salon.staffId);
  const now = new Date(at(first, 9));
  const counts = await Promise.all([jobs().run(now), jobs().run(now)]);
  expect(counts[0]! + counts[1]!).toBe(2);
  await ctx.prisma.membershipLocation.deleteMany({
    where: { locationId: salon.locationId, membership: { userId: salon.kasia.userId } },
  });
  await drainNow(ctx);
  expect(monthlyMails('owner@example.com')).toHaveLength(1);
  expect(monthlyMails('kasia@example.com')).toEqual([]);
});

it.each([0, 123456789])(
  'keeps %i grosze after a timezone change and three simultaneous runs',
  async (priceGrosze) => {
    hour = 9;
    const id = await paidVisit(salon.staffId);
    await ctx.prisma.appointment.update({ where: { id }, data: { priceGrosze } });
    await ctx.prisma.location.update({
      where: { id: salon.locationId },
      data: { timezone: 'Asia/Tokyo' },
    });
    const now = new Date(first + 'T00:00:00Z');
    expect(await jobs().run(new Date(+now - 60_000))).toBe(0);
    await Promise.all([jobs().run(now), jobs().run(now), jobs().run(now)]);
    expect(await feed(salon.owner, 'summary.monthly')).toMatchObject([
      { data: { time: '09:00', monthly: { month, visits: 1, revenueGrosze: priceGrosze } } },
    ]);
    await drainNow(ctx);
    expect(monthlyMails('owner@example.com')).toHaveLength(1);
  },
);

it('N42: a 3200 payout requires earnings access, including for reception, feed and queued mail', async () => {
  await kasiaInLocation(false);
  hour = 9;
  await paidVisit(salon.staffId);
  const url = salon.base + '/my-statement?month=' + month;
  const read = (suffix = '') =>
    ctx
      .http()
      .get(url + suffix)
      .set(salon.kasia.auth);
  const change = (
    staffAccess: 'specialist' | 'reception' | 'specialist_pro',
    permissionOverrides: Record<string, boolean>,
  ) =>
    ctx.prisma.membership.updateMany({
      where: { userId: salon.kasia.userId },
      data: { staffAccess, permissionOverrides },
    });
  await read().expect(403);
  await read('&staffId=' + salon.staffId).expect(403);
  await change('reception', { viewOwnEarnings: true });
  await read().expect(403);
  expect(await jobs().run(new Date(at(first, 9)))).toBe(1);
  expect(await feed(salon.kasia, 'statement.monthly')).toEqual([]);
  await change('specialist_pro', { viewReports: true });
  expect((await read().expect(200)).body.payoutGrosze).toBe(3200);
  expect(await jobs().run(new Date(at(first, 9, 5)))).toBe(1);
  expect(await feed(salon.kasia, 'statement.monthly')).toHaveLength(1);
  await change('specialist', {});
  await read().expect(403);
  const foreign = await createOrgWithLocation(ctx, salon.owner, 'Other studio');
  await ctx
    .http()
    .get(
      `/v1/organizations/${foreign.orgId}/locations/${foreign.locationId}/my-statement?month=${month}`,
    )
    .set(salon.kasia.auth)
    .expect(404);
  expect(await feed(salon.kasia, 'statement.monthly')).toEqual([]);
  await drainNow(ctx);
  expect(monthlyMails('kasia@example.com')).toEqual([]);
});
