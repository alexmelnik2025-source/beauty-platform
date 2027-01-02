/**
 * Automation approved by the owner 08.12.2026 (docs/audit/automation-opportunities.md, AU-C1, C2,
 * C6, C7, C9): alerts the app sends the people of the salon by itself. Each is a row in the feed
 * (🔔) and a push; at the salon's own time (summer time included); never twice; each can be
 * switched off.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../src/config/config';
import { pushMessage } from '../src/push/push-texts';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import { STAFF_SYNC_FAILED, syncFailedMail } from '../src/staff-alerts/sync-failed-mail';
import { at, dayAhead, deliverPush, drainNow, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;
let day: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  day = dayAhead(3);
});

async function grantLocationAccess() {
  const membership = await ctx.prisma.membership.findFirstOrThrow({
    where: { userId: salon.kasia.userId },
  });
  await ctx.prisma.membershipLocation.create({
    data: { membershipId: membership.id, locationId: salon.locationId },
  });
}

const jobs = () => ctx.app.get(StaffAlertsJobs);

const feed = async (user: SignedInUser, type?: string) =>
  (
    (await ctx.http().get('/v1/me/notifications').set(user.auth).expect(200)).body as {
      type: string;
      appointmentId: string | null;
      data: Record<string, unknown>;
    }[]
  ).filter((n) => !type || n.type === type);

/** A visit by the salon at `hh:mm` of `date` with `staffId` (Kasia by default). */
async function visit(
  date: string,
  hh: number,
  mm = 0,
  staffId = salon.staffId,
  customer = { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' },
): Promise<string> {
  const res = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(salon.owner.auth)
    .send({
      serviceId: salon.serviceId,
      staffId,
      start: at(date, hh, mm),
      allowOutsideHours: true,
      customer,
    })
    .expect(201);
  return res.body.id as string;
}

async function settings(user: SignedInUser, body: Record<string, unknown>, status = 200) {
  const current = await ctx
    .http()
    .get(`${salon.base}/staff-alert-settings`)
    .set(salon.owner.auth)
    .expect(200);
  return ctx
    .http()
    .put(`${salon.base}/staff-alert-settings`)
    .set(user.auth)
    .send({ version: current.body.version, ...body })
    .expect(status);
}

describe('settings', () => {
  it('keeps settings separate across organizations and refuses a mismatched location', async () => {
    const other = await createOrgWithLocation(ctx, salon.owner, 'Second');
    const otherUrl = `/v1/organizations/${other.orgId}/locations/${other.locationId}/staff-alert-settings`;
    const wrongUrl = `/v1/organizations/${salon.orgId}/locations/${other.locationId}/staff-alert-settings`;
    await settings(salon.owner, { morningSummary: false });
    await ctx
      .http()
      .put(otherUrl)
      .set(salon.owner.auth)
      .send({ version: 0, lowStock: false })
      .expect(200);
    await ctx.http().get(wrongUrl).set(salon.owner.auth).expect(404);
    await ctx
      .http()
      .put(wrongUrl)
      .set(salon.owner.auth)
      .send({ version: 1, lowStock: true })
      .expect(404);
    const otherSettings = await ctx.http().get(otherUrl).set(salon.owner.auth).expect(200);
    expect(otherSettings.body).toMatchObject({ morningSummary: true, lowStock: false, version: 1 });
    const own = await ctx
      .http()
      .get(`${salon.base}/staff-alert-settings`)
      .set(salon.owner.auth)
      .expect(200);
    expect(own.body).toMatchObject({ morningSummary: false, lowStock: true, version: 1 });
  });

  it('commits one complete edit per version, including concurrent first saves', async () => {
    const url = `${salon.base}/staff-alert-settings`;
    const edits = [
      { morningSummary: false, awaitingApprovalHours: 3 },
      { morningSummary: true, awaitingApprovalHours: 7 },
    ];
    for (const version of [0, 1]) {
      const responses = await Promise.all(
        edits.map((edit, i) =>
          ctx
            .http()
            .put(url)
            .set(i === 0 ? salon.owner.auth : salon.manager.auth)
            .send({ version, ...edit }),
        ),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      const winner = responses.findIndex((r) => r.status === 200);
      const current = await ctx.http().get(url).set(salon.owner.auth).expect(200);
      expect(current.body).toMatchObject({ ...edits[winner], version: version + 1 });
      expect(current.body).toEqual(responses[winner]!.body);
    }
  });

  it('everything is on until the salon saves; owners and managers change it, a specialist cannot', async () => {
    const res = await ctx
      .http()
      .get(`${salon.base}/staff-alert-settings`)
      .set(salon.owner.auth)
      .expect(200);
    expect(res.body).toEqual({
      morningSummary: true,
      unclosedVisits: true,
      syncFailure: true,
      lowStock: true,
      shopOrders: true,
      newReviews: true,
      awaitingApproval: true,
      awaitingApprovalHours: 2,
      tillDifferenceGrosze: 1000,
      monthlySummary: true,
      masterStatement: true,
      // AU-C8 stays off until the owner approves the words of the e-mail.
      noShowRebookOffer: false,
      version: 0,
    });
    await settings(salon.kasia, { morningSummary: false }, 403);
    const saved = await settings(salon.manager, { morningSummary: false });
    expect(saved.body).toMatchObject({ morningSummary: false, unclosedVisits: true, version: 1 });
    await ctx
      .http()
      .put(`${salon.base}/staff-alert-settings`)
      .set(salon.owner.auth)
      .send({ version: 0, lowStock: false })
      .expect(409);
    await settings(salon.owner, { awaitingApprovalHours: 0 }, 400);
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'location.staff_alert_settings_set' },
    });
    expect(audit?.metadata).toEqual({ fields: ['morningSummary'] });
  });
});

