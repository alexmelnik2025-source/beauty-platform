import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nearestThree, renderComebackEmail } from '../src/booking/comeback';
import { isMarketing, takeMarketingTurn, withinHours } from '../src/booking/marketing-limit';
import { startsMarketingRules } from '../src/booking/marketing-rules';
import { OutboxService } from '../src/booking/outbox.service';
import { RebookReminderService } from '../src/booking/rebook-reminder.service';
import { Locale, type Prisma } from '../src/generated/prisma/client';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** N13 "Pora wrócić": the client's own rhythm, three times, one advertising message in 30 days. */

const TZ = 'Europe/Warsaw';
const DAY = 86_400_000;
const EMAIL = 'anna@example.com';
let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let salon: { locationId: string; serviceId: string; staffId: string };
let anna: string;
let seq = 0;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  salon = await filled(locationId);
  // The hours of the day are their own test.
  await set({ onlineBookingEnabled: true, marketingFromHour: 0, marketingToHour: 24 });
  anna = await client(EMAIL);
});

async function filled(id: string) {
  const { id: serviceId } = await ctx.prisma.service.create({
    data: { locationId: id, name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 10_000 },
  });
  const { id: staffId } = await ctx.prisma.staffMember.create({
    data: {
      locationId: id,
      displayName: 'Nazar',
      services: { create: { serviceId } },
      workingHours: {
        create: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          startMinute: 600,
          endMinute: 1080,
        })),
      },
    },
  });
  return { locationId: id, serviceId, staffId };
}
const set = (data: Prisma.LocationUncheckedUpdateInput, id = locationId) =>
  ctx.prisma.location.update({ where: { id }, data });
const turnOn = (data: Prisma.LocationUncheckedUpdateInput = {}) =>
  set({ comebackEnabled: true, marketingRules: true, ...data });
const client = async (email: string, granted = true) =>
  (
    await ctx.prisma.customer.create({
      data: {
        organizationId: orgId,
        name: 'Anna',
        phone: `+48600100${200 + seq++}`,
        email,
        consents: { create: { type: 'marketing', granted, version: 'v1' } },
      },
    })
  ).id;
const visit = (customerId: string, days: number, extra: object = {}) => {
  const startAt = new Date(Date.now() - days * DAY - 3_600_000 - seq++ * 1000);
  const endAt = new Date(+startAt + 1_800_000);
  return ctx.prisma.appointment.create({
    data: {
      ...salon,
      customerId,
      status: 'completed',
      startAt,
      endAt,
      blockedUntil: endAt,
      priceGrosze: 10_000,
      source: 'online',
      durationMinutes: 30,
      bufferMinutes: 0,
      ...extra,
    } as never,
  });
};
/** Three visits four weeks apart, the last `days` ago. */
const regular = async (customerId = anna, days = 28) => {
  await visit(customerId, days + 56);
  await visit(customerId, days + 28);
  return visit(customerId, days);
};
const run = () => ctx.app.get(RebookReminderService).run();
const drain = () => ctx.app.get(OutboxService).drain();
const rows = (type = 'client_comeback') =>
  ctx.prisma.notificationOutbox.findMany({ where: { type }, orderBy: { createdAt: 'asc' } });
const mails = () => ctx.mail.allTo(EMAIL);
const ahead = (customerId = anna) => visit(customerId, -3, { status: 'confirmed' });
const inDays = (date: Date) => Math.round((+date - Date.now()) / DAY);
const change = (who: SignedInUser, body: object, url = base) =>
  ctx
    .http()
    .get(url)
    .set(owner.auth)
    .then(({ body: { version } }) =>
      ctx
        .http()
        .patch(url)
        .set(who.auth)
        .send({ version: version ?? 1, ...body }),
    );