describe('AU-C1 morning summary at 08:30', () => {
  it.each([
    ['Europe/Warsaw', '2027-03-28', '2027-03-28T06:30Z'],
    ['America/New_York', '2027-11-07', '2027-11-07T13:30Z'],
    ['Asia/Tokyo', '2027-03-28', '2027-03-27T23:30Z'],
  ])(
    'counts a new client once across two visits and concurrent runs in %s',
    async (timezone, date, utc) => {
      await grantLocationAccess();
      await visit(date, 12);
      await visit(date, 14);
      await ctx.prisma.location.update({ where: { id: salon.locationId }, data: { timezone } });
      const now = new Date(utc);
      expect(await jobs().run(new Date(+now - 60_000))).toBe(0);
      const counts = await Promise.all([jobs().run(now), jobs().run(now), jobs().run(now)]);
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(3);
      expect(await jobs().run(new Date(+now + 3_600_000))).toBe(0);
      for (const user of [salon.owner, salon.manager, salon.kasia]) {
        expect(await feed(user, 'summary.morning')).toMatchObject([
          { data: { date, time: '08:30', summary: { visits: 2, newClients: 1 } } },
        ]);
      }
    },
  );

  it('owner and manager get the whole salon, a specialist their own day; once; with a push', async () => {
    await grantLocationAccess();
    const first = await visit(day, 10);
    const ewa = await visit(day, 11, 0, salon.otherStaffId, {
      name: 'Ewa Stała',
      phone: '+48600000003',
      email: 'ewa@example.com',
    });
    // Ewa has a visit before this day: not a new client.
    const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: ewa } });
    await ctx
      .http()
      .post(`${salon.base}/appointments`)
      .set(salon.owner.auth)
      .send({
        serviceId: salon.serviceId,
        staffId: salon.otherStaffId,
        start: at(dayAhead(1), 12),
        allowOutsideHours: true,
        customerId,
      })
      .expect(201);
    await ctx.prisma.appointment.update({
      where: { id: first },
      data: { wishMood: 'quiet', wishDrinkName: 'Espresso' },
    });
    await ctx.prisma.productReservation.create({
      data: {
        locationId: salon.locationId,
        appointmentId: first,
        name: 'Pomada',
        quantity: 2,
        unitPriceGrosze: 5000,
      },
    });
    await ctx
      .http()
      .post('/v1/me/push-subscriptions')
      .set(salon.owner.auth)
      .send({
        endpoint: 'https://fcm.googleapis.com/fcm/send/owner',
        keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' },
      })
      .expect(204);

    expect(await jobs().run(new Date(at(day, 8, 29)))).toBe(0);
    expect(await jobs().run(new Date(at(day, 8, 30)))).toBe(3);
    // Again, and two servers at once: nobody is told twice.
    const again = await Promise.all([
      jobs().run(new Date(at(day, 8, 35))),
      jobs().run(new Date(at(day, 8, 40))),
    ]);
    expect(again).toEqual([0, 0]);

    const [owner] = await feed(salon.owner, 'summary.morning');
    expect(owner!.data).toMatchObject({
      locationId: salon.locationId,
      date: day,
      time: '08:30',
      summary: {
        visits: 2,
        byStaff: [
          { staffName: 'Kasia', visits: 1 },
          { staffName: 'Ola', visits: 1 },
        ],
        newClients: 1,
        wishes: [
          {
            time: '10:00',
            staffName: 'Kasia',
            customerName: 'Jan Nowak',
            mood: 'quiet',
            drink: 'Espresso',
          },
        ],
      },
      products: ['Pomada ×2'],
    });
    expect(owner!.data.staffName).toBeUndefined();
    expect(await feed(salon.manager, 'summary.morning')).toHaveLength(1);
    const [kasia] = await feed(salon.kasia, 'summary.morning');
    expect(kasia!.data).toMatchObject({
      staffName: 'Kasia',
      summary: { visits: 1, byStaff: [{ staffName: 'Kasia', visits: 1 }] },
    });

    await deliverPush(ctx);
    expect(ctx.push.sent).toEqual([
      expect.objectContaining({
        title: 'Plan dnia',
        url: `/pl/app/calendar?date=${day}`,
        body: expect.stringContaining('Przygotuj: Pomada ×2'),
      }),
    ]);
  });

  it('a day without visits sends nothing; a late server catches up until 11:30, not later', async () => {
    await grantLocationAccess();
    expect(await jobs().run(new Date(at(day, 8, 30)))).toBe(0);
    await visit(day, 15);
    expect(await jobs().run(new Date(at(day, 11, 30)))).toBe(0);
    expect(await jobs().run(new Date(at(day, 11, 29)))).toBe(3);
  });

  it('is at 08:30 of the salon clock on the day summer time starts (Warsaw, 28.03.2027)', async () => {
    await grantLocationAccess();
    const dst = '2027-03-28';
    await visit(dst, 12);
    // 06:29 UTC is 08:29 in summer time; the day before, 07:30 UTC was 08:30 (winter time).
    expect(await jobs().run(new Date('2027-03-28T06:29:00Z'))).toBe(0);
    expect(await jobs().run(new Date('2027-03-28T06:30:00Z'))).toBe(3);
    const [owner] = await feed(salon.owner, 'summary.morning');
    expect(owner!.data).toMatchObject({ date: dst, time: '08:30' });
    expect((owner!.data.summary as { wishes: unknown[] }).wishes).toEqual([]);
  });

  it('switched off: nothing', async () => {
    await visit(day, 10);
    await settings(salon.owner, { morningSummary: false });
    expect(await jobs().run(new Date(at(day, 8, 30)))).toBe(0);
  });
});

describe('AU-C2 visits not closed at 22:00', () => {
  it('each specialist gets their own, owners and managers all; paid, no-show and cancelled are closed', async () => {
    await grantLocationAccess();
    const open = await visit(day, 10);
    const otherOpen = await visit(day, 12, 0, salon.otherStaffId);
    const paid = await visit(day, 14);
    const noShow = await visit(day, 16);
    const late = await visit(day, 23);
    const cancelled = await visit(day, 18);
    await ctx.prisma.appointment.update({
      where: { id: paid },
      data: { status: 'completed', paidAt: new Date(at(day, 15)), paymentMethod: 'cash' },
    });
    await ctx.prisma.appointment.update({ where: { id: noShow }, data: { status: 'no_show' } });
    await ctx.prisma.appointment.update({
      where: { id: cancelled },
      data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'salon' },
    });

    expect(await jobs().run(new Date(at(day, 21, 59)))).toBe(0);
    expect(await jobs().run(new Date(at(day, 22, 0)))).toBe(3);
    expect(await jobs().run(new Date(at(day, 23, 50)))).toBe(0);

    const ids = (n: { data: Record<string, unknown> }) =>
      (n.data.visits as { appointmentId: string }[]).map((v) => v.appointmentId);
    const [owner] = await feed(salon.owner, 'visits.unclosed');
    expect(ids(owner!)).toEqual([open, otherOpen]);
    expect(owner!.data.visits).toEqual([
      {
        appointmentId: open,
        time: '10:00',
        staffName: 'Kasia',
        serviceName: 'Strzyżenie',
        customerName: 'Jan Nowak',
      },
      expect.objectContaining({ appointmentId: otherOpen, staffName: 'Ola' }),
    ]);
    const [manager] = await feed(salon.manager, 'visits.unclosed');
    expect(ids(manager!)).toEqual([open, otherOpen]);
    const [kasia] = await feed(salon.kasia, 'visits.unclosed');
    expect(ids(kasia!)).toEqual([open]);
    // Nothing changed on its own.
    const statuses = await ctx.prisma.appointment.findMany({
      where: { id: { in: [open, otherOpen, late] } },
      select: { status: true },
    });
    expect(statuses.map((s) => s.status)).toEqual(['confirmed', 'confirmed', 'confirmed']);
  });

  it('a day where everything is closed, or the switch is off: nothing', async () => {
    await grantLocationAccess();
    const paid = await visit(day, 10);
    await ctx.prisma.appointment.update({
      where: { id: paid },
      data: { status: 'completed', paidAt: new Date(at(day, 11)) },
    });
    expect(await jobs().run(new Date(at(day, 22, 0)))).toBe(0);
    await visit(day, 12);
    await settings(salon.owner, { unclosedVisits: false });
    expect(await jobs().run(new Date(at(day, 22, 0)))).toBe(0);
  });
});