describe('who gets it and when', () => {
  it('after the client’s own break: three times of their specialist, each opening the booking', async () => {
    await turnOn();
    const last = await regular(anna, 27);
    expect(await run()).toBe(0);
    await ctx.prisma.appointment.update({
      where: { id: last.id },
      data: { startAt: new Date(+last.startAt - DAY), endAt: new Date(+last.endAt - DAY) },
    });
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    await drain();
    expect(mails()).toHaveLength(1);
    const { text, subject, actions } = mails()[0]!;
    expect(subject).toBe('Barber Centrum: Minęły 4 tygodnie. Nazar ma wolne');
    expect(text.startsWith('Minęły 4 tygodnie. Nazar ma wolne:\n\n')).toBe(true);
    expect(text).not.toMatch(/rabat|%(?![0-9A-F]{2})/i);
    expect(actions).toHaveLength(3);
    const starts = actions!.map(({ url }) => {
      const link = new URL(url);
      expect(link.pathname).toBe(`/pl/b/${slug}`);
      expect(link.searchParams.get('service')).toBe(salon.serviceId);
      expect(link.searchParams.get('staff')).toBe(salon.staffId);
      return Date.parse(link.searchParams.get('start')!);
    });
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(new Set(starts.map((s) => localToday(s, TZ))).size).toBe(3);
    expect(text).toMatch(/Wypisz się: \S+\/pl\/u\/\S+/);
    expect(await ctx.prisma.customer.findUniqueOrThrow({ where: { id: anna } })).toMatchObject({
      lastMarketingId: (await rows())[0]!.id,
    });
    await run();
    await drain();
    expect(mails()).toHaveLength(1);
  });

  it('fewer than three visits: the salon’s number of days; each half can be switched off', async () => {
    await turnOn({ comebackDays: 0 });
    await visit(anna, 35);
    expect(await run()).toBe(0);
    await set({ comebackDays: 36 });
    expect(await run()).toBe(0);
    await set({ comebackDays: 35, comebackHabit: false });
    const ola = await client('ola@example.com');
    await regular(ola, 35);
    expect(await run()).toBe(1);
    expect((await rows())[0]!.payload).toMatchObject({
      appointmentId: (
        await ctx.prisma.appointment.findFirstOrThrow({ where: { customerId: anna } })
      ).id,
    });
  });

  it('not without consent, not with a visit ahead, not long after, not after a visit in another branch', async () => {
    await turnOn();
    await regular(await client('no@example.com', false));
    await regular(await client('old@example.com'), 60);
    await regular();
    const other = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({
        name: 'Filia',
        country: 'PL',
        addressLine: 'Testowa 2',
        city: 'Warszawa',
        postalCode: '00-001',
      });
    const branch = await filled(other.body.id);
    const booked = await visit(anna, -2, { ...branch, status: 'confirmed' });
    expect(await run()).toBe(0);
    await ctx.prisma.appointment.update({
      where: { id: booked.id },
      data: { status: 'cancelled' },
    });
    const there = await visit(anna, 3, branch);
    expect(await run()).toBe(0);
    await ctx.prisma.appointment.delete({ where: { id: there.id } });
    expect(await run()).toBe(1);
  });

  it('checked again when sent: a booking, a withdrawn consent, the switch, an erased card', async () => {
    await turnOn();
    const ids = [anna];
    for (const name of ['b', 'c', 'd']) ids.push(await client(`${name}@example.com`));
    for (const id of ids) await regular(id);
    expect(await run()).toBe(4);
    await ahead(ids[0]);
    await ctx.prisma.consentRecord.create({
      data: { customerId: ids[1]!, type: 'marketing', granted: false, version: 'v2' },
    });
    await ctx.prisma.customer.update({
      where: { id: ids[2] },
      data: { anonymizedAt: new Date() },
    });
    await visit(ids[3]!, 1);
    await drain();
    expect((await rows()).map((row) => row.status)).toEqual(Array(4).fill('skipped'));
    expect(ctx.mail.sent).toHaveLength(
      ctx.mail.sent.filter((m) => /kod|code/i.test(m.text)).length,
    );
    const eve = await client('e@example.com');
    await regular(eve);
    expect(await run()).toBe(1);
    await set({ comebackEnabled: false });
    await drain();
    expect((await rows()).at(-1)!.status).toBe('skipped');
    // Nobody's 30 days were used up by messages that did not go.
    expect(await ctx.prisma.customer.count({ where: { lastMarketingAt: { not: null } } })).toBe(0);
  });

  it('the specialist has left: without times; fully booked: tomorrow again', async () => {
    await turnOn();
    await regular();
    await run();
    await ctx.prisma.workingHours.deleteMany({});
    await drain();
    let [row] = await rows();
    expect(row).toMatchObject({ status: 'pending', attempts: 0 });
    expect(inDays(row!.nextAttemptAt)).toBe(1);
    await ctx.prisma.staffMember.update({ where: { id: salon.staffId }, data: { active: false } });
    await ctx.prisma.notificationOutbox.updateMany({ data: { nextAttemptAt: new Date() } });
    await drain();
    [row] = await rows();
    expect(row!.status).toBe('sent');
    expect(mails()[0]!.text).toContain(`Minęły 4 tygodnie.\n\nUmów się online: `);
    expect(mails()[0]!.text).not.toContain('start=');
  });
});