describe('visits not closed as they are now, and the bell of one salon', () => {
  const pathOf = (name: string, locationId = salon.locationId) =>
    `/v1/me/notifications/${name}locationId=${locationId}`;
  const open = async (user: SignedInUser, query = '') =>
    (
      await ctx
        .http()
        .get(pathOf('open-visits?') + query)
        .set(user.auth)
        .expect(200)
    ).body as {
      total: number;
      days: { date: string; count: number }[];
      visits: { appointmentId: string; staffName: string }[];
    };
  const ids = (list: { visits: { appointmentId: string }[] }) =>
    list.visits.map((v) => v.appointmentId);
  const unread = async (user: SignedInUser, query = '') =>
    (await ctx.http().get(`/v1/me/notifications/unread-count${query}`).set(user.auth).expect(200))
      .body.unread as number;

  /** Booked ahead (the API takes no visits in the past), then moved to a day already over. */
  async function pastVisit(date: string, hh: number, staffId = salon.staffId) {
    const id = await visit(day, hh, 0, staffId);
    await ctx.prisma.appointment.update({
      where: { id },
      data: {
        startAt: new Date(at(date, hh)),
        endAt: new Date(at(date, hh, 30)),
        blockedUntil: new Date(at(date, hh, 30)),
      },
    });
    return id;
  }

  it('counts only what is still open on the days of the reminders, newest day first', async () => {
    await grantLocationAccess();
    const [older, newer, silent] = [dayAhead(-5), dayAhead(-2), dayAhead(-3)];
    const a = await pastVisit(older, 10);
    const b = await pastVisit(newer, 14);
    const c = await pastVisit(newer, 9, salon.otherStaffId);
    const d = await pastVisit(newer, 11);
    expect(await open(salon.owner)).toEqual({ total: 0, days: [], visits: [] });
    await jobs().run(new Date(at(older, 22)));
    await jobs().run(new Date(at(newer, 22)));
    // A day nobody was reminded of stays out, as in the reminders.
    await pastVisit(silent, 12);

    const all = await open(salon.owner);
    expect(all).toMatchObject({
      total: 4,
      days: [
        { date: newer, count: 3 },
        { date: older, count: 1 },
      ],
    });
    expect(ids(all)).toEqual([c, d, b, a]);
    expect(all.visits[0]).toEqual({
      appointmentId: c,
      date: newer,
      time: '09:00',
      staffName: 'Ola',
      serviceName: 'Strzyżenie',
      customerName: 'Jan Nowak',
    });
    expect(ids(await open(salon.manager))).toEqual([c, d, b, a]);
    // The numbers stay whole when the list is cut.
    const cut = await open(salon.owner, '&limit=1');
    expect(ids(cut)).toEqual([c]);
    expect(cut).toMatchObject({ total: 4, days: all.days });

    // Paid, no-show, cancelled, moved ahead: closed on any phone, for everybody.
    const close = (id: string, data: Parameters<typeof ctx.prisma.appointment.update>[0]['data']) =>
      ctx.prisma.appointment.update({ where: { id }, data });
    await close(a, { status: 'no_show' });
    await close(b, { status: 'completed' });
    expect(ids(await open(salon.owner))).toEqual([c, d, b]);
    await close(b, { paidAt: new Date() });
    await close(c, { status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'salon' });
    expect(await open(salon.manager)).toMatchObject({
      total: 1,
      days: [{ date: newer, count: 1 }],
      visits: [{ appointmentId: d }],
    });
    await close(d, {
      startAt: new Date(at(day, 16)),
      endAt: new Date(at(day, 16, 30)),
      blockedUntil: new Date(at(day, 16, 30)),
    });
    expect(await open(salon.owner)).toEqual({ total: 0, days: [], visits: [] });
  });

  it('a specialist gets only their own visits; strangers and former members nothing', async () => {
    await grantLocationAccess();
    const past = dayAhead(-1);
    const own = await pastVisit(past, 10);
    const other = await pastVisit(past, 12, salon.otherStaffId);
    await jobs().run(new Date(at(past, 22)));
    expect(ids(await open(salon.kasia))).toEqual([own]);
    expect(await open(salon.kasia)).toMatchObject({ total: 1, days: [{ date: past, count: 1 }] });
    expect(ids(await open(salon.owner))).toEqual([own, other]);
    // Given to a colleague: not hers any more.
    await ctx.prisma.appointment.update({
      where: { id: own },
      data: { staffId: salon.otherStaffId },
    });
    expect(await open(salon.kasia)).toEqual({ total: 0, days: [], visits: [] });

    const stranger = await signUp(ctx, 'stranger@example.com', 'Stranger');
    const refused = (user: SignedInUser) =>
      ctx.http().get(pathOf('open-visits?')).set(user.auth).expect(404);
    await refused(stranger);
    await ctx.http().get(pathOf('open-visits?')).expect(401);
    await ctx.http().get('/v1/me/notifications/open-visits').set(salon.owner.auth).expect(400);
    await ctx.prisma.membership.updateMany({
      where: { userId: salon.manager.userId },
      data: { status: 'invited' },
    });
    await refused(salon.manager);
  });

  it('the bell of a salon: its own news, no reminders of visits, no summary of a past day', async () => {
    const today = dayAhead(0);
    const second = await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/locations`)
      .set(salon.owner.auth)
      .send({ name: 'Drugi', addressLine: 'ul. Inna 1', city: 'Warszawa', postalCode: '00-001' })
      .expect(201);
    const row = (type: string, date: string, locationId = salon.locationId) => ({
      userId: salon.owner.userId,
      organizationId: salon.orgId,
      type,
      data: { locationId, date, time: '10:00' },
    });
    await ctx.prisma.notification.deleteMany();
    await ctx.prisma.notification.createMany({
      data: [
        row('appointment.booked', dayAhead(5)),
        row('shop.low_stock', dayAhead(-9)),
        row('summary.morning', today),
        row('summary.morning', dayAhead(-1)),
        row('visits.unclosed', today),
        row('appointment.booked', today, second.body.id),
      ],
    });
    expect(await unread(salon.owner)).toBe(6);
    expect(await unread(salon.owner, `?locationId=${salon.locationId}`)).toBe(3);
    expect(await unread(salon.owner, `?locationId=${second.body.id}`)).toBe(1);
    expect(await unread(salon.kasia, `?locationId=${salon.locationId}`)).toBe(0);
  });
});

describe('AU-C9 online booking waiting for approval', () => {
  it('after N hours owners and managers are reminded once per booking', async () => {
    const id = await visit(day, 10);
    const asked = new Date(Date.now() - 60_000);
    await ctx.prisma.appointment.update({
      where: { id },
      data: { approvalRequestedAt: asked },
    });
    const after = (minutes: number) => new Date(asked.getTime() + minutes * 60_000);
    expect(await jobs().run(after(119))).toBe(0);
    expect(await jobs().run(after(120))).toBe(2);
    expect(await jobs().run(after(300))).toBe(0);
    const [owner] = await feed(salon.owner, 'appointment.awaiting_approval');
    expect(owner).toMatchObject({
      appointmentId: id,
      data: { date: day, time: '10:00', staffName: 'Kasia', waitingHours: 2, by: 'client' },
    });
    expect(await feed(salon.kasia, 'appointment.awaiting_approval')).toEqual([]);
    expect(
      pushMessage('pl', {
        type: 'appointment.awaiting_approval',
        appointmentId: id,
        data: owner!.data,
      }).url,
    ).toBe(`/pl/app/calendar?date=${day}&visit=${id}`);
  });

  it('the salon chooses the hours or switches it off', async () => {
    const id = await visit(day, 10);
    const asked = new Date(Date.now() - 60_000);
    await ctx.prisma.appointment.update({ where: { id }, data: { approvalRequestedAt: asked } });
    await settings(salon.owner, { awaitingApprovalHours: 5 });
    expect(await jobs().run(new Date(asked.getTime() + 4 * 3_600_000))).toBe(0);
    await settings(salon.owner, { awaitingApproval: false });
    expect(await jobs().run(new Date(asked.getTime() + 6 * 3_600_000))).toBe(0);
    await settings(salon.owner, { awaitingApproval: true });
    expect(await jobs().run(new Date(asked.getTime() + 6 * 3_600_000))).toBe(2);
  });
});

describe('AU-C6 Base sync failure', () => {
  it.each([
    ['uk', ['2 рази', '11 разів', '21 раз', '22 рази'], 'поспіль'],
    ['ru', ['2 раза', '11 раз', '21 раз', '22 раза'], 'подряд'],
  ] as const)(
    'uses the owner’s current language and count in %s mail',
    async (locale, forms, suffix) => {
      const userId = salon.owner.userId;
      await ctx.prisma.user.update({ where: { id: userId }, data: { locale } });
      for (const [index, failures] of [2, 11, 21, 22].entries()) {
        const mail = await syncFailedMail(ctx.prisma, ctx.app.get(APP_CONFIG), {
          userId,
          locationId: salon.locationId,
          failures,
          errorCode: 'BASE_ERROR',
        });
        expect(mail?.[0]?.text).toContain(`${forms[index]} ${suffix}`);
      }
    },
  );

  it.each([
    ['pl', 'Nieudane próby z rzędu: 5', '5 razy z rzędu'],
    ['uk', 'Невдалі спроби поспіль: 5', '5 разів поспіль'],
    ['ru', 'Неудачные попытки подряд: 5', '5 раз подряд'],
  ] as const)(
    'reports five consecutive failures in %s on the first check',
    async (locale, push, email) => {
      await ctx.prisma.user.update({ where: { id: salon.owner.userId }, data: { locale } });
      const id = await integration();
      for (let i = 0; i < 5; i++) await syncRun(id, 'BASE_ERROR');
      expect(await jobs().run()).toBe(1);
      const [row] = await feed(salon.owner, 'shop.sync_failed');
      const message = pushMessage(locale, {
        type: 'shop.sync_failed',
        appointmentId: null,
        data: row!.data,
      });
      await drainNow(ctx);
      expect.soft(message.body).toBe(push + ' · BASE_ERROR');
      expect.soft(ctx.mail.lastTo(salon.owner.email)?.text).toContain(email);
    },
  );

  async function integration(): Promise<string> {
    const row = await ctx.prisma.shopIntegration.create({
      data: {
        locationId: salon.locationId,
        provider: 'base',
        tokenCiphertext: 'not-a-real-token',
        tokenHint: 'abcd',
      },
    });
    return row.id;
  }
  let minute = 0;
  const syncRun = (integrationId: string, errorCode: string | null) =>
    ctx.prisma.shopSyncRun.create({
      data: {
        integrationId,
        trigger: 'schedule',
        startedAt: new Date(Date.UTC(2026, 11, 1, 10, (minute += 1))),
        finishedAt: new Date(Date.UTC(2026, 11, 1, 10, minute, 30)),
        errorCode,
      },
    });

  it('after 2 failures in a row the owner gets feed, push and e-mail — once per run of failures', async () => {
    const id = await integration();
    await syncRun(id, null);
    await syncRun(id, 'BASE_UNREACHABLE');
    expect(await jobs().run()).toBe(0);
    await syncRun(id, 'BASE_ERROR');
    expect(await jobs().run()).toBe(1);
    await syncRun(id, 'BASE_ERROR');
    expect(await jobs().run()).toBe(0);

    const [owner] = await feed(salon.owner, 'shop.sync_failed');
    expect(owner!.data).toMatchObject({ errorCode: 'BASE_ERROR', failures: 2 });
    expect(await feed(salon.manager, 'shop.sync_failed')).toEqual([]);
    expect(await ctx.prisma.notificationOutbox.count({ where: { type: STAFF_SYNC_FAILED } })).toBe(
      1,
    );
    await drainNow(ctx);
    const mail = ctx.mail.lastTo(salon.owner.email)!;
    expect(mail.subject).toBe('Base: synchronizacja produktów nie działa — Barber Centrum');
    expect(mail.text).toContain('nie udała się 2 razy z rzędu (ostatni błąd: BASE_ERROR)');
    expect(mail.text).toContain('/pl/app/shop/settings');

    // Base works again, then fails twice more: a new run of failures, told again.
    await syncRun(id, null);
    await syncRun(id, 'BASE_TOKEN_INVALID');
    await syncRun(id, 'BASE_TOKEN_INVALID');
    expect(await jobs().run()).toBe(1);
    expect(await feed(salon.owner, 'shop.sync_failed')).toHaveLength(2);
  });

  it('a renewal that only skipped a product is not a failure and ends a run of failures', async () => {
    const id = await integration();
    await syncRun(id, 'OTHER_MARKET');
    await syncRun(id, 'OTHER_MARKET');
    await syncRun(id, 'BASE_ERROR');
    await syncRun(id, 'OTHER_MARKET');
    await syncRun(id, 'BASE_ERROR');
    expect(await jobs().run()).toBe(0);
    await syncRun(id, 'BASE_ERROR');
    expect(await jobs().run()).toBe(1);
  });

  it('switched off: nothing', async () => {
    const id = await integration();
    await settings(salon.owner, { syncFailure: false });
    await syncRun(id, 'BASE_ERROR');
    await syncRun(id, 'BASE_ERROR');
    expect(await jobs().run()).toBe(0);
  });
});

describe('AU-C7 low stock', () => {
  it('«Kończy się» once per running low; told again after a delivery', async () => {
    const product = await ctx.prisma.product.create({
      data: {
        locationId: salon.locationId,
        name: 'Pomada Matowa',
        priceGrosze: 5000,
        stockQuantity: 5,
        lowStockAt: 2,
      },
    });
    // Without a level nothing is told.
    await ctx.prisma.product.create({
      data: { locationId: salon.locationId, name: 'Szampon', priceGrosze: 3000, stockQuantity: 0 },
    });
    const setStock = (stockQuantity: number) =>
      ctx.prisma.product.update({ where: { id: product.id }, data: { stockQuantity } });
    expect(await jobs().run()).toBe(0);
    await setStock(2);
    const both = await Promise.all([jobs().run(), jobs().run()]);
    expect(both.reduce((a, b) => a + b, 0)).toBe(2);
    await setStock(1);
    expect(await jobs().run()).toBe(0);
    const [owner] = await feed(salon.owner, 'shop.low_stock');
    expect(owner!.data).toMatchObject({
      productId: product.id,
      productName: 'Pomada Matowa',
      stock: 2,
      threshold: 2,
    });
    expect(await feed(salon.manager, 'shop.low_stock')).toHaveLength(1);
    expect(await feed(salon.kasia, 'shop.low_stock')).toEqual([]);
    expect(
      pushMessage('pl', { type: 'shop.low_stock', appointmentId: null, data: owner!.data }),
    ).toMatchObject({ title: 'Kończy się: Pomada Matowa', body: 'Zostało: 2 szt. (próg 2)' });

    await setStock(10);
    expect(await jobs().run()).toBe(0);
    await setStock(1);
    expect(await jobs().run()).toBe(2);
    expect(await feed(salon.owner, 'shop.low_stock')).toHaveLength(2);
  });

  it('switched off: nothing', async () => {
    await settings(salon.owner, { lowStock: false });
    await ctx.prisma.product.create({
      data: {
        locationId: salon.locationId,
        name: 'Pomada',
        priceGrosze: 5000,
        stockQuantity: 1,
        lowStockAt: 2,
      },
    });
    expect(await jobs().run()).toBe(0);
  });
});

describe('push texts', () => {
  it('every alert has words in every language of the app', () => {
    const data = {
      locationId: 'l',
      date: '2026-12-10',
      time: '08:30',
      summary: { visits: 1, byStaff: [], newClients: 0, wishes: [] },
      visits: [],
      productName: 'X',
      stock: 1,
      threshold: 2,
      errorCode: 'BASE_ERROR',
      failures: 2,
      waitingHours: 3,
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
      for (const type of [
        'summary.morning',
        'visits.unclosed',
        'shop.sync_failed',
        'shop.low_stock',
        'appointment.awaiting_approval',
      ]) {
        const message = pushMessage(locale, { type, appointmentId: null, data });
        expect(message.title).not.toMatch(/\{|GESTALT|VIBNI/);
        expect(message.url.startsWith(`/${locale}/app/`)).toBe(true);
      }
    }
  });
});

it('uses the salon threshold once, respects zero overrides and resets when disabled', async () => {
  const locationId = salon.locationId;
  const data = { locationId, stockQuantity: 2, priceGrosze: 5000 };
  await ctx.prisma.product.createMany({
    data: [
      { ...data, name: 'Wosk' },
      { ...data, name: 'Żel', lowStockAt: 0 },
    ],
  });
  const set = (shopLowStockAt: number | null) =>
    ctx.prisma.location.update({ where: { id: locationId }, data: { shopLowStockAt } });
  await set(2);
  expect(await jobs().run()).toBe(2);
  expect(await jobs().run()).toBe(0);
  expect((await feed(salon.owner, 'shop.low_stock'))[0]!.data).toMatchObject({
    threshold: 2,
    productName: 'Wosk',
  });
  await set(null);
  expect(await jobs().run()).toBe(0);
  await set(3);
  expect(await jobs().run()).toBe(2);
});

it('does not send customer details to a specialist without location access', async () => {
  await visit(day, 10);
  await jobs().run(new Date(at(day, 8, 30)));
  await jobs().run(new Date(at(day, 22)));
  expect(await feed(salon.kasia, 'summary.morning')).toEqual([]);
  expect(await feed(salon.kasia, 'visits.unclosed')).toEqual([]);
});

it('counts held units until released, including when resetting low stock alerts', async () => {
  const appointmentId = await visit(day, 10);
  const locationId = salon.locationId;
  const product = await ctx.prisma.product.create({
    data: { locationId, name: 'Gel', priceGrosze: 1000, stockQuantity: 5, lowStockAt: 2 },
  });
  const hold = await ctx.prisma.productReservation.create({
    data: {
      locationId,
      appointmentId,
      productId: product.id,
      name: product.name,
      unitPriceGrosze: 1000,
      quantity: 3,
    },
  });
  const check = (minute: number) => jobs().lowStock([locationId], new Date(at(day, 10, minute)));
  expect(await check(0)).toBe(2);
  expect((await feed(salon.owner, 'shop.low_stock'))[0]!.data.stock).toBe(2);
  expect(await check(5)).toBe(0);
  await ctx.prisma.productReservation.update({ where: { id: hold.id }, data: { quantity: 1 } });
  expect(await check(10)).toBe(0);
  await ctx.prisma.productReservation.update({ where: { id: hold.id }, data: { quantity: 3 } });
  expect(await check(15)).toBe(2);
});