describe('one advertising message in 30 days', () => {
  it('waits for the day, then goes', async () => {
    await turnOn();
    await regular();
    await ctx.prisma.customer.update({
      where: { id: anna },
      data: { lastMarketingAt: new Date(Date.now() - 10 * DAY) },
    });
    expect(await run()).toBe(1);
    expect(inDays((await rows())[0]!.nextAttemptAt)).toBe(20);
    // Sent too early by any mistake: it is put off again, not lost and not failed.
    await ctx.prisma.notificationOutbox.updateMany({ data: { nextAttemptAt: new Date() } });
    await drain();
    expect((await rows())[0]).toMatchObject({ status: 'pending', attempts: 0, lockedUntil: null });
    expect(inDays((await rows())[0]!.nextAttemptAt)).toBe(20);
    expect(mails()).toHaveLength(0);
    await ctx.prisma.customer.update({
      where: { id: anna },
      data: { lastMarketingAt: new Date(Date.now() - 30 * DAY) },
    });
    await ctx.prisma.notificationOutbox.updateMany({ data: { nextAttemptAt: new Date() } });
    await drain();
    expect(mails()).toHaveLength(1);
  });

  it('two at the same moment: one goes, the other waits 30 days', async () => {
    await turnOn({ winbackEnabled: true, winbackDays: 28 });
    await regular();
    expect(await run()).toBe(2);
    const outbox = ctx.app.get(OutboxService);
    await Promise.all([outbox.drain(), outbox.drain(), outbox.drain()]);
    expect(mails()).toHaveLength(1);
    const all = [...(await rows()), ...(await rows('rebook_follow_up'))];
    expect(all.map((row) => row.status).sort()).toEqual(['pending', 'sent']);
    expect(inDays(all.find((row) => row.status === 'pending')!.nextAttemptAt)).toBe(30);
  });

  it('a specialist’s products and another branch count too; letters about a visit do not', async () => {
    const other = await ctx.prisma.location.create({
      data: {
        organizationId: orgId,
        name: 'Filia',
        slug: 'filia',
        country: 'PL',
        addressLine: 'x',
        city: 'x',
        postalCode: '00-001',
        marketingRules: true,
      },
    });
    const { id } = await visit(anna, 2);
    const row = (type: string) => ({
      id: crypto.randomUUID(),
      type,
      payload: { appointmentId: id },
    });
    const picks = row('master_picks');
    expect(other.marketingRules).toBe(true);
    expect(await takeMarketingTurn(ctx.prisma, picks)).toBeNull();
    expect(await takeMarketingTurn(ctx.prisma, picks)).toBeNull();
    for (const type of ['client_comeback', 'rebook_reminder', 'rebook_follow_up', 'master_picks'])
      expect(inDays((await takeMarketingTurn(ctx.prisma, row(type)))!)).toBe(30);
    for (const type of ['client_reminder', 'loyalty_points_expiring', 'review_request'])
      expect(isMarketing(type)).toBe(false);
  });

  it('a failed sending keeps its turn for the retry', async () => {
    await turnOn();
    await regular();
    await run();
    const send = vi
      .spyOn(ctx.mail, 'sendWithDeadline')
      .mockRejectedValueOnce(new Error('provider down'));
    await drain();
    expect((await rows())[0]).toMatchObject({ status: 'pending', attempts: 1 });
    await ctx.prisma.notificationOutbox.updateMany({ data: { nextAttemptAt: new Date() } });
    await drain();
    send.mockRestore();
    expect((await rows())[0]!.status).toBe('sent');
    expect(mails()).toHaveLength(1);
  });

  it('the birthday gift goes always and the others wait for it', async () => {
    await turnOn({ birthdayEnabled: true, birthdaySendDaysBefore: 0 });
    await ctx.prisma.loyaltyProgram.create({ data: { organizationId: orgId } });
    const today = localToday(Date.now(), TZ);
    await ctx.prisma.customer.update({
      where: { id: anna },
      data: { birthday: addDays(today, 20).slice(5) },
    });
    await regular();
    expect(await run()).toBe(1);
    expect((await rows())[0]!.nextAttemptAt.toISOString()).toBe(
      new Date(zonedToInstant(addDays(today, 20), 720, TZ)).toISOString(),
    );
    await ctx.prisma.notificationOutbox.updateMany({ data: { nextAttemptAt: new Date() } });
    await drain();
    expect(mails()).toHaveLength(0);
    expect((await rows())[0]!.status).toBe('pending');

    // The day itself: ten in the morning, and the client got something a week ago.
    const ten = new Date(zonedToInstant(today, 600, TZ));
    vi.useFakeTimers({ now: ten, toFake: ['Date'] });
    try {
      await ctx.prisma.customer.update({
        where: { id: anna },
        data: { birthday: today.slice(5), lastMarketingAt: new Date(+ten - 7 * DAY) },
      });
      await ctx.app.get(RebookReminderService).run(ten);
      await ctx.prisma.notificationOutbox.updateMany({
        where: { type: 'customer_birthday' },
        data: { nextAttemptAt: new Date(0) },
      });
      await drain();
    } finally {
      vi.useRealTimers();
    }
    expect((await rows('customer_birthday'))[0]!.status).toBe('sent');
    expect(mails()).toHaveLength(1);
    const card = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: anna } });
    expect(card.lastMarketingAt!.toISOString()).toBe(ten.toISOString());
  });

  it('only within the salon’s hours', async () => {
    const hour = Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: TZ,
        hour: '2-digit',
        hourCycle: 'h23',
      }).format(),
    );
    const [from, to] = hour < 12 ? [20, 21] : [1, 2];
    await turnOn({ marketingFromHour: from, marketingToHour: to });
    await regular();
    await run();
    await ctx.prisma.notificationOutbox.updateMany({ data: { nextAttemptAt: new Date() } });
    await drain();
    expect(mails()).toHaveLength(0);
    const at = (await rows())[0]!.nextAttemptAt;
    expect(withinHours(at, { timezone: TZ, marketingFromHour: from, marketingToHour: to })).toBe(
      at,
    );
    const hours = { timezone: TZ, marketingFromHour: 10, marketingToHour: 19 };
    const iso = (text: string) => withinHours(new Date(text), hours).toISOString();
    expect(iso('2027-01-05T08:59:00Z')).toBe('2027-01-05T09:00:00.000Z');
    expect(iso('2027-01-05T17:59:00Z')).toBe('2027-01-05T17:59:00.000Z');
    expect(iso('2027-01-05T18:00:00Z')).toBe('2027-01-06T09:00:00.000Z');
  });
});

describe('"Dawno Cię nie było" and the salons of before', () => {
  it('on its own, without the first reminder — once the salon switched it on', async () => {
    await visit(anna, 61);
    // Switched on long ago, never working without the other switch: stays as it was.
    await set({ winbackEnabled: true });
    expect(await run()).toBe(0);
    await set({ winbackEnabled: false });
    const on = await change(owner, { winbackEnabled: true, winbackDays: 60 });
    expect(on.body).toMatchObject({ winbackEnabled: true, marketingRules: true });
    expect(await run()).toBe(1);
    await drain();
    expect(mails()[0]!.subject).toContain('Dawno Cię nie było');
  });

  it('the old reminder is not limited, but its message is remembered', async () => {
    await set({ rebookReminderDays: 28, marketingFromHour: 0, marketingToHour: 1 });
    await regular();
    await ctx.prisma.customer.update({
      where: { id: anna },
      data: { lastMarketingAt: new Date(Date.now() - 2 * DAY) },
    });
    expect(await run()).toBe(1);
    await drain();
    expect(mails()).toHaveLength(1);
    expect(mails()[0]!.subject).toContain('pora na kolejną wizytę');
    const card = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: anna } });
    expect(inDays(card.lastMarketingAt!)).toBeCloseTo(0);
    // "Pora wrócić" takes over from it.
    await turnOn({ rebookReminderDays: 7 });
    await visit(anna, 8);
    await run();
    expect(await rows('rebook_reminder')).toHaveLength(1);
  });

  it('knows when a salon switches the new way on itself', () => {
    const rules = startsMarketingRules;
    expect(rules({}, { comebackEnabled: true })).toBe(true);
    expect(rules({ comebackEnabled: true }, { comebackEnabled: true })).toBe(false);
    expect(rules({ rebookReminderDays: 28 }, { winbackEnabled: true })).toBe(false);
    expect(rules({ winbackEnabled: true }, { winbackEnabled: true, rebookReminderDays: 0 })).toBe(
      false,
    );
    expect(rules({ winbackEnabled: true, rebookReminderDays: 28 }, { rebookReminderDays: 0 })).toBe(
      true,
    );
    expect(rules({}, { rebookReminderDays: 28 })).toBe(false);
    expect(rules({}, {})).toBe(false);
  });
});

describe('settings', () => {
  it('owner and manager of the branch; not a specialist, another branch or another company', async () => {
    const member = async (email: string, role: 'manager' | 'staff', locations: string[]) => {
      const user = await signUp(ctx, email);
      const { id } = await ctx.prisma.user.findUniqueOrThrow({ where: { email } });
      await ctx.prisma.membership.create({
        data: {
          userId: id,
          organizationId: orgId,
          role,
          locations: { create: locations.map((l) => ({ locationId: l })) },
        },
      });
      return user;
    };
    const body = { comebackEnabled: true, comebackDays: 40, marketingFromHour: 9 };
    const { status } = await change(await member('s@example.com', 'staff', [locationId]), body);
    expect(status).toBe(403);
    const other = await ctx.prisma.location.create({
      data: {
        organizationId: orgId,
        name: 'Filia',
        slug: 'filia',
        country: 'PL',
        addressLine: 'x',
        city: 'x',
        postalCode: '00-001',
      },
    });
    const elsewhere = await change(await member('m2@example.com', 'manager', [other.id]), body);
    expect([403, 404]).toContain(elsewhere.status);
    const stranger = await signUp(ctx, 'x@example.com');
    await createOrgWithLocation(ctx, stranger, 'Other');
    expect([403, 404]).toContain((await change(stranger, body)).status);
    expect(await ctx.prisma.location.count({ where: { comebackEnabled: true } })).toBe(0);

    const saved = await change(await member('m@example.com', 'manager', [locationId]), body);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ ...body, comebackHabit: true, marketingRules: true });
    for (const wrong of [{ comebackDays: 3 }, { marketingFromHour: 24 }, { marketingToHour: 9 }]) {
      const refused = await change(owner, wrong);
      expect(refused.status).toBe(400);
      expectError(refused.body, 'VALIDATION_ERROR');
    }
  });

  it('shows the message as the client sees it', async () => {
    const { body } = await ctx
      .http()
      .post(`${base}/notification-preview`)
      .set(owner.auth)
      .send({ kind: 'comeback' })
      .expect(200);
    expect(body).toMatchObject({
      subject: 'Barber Centrum',
      text: 'Minęły 4 tygodnie. Alex ma wolne:',
    });
    expect(body.times).toHaveLength(3);
  });

  it('every language, and the nearest times', () => {
    const texts = Object.values(Locale).map((locale) => {
      const mail = renderComebackEmail(locale, {
        salonName: 'Barber',
        staffName: 'Nazar $&',
        days: 28,
        timeZone: TZ,
        times: [{ start: '2027-01-05T16:15:00.000Z', link: 'https://x.test/a' }],
        bookLink: 'https://x.test',
        unsubscribeLink: 'https://x.test/u',
      });
      expect(mail.body, locale).toContain('Nazar $&');
      expect(mail.body, locale).toMatch(/4/);
      expect(mail.body, locale).not.toMatch(/[{}]/);
      expect(mail.actions[0]!.label, locale).toMatch(/17[:.]15/);
      return mail.body;
    });
    expect(new Set(texts).size).toBe(Object.values(Locale).length);
    const slot = (start: string) => ({
      start,
      date: start.slice(0, 10),
      time: start.slice(11, 16),
      staffIds: [],
    });
    const pick = (...starts: string[]) => nearestThree(starts.map(slot)).map((s) => s.start);
    expect(
      pick('2027-01-05T10:00Z', '2027-01-05T10:15Z', '2027-01-06T09:00Z', '2027-01-07T09:00Z'),
    ).toEqual(['2027-01-05T10:00Z', '2027-01-06T09:00Z', '2027-01-07T09:00Z']);
    expect(pick('2027-01-05T10:00Z', '2027-01-05T10:15Z', '2027-01-05T11:00Z')).toEqual([
      '2027-01-05T10:00Z',
      '2027-01-05T11:00Z',
    ]);
  });
});
