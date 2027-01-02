import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { birthdaysToGreet } from '../src/booking/rebook-reminder-campaigns';
import { RebookReminderService } from '../src/booking/rebook-reminder.service';
import { birthdayGiftPushText } from '../src/client-push/client-push.texts';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Owner 26.12.2026, the birthday gift:
 * 1. the salon chooses when it goes — 7 days before the birthday or on it; the coupon's validity
 *    counts from the birthday; one gift per client per year whatever the setting is or becomes;
 * 2. a push to the client app next to the email, under the same marketing consent;
 * 3. the client types their own birthday in the client app ("Mój dzień urodzin").
 */

const ANNA = 'anna.client@example.com';
const TOKEN = 'ExponentPushToken[AnnaPhone0000001]';

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let reminders: RebookReminderService;

beforeAll(async () => {
  ctx = await createTestApp();
  reminders = ctx.app.get(RebookReminderService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
});

async function settings(fields: Record<string, unknown>, status = 200) {
  const current = await ctx.http().get(base).set(owner.auth).expect(200);
  return ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: current.body.version, ...fields })
    .expect(status);
}

/** A salon card with the marketing consent (or its refusal, or none). */
async function card(
  birthday: string | null,
  options: { email?: string | null; consent?: boolean | null; organizationId?: string } = {},
) {
  const { email = ANNA, consent = true, organizationId = orgId } = options;
  return ctx.prisma.customer.create({
    data: {
      organizationId,
      name: 'Anna Kowalska',
      phone: '+48600100200',
      email,
      birthday,
      ...(consent === null
        ? {}
        : { consents: { create: { type: 'marketing', granted: consent, version: 'v1' } } }),
    },
  });
}

async function signIn(email = ANNA): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  ctx.mail.clear();
  return { Authorization: `Bearer ${res.body.token}` };
}

async function phone(auth: { Authorization: string }, locale = 'ru', token = TOKEN) {
  await ctx
    .http()
    .post('/v1/client/push-devices')
    .set(auth)
    .send({ token, platform: 'ios', locale })
    .expect(204);
}

const at = (date: string, hour: number, tz: string) =>
  new Date(zonedToInstant(date, hour * 60, tz));

/** Runs the job and the email queue at this moment; returns how many gifts were queued. */
async function runAt(now: Date): Promise<number> {
  const queued = await reminders.run(now);
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(now);
    await ctx.app.get(OutboxService).drain();
  } finally {
    vi.useRealTimers();
  }
  return queued;
}

const gifts = () =>
  ctx.prisma.notificationOutbox.findMany({
    where: { type: 'customer_birthday' },
    orderBy: { id: 'asc' },
  });

describe('when to send: the setting', () => {
  it('is "never chosen" at first, takes 7 or 0 and nothing else; only the salon’s managers set it', async () => {
    const fresh = (await ctx.http().get(base).set(owner.auth).expect(200)).body;
    expect(fresh).toMatchObject({ birthdayEnabled: false, birthdaySendDaysBefore: null });
    const saved = await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    expect(saved.body).toMatchObject({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    expect((await settings({ birthdaySendDaysBefore: 0 })).body.birthdaySendDaysBefore).toBe(0);
    for (const bad of [3, 14, -7, '7', null]) await settings({ birthdaySendDaysBefore: bad }, 400);
    // An older salon app switches the gift on without the new field: on the birthday, as before.
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { birthdaySendDaysBefore: null, birthdayEnabled: false },
    });
    expect((await settings({ birthdayEnabled: true })).body.birthdaySendDaysBefore).toBeNull();

    const stranger = await signUp(ctx, 'stranger@example.com');
    const version = (await ctx.http().get(base).set(owner.auth)).body.version;
    await ctx
      .http()
      .patch(base)
      .set(stranger.auth)
      .send({ version, birthdaySendDaysBefore: 7 })
      .expect(404);
    await ctx.http().patch(base).send({ version, birthdaySendDaysBefore: 7 }).expect(401);
    expect(
      (await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }))
        .birthdaySendDaysBefore,
    ).toBeNull();
  });

  it('names the birthdays a day greets', () => {
    expect(birthdaysToGreet('2027-01-03', null)).toEqual(['2027-01-03']);
    expect(birthdaysToGreet('2027-01-03', 0)).toEqual(['2027-01-03']);
    expect(birthdaysToGreet('2026-12-27', 7)).toEqual(['2027-01-03', '2026-12-27']);
    expect(birthdaysToGreet('2027-02-22', 7)).toEqual(['2027-03-01', '2027-02-22']);
  });

  it('the preview of the salon follows the setting', async () => {
    await settings({ birthdayEnabled: true, birthdayDiscountPercent: 15 });
    const preview = async () =>
      (
        await ctx
          .http()
          .post(`${base}/notification-preview`)
          .set(owner.auth)
          .send({ kind: 'birthday' })
          .expect(200)
      ).body as { subject: string; text: string };
    expect((await preview()).subject).toBe('Barber Centrum: Wszystkiego najlepszego!');
    await settings({ birthdaySendDaysBefore: 7, birthdayValidityDays: 14 });
    const early = await preview();
    expect(early.subject).toBe('Barber Centrum: Zbliżają się Twoje urodziny!');
    expect(early.text).toContain('15%');
    // The birthday of the example is 7 days ahead; the coupon works 14 days from it.
    const until = addDays(localToday(Date.now(), 'Europe/Warsaw'), 7 + 14 - 1);
    expect(early.text).toContain(
      `Ważny do: ${new Date(until).toLocaleDateString('pl', { dateStyle: 'long', timeZone: 'UTC' })}`,
    );
  });
});

describe.each([
  { tz: 'Pacific/Auckland', where: 'far east of UTC' },
  { tz: 'America/Los_Angeles', where: 'far west of UTC' },
  { tz: 'Europe/Warsaw', where: 'the salon’s usual zone' },
])('the sending day in $tz ($where)', ({ tz }) => {
  it('on the birthday: the salon’s morning of that day, not the UTC day', async () => {
    await settings({ birthdayEnabled: true, birthdayValidityDays: 14, timezone: tz });
    await card('01-03');
    expect(await runAt(at('2027-01-02', 10, tz))).toBe(0);
    expect(await runAt(at('2026-12-27', 10, tz))).toBe(0);
    expect(await runAt(at('2027-01-03', 8, tz))).toBe(0);
    expect(await runAt(at('2027-01-03', 12, tz))).toBe(0);
    expect(await runAt(at('2027-01-03', 9, tz))).toBe(1);
    expect(await runAt(at('2027-01-03', 11, tz))).toBe(0);
    const [gift] = await gifts();
    expect(gift).toMatchObject({
      status: 'sent',
      payload: { date: '2027-01-03', birthday: '2027-01-03' },
    });
    expect(gift!.dedupeKey.endsWith(':2027')).toBe(true);
    const coupon = await ctx.prisma.loyaltyCoupon.findFirstOrThrow();
    expect(coupon.expiresAt).toEqual(at('2027-01-17', 0, tz));
    const mail = ctx.mail.lastTo(ANNA)!;
    expect(mail.subject).toBe('Barber Centrum: Wszystkiego najlepszego!');
    expect(mail.text).toContain('Ważny do: 16 stycznia 2027');
  });

  it('7 days before: birthday 3 January → 27 December of the year before; validity from the birthday', async () => {
    await settings({
      birthdayEnabled: true,
      birthdaySendDaysBefore: 7,
      birthdayValidityDays: 14,
      birthdayDiscountPercent: 15,
      timezone: tz,
    });
    await card('01-03');
    expect(await runAt(at('2026-12-26', 10, tz))).toBe(0);
    expect(await runAt(at('2026-12-27', 8, tz))).toBe(0);
    expect(await runAt(at('2026-12-27', 12, tz))).toBe(0);
    expect(await runAt(at('2026-12-27', 9, tz))).toBe(1);
    expect(await runAt(at('2026-12-27', 10, tz))).toBe(0);
    const [gift] = await gifts();
    expect(gift).toMatchObject({
      status: 'sent',
      payload: { date: '2026-12-27', birthday: '2027-01-03' },
    });
    // The gift of the 2027 birthday, though it goes in 2026.
    expect(gift!.dedupeKey.endsWith(':2027')).toBe(true);
    // Usable from the sending day until 14 days from the birthday.
    const coupon = await ctx.prisma.loyaltyCoupon.findFirstOrThrow();
    expect(coupon).toMatchObject({ status: 'active', discountPercent: 15 });
    expect(coupon.expiresAt).toEqual(at('2027-01-17', 0, tz));
    const mail = ctx.mail.lastTo(ANNA)!;
    expect(mail.subject).toBe('Barber Centrum: Zbliżają się Twoje urodziny!');
    expect(mail.text).toContain(coupon.code);
    expect(mail.text).toContain('Ważny do: 16 stycznia 2027');
    expect(mail.text).not.toContain('Wszystkiego najlepszego');

    // Nothing more that year: not on the days between, not on the birthday, not a week after.
    ctx.mail.clear();
    for (const date of ['2026-12-28', '2027-01-02', '2027-01-03', '2027-01-10'])
      expect(await runAt(at(date, 10, tz))).toBe(0);
    expect(ctx.mail.allTo(ANNA)).toEqual([]);
    expect(await ctx.prisma.loyaltyCoupon.count()).toBe(1);
    // The next one a year later.
    expect(await runAt(at('2027-12-26', 10, tz))).toBe(0);
    expect(await runAt(at('2027-12-27', 10, tz))).toBe(1);
    expect((await gifts()).map((g) => g.dedupeKey.slice(-4))).toEqual(['2027', '2028']);
  });
});

describe('one gift a year, whatever the setting becomes', () => {
  const TZ = 'Europe/Warsaw';
  const on = (date: string) => runAt(at(date, 10, TZ));

  it('"7 days before" → "on the birthday" after the gift went: no second gift on the birthday', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    await card('06-15');
    expect(await on('2027-06-08')).toBe(1);
    await settings({ birthdaySendDaysBefore: 0 });
    expect(await on('2027-06-15')).toBe(0);
    await settings({ birthdaySendDaysBefore: 7 });
    expect(await on('2027-06-15')).toBe(0);
    expect(await ctx.prisma.loyaltyCoupon.count()).toBe(1);
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
  });

  it('"on the birthday" → "7 days before" after the gift went: the next one a week before the next birthday', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 0 });
    await card('06-15');
    expect(await on('2027-06-15')).toBe(1);
    await settings({ birthdaySendDaysBefore: 7 });
    for (const date of ['2027-06-16', '2027-06-22', '2028-06-07']) expect(await on(date)).toBe(0);
    expect(await on('2028-06-08')).toBe(1);
    expect(await on('2028-06-15')).toBe(0);
    expect(await ctx.prisma.loyaltyCoupon.count()).toBe(2);
  });

  it('"on the birthday" → "7 days before" inside the last week: the gift still goes on the birthday', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 0 });
    await card('06-15');
    expect(await on('2027-06-08')).toBe(0);
    await settings({ birthdaySendDaysBefore: 7 });
    for (const date of ['2027-06-11', '2027-06-14']) expect(await on(date)).toBe(0);
    expect(await on('2027-06-15')).toBe(1);
    expect(await on('2027-06-15')).toBe(0);
  });

  it('the gift switched on when the "7 days before" day has passed: on the birthday itself, with the birthday’s words', async () => {
    await card('06-15');
    expect(await on('2027-06-08')).toBe(0);
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 7, birthdayValidityDays: 10 });
    for (const date of ['2027-06-12', '2027-06-14']) expect(await on(date)).toBe(0);
    expect(await on('2027-06-15')).toBe(1);
    expect(await gifts()).toMatchObject([
      { status: 'sent', payload: { date: '2027-06-15', birthday: '2027-06-15' } },
    ]);
    expect(ctx.mail.lastTo(ANNA)!.subject).toBe('Barber Centrum: Wszystkiego najlepszego!');
    expect((await ctx.prisma.loyaltyCoupon.findFirstOrThrow()).expiresAt).toEqual(
      at('2027-06-25', 0, TZ),
    );
    // And a week before the next birthday.
    expect(await on('2028-06-08')).toBe(1);
  });

  it('the gift switched off and on again in the same year: no second gift', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    await card('06-15');
    expect(await on('2027-06-08')).toBe(1);
    await settings({ birthdayEnabled: false });
    expect(await on('2027-06-15')).toBe(0);
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 0 });
    expect(await on('2027-06-15')).toBe(0);
  });

  it('a date changed after the gift went: nothing more this year, also across the turn of the year', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    const anna = await card('06-15');
    expect(await on('2027-06-08')).toBe(1);
    await ctx.prisma.customer.update({ where: { id: anna.id }, data: { birthday: '09-01' } });
    expect(await on('2027-08-25')).toBe(0);
    expect(await on('2027-09-01')).toBe(0);
    // Moved into January: the 2028 birthday is another year's key, but only 7 months later.
    await ctx.prisma.customer.update({ where: { id: anna.id }, data: { birthday: '01-05' } });
    expect(await on('2027-12-29')).toBe(0);
    expect(await on('2028-01-05')).toBe(0);
    // A year and a half after the first gift it is time again.
    expect(await on('2028-12-29')).toBe(1);
    expect(await ctx.prisma.loyaltyCoupon.count()).toBe(2);

    // 20 December → 5 January, on the birthday itself: 16 days apart, two different years.
    await ctx.prisma.customer.update({ where: { id: anna.id }, data: { birthday: null } });
    const jan = await card('12-20', { email: 'jan@example.com' });
    await settings({ birthdaySendDaysBefore: 0 });
    expect(await on('2029-12-20')).toBe(1);
    await ctx.prisma.customer.update({ where: { id: jan.id }, data: { birthday: '01-05' } });
    expect(await on('2030-01-05')).toBe(0);
    expect(await on('2031-01-05')).toBe(1);
  });

  it('29 February: the early gift goes on 21 February in a common year and 22 February in a leap year', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 7, birthdayValidityDays: 5 });
    await card('02-29');
    expect(await on('2027-02-21')).toBe(1);
    expect(await on('2027-02-22')).toBe(0);
    expect(await gifts()).toMatchObject([
      { payload: { date: '2027-02-21', birthday: '2027-02-28' } },
    ]);
    expect((await ctx.prisma.loyaltyCoupon.findFirstOrThrow()).expiresAt).toEqual(
      at('2027-03-05', 0, TZ),
    );
    for (const date of ['2027-02-28', '2027-03-01']) expect(await on(date)).toBe(0);
    // A leap year: 29 February itself, so 22 February.
    expect(await on('2028-02-21')).toBe(0);
    expect(await on('2028-02-22')).toBe(1);
    expect((await gifts())[1]).toMatchObject({
      payload: { date: '2028-02-22', birthday: '2028-02-29' },
    });
    expect(await on('2028-02-29')).toBe(0);
    expect(await on('2028-03-01')).toBe(0);
  });
});

describe('push next to the email', () => {
  const TZ = 'Europe/Warsaw';
  const on = (date: string) => runAt(at(date, 10, TZ));
  const pushes = () => ctx.clientPush.sent;

  it('goes to the client’s phones with the email, once, in the phone’s language', async () => {
    await settings({
      birthdayEnabled: true,
      birthdaySendDaysBefore: 7,
      birthdayDiscountPercent: 15,
      birthdayValidityDays: 14,
    });
    await card('01-10');
    const auth = await signIn();
    await phone(auth, 'ru');
    await phone(auth, 'tr', 'ExponentPushToken[AnnaTablet000001]');
    expect(await on('2027-01-03')).toBe(1);
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
    expect(pushes()).toEqual([
      {
        to: TOKEN,
        title: 'Barber Centrum',
        body: 'Скоро ваш день рождения! Дарим скидку 15% на визит до 23 января.',
        data: { type: 'birthday_gift', organizationId: orgId },
      },
      {
        to: 'ExponentPushToken[AnnaTablet000001]',
        title: 'Barber Centrum',
        body: 'Doğum gününüz yaklaşıyor! Randevunuzda %15 indirim hediyemiz, 23 Ocak tarihine kadar.',
        data: { type: 'birthday_gift', organizationId: orgId },
      },
    ]);
    expect((await gifts())[0]!.pushedAt).not.toBeNull();
    // The coupon the push speaks of is the client's, in "Moje bonusy".
    const loyalty = await ctx.http().get('/v1/client/loyalty').set(auth).expect(200);
    expect(JSON.stringify(loyalty.body)).toContain(
      (await ctx.prisma.loyaltyCoupon.findFirstOrThrow()).code,
    );
    expect(await on('2027-01-10')).toBe(0);
    expect(pushes()).toHaveLength(2);
  });

  it('on the birthday the push greets; every client language has its words', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 0, birthdayValidityDays: 7 });
    await card('01-10');
    await phone(await signIn(), 'pl');
    expect(await on('2027-01-10')).toBe(1);
    expect(pushes()).toMatchObject([
      { body: 'Wszystkiego najlepszego! Dajemy 10% zniżki na wizytę do 16 stycznia.' },
    ]);
    const gift = {
      timeZone: 'Europe/Warsaw',
      salonName: 'Barber',
      percent: 20,
      validThrough: '2027-03-05',
    };
    const texts = (
      [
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
        'lv',
        'et',
        'cs',
        'sk',
        'nl',
        'ro',
        'bg',
        'hr',
        'sl',
        'da',
        'sv',
        'fi',
        'el',
        'hu',
      ] as const
    ).flatMap((locale) =>
      [true, false].map((early) => birthdayGiftPushText(locale, { ...gift, early }).body),
    );
    expect(new Set(texts).size).toBe(52);
    for (const text of texts) expect(text).toMatch(/20/);
    expect(birthdayGiftPushText('en', { ...gift, early: true })).toEqual({
      title: 'Barber',
      body: 'Your birthday is coming up! Here is 20% off a visit, valid through 5 March.',
    });
    expect(birthdayGiftPushText('uk', { ...gift, early: false }).body).toBe(
      'З днем народження! Даруємо знижку 20% на візит до 5 березня.',
    );
    expect(birthdayGiftPushText('sq', { ...gift, early: true }).body).toBe(
      'Ditëlindja juaj po afron! Ju dhurojmë 20% zbritje për një vizitë, deri më 5 mars.',
    );
  });

  it('needs the card’s marketing consent, as the email does: none, refused or withdrawn → neither', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 0 });
    await phone(await signIn(), 'pl');
    const never = await card('01-10', { consent: null });
    expect(await on('2027-01-10')).toBe(0);
    await ctx.prisma.consentRecord.create({
      data: { customerId: never.id, type: 'marketing', version: 'v1', granted: false },
    });
    expect(await on('2027-01-10')).toBe(0);
    expect(pushes()).toEqual([]);
    expect(ctx.mail.allTo(ANNA)).toEqual([]);

    // Granted, queued — and withdrawn before the queue sends it.
    await ctx.prisma.consentRecord.create({
      data: { customerId: never.id, type: 'marketing', version: 'v2', granted: true },
    });
    const morning = at('2027-01-10', 10, TZ);
    expect(await reminders.run(morning)).toBe(1);
    await ctx.prisma.consentRecord.create({
      data: { customerId: never.id, type: 'marketing', version: 'v3', granted: false },
    });
    expect(await runAt(morning)).toBe(0);
    expect(await gifts()).toMatchObject([{ status: 'skipped', pushedAt: null }]);
    expect(pushes()).toEqual([]);
    expect(ctx.mail.allTo(ANNA)).toEqual([]);
    expect(await ctx.prisma.loyaltyCoupon.count()).toBe(0);
  });

  it('the consent of another salon’s card does not count; a card without an email has no app to push to', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 0 });
    await phone(await signIn(), 'pl');
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    await card('01-10', { organizationId: other.orgId, consent: true });
    await card('01-10', { consent: false });
    await card('01-10', { email: null, consent: true });
    expect(await on('2027-01-10')).toBe(0);
    expect(pushes()).toEqual([]);
  });

  it('an erased (anonymized) client gets nothing; a client without the app gets the email only', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    const erased = await card('01-10');
    await phone(await signIn(), 'pl');
    await ctx.prisma.customer.update({
      where: { id: erased.id },
      data: { anonymizedAt: new Date() },
    });
    await card('01-10', { email: 'jan@example.com' });
    expect(await on('2027-01-03')).toBe(1);
    expect(pushes()).toEqual([]);
    expect(ctx.mail.allTo(ANNA)).toEqual([]);
    expect(ctx.mail.allTo('jan@example.com')).toHaveLength(1);
  });

  it('a push that fails does not hold the email back, and a retried email does not push again', async () => {
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 0 });
    await card('01-10');
    await phone(await signIn(), 'pl');
    ctx.clientPush.failing = true;
    try {
      expect(await on('2027-01-10')).toBe(1);
    } finally {
      ctx.clientPush.failing = false;
    }
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
    expect(await gifts()).toMatchObject([{ status: 'sent' }]);
    await ctx.prisma.notificationOutbox.updateMany({
      where: { type: 'customer_birthday' },
      data: { status: 'pending' },
    });
    expect(await on('2027-01-10')).toBe(0);
    expect(pushes()).toEqual([]);
    // The retry keeps the same coupon.
    expect(await ctx.prisma.loyaltyCoupon.count()).toBe(1);
  });
});

describe('"Mój dzień urodzin": the client’s own birthday', () => {
  const me = (auth: { Authorization: string }) => ctx.http().get('/v1/client/me').set(auth);
  const setBirthday = (auth: { Authorization: string } | null, birthday: unknown, status = 200) => {
    const request = ctx.http().patch('/v1/client/me');
    if (auth) void request.set(auth);
    return request.send({ birthday }).expect(status);
  };
  const birthdayOf = async (id: string) =>
    (await ctx.prisma.customer.findUniqueOrThrow({ where: { id } })).birthday;

  it('day and month only: validated, signed-in clients only', async () => {
    const auth = await signIn();
    expect((await me(auth).expect(200)).body).toMatchObject({ email: ANNA, birthday: null });
    for (const bad of ['13-01', '00-10', '02-30', '04-31', '1-5', '1990-01-10', '10.01', '', 5])
      await setBirthday(auth, bad, 400);
    await setBirthday(null, '01-10', 401);
    await ctx
      .http()
      .patch('/v1/client/me')
      .set({ Authorization: 'Bearer nope' })
      .send({ birthday: '01-10' })
      .expect(401);
    expect((await me(auth)).body.birthday).toBeNull();
    expect((await setBirthday(auth, '02-29')).body).toMatchObject({ birthday: '02-29' });
    expect((await setBirthday(auth, '01-10')).body.birthday).toBe('01-10');
    // The other settings stay as they were, and the other fields still save on their own.
    const lang = await ctx.http().patch('/v1/client/me').set(auth).send({ locale: 'en' });
    expect(lang.body).toMatchObject({ locale: 'en', birthday: '01-10', receiveVisitSummary: true });
    expect((await setBirthday(auth, null)).body.birthday).toBeNull();
    await ctx.http().patch('/v1/client/me').set(auth).send({}).expect(400);
    const exported = await ctx.http().get('/v1/client/export').set(auth).expect(200);
    expect(exported.body.person.birthday).toBeNull();
  });

  it('goes to all my salon cards — not to other people’s, not to erased ones', async () => {
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    const third = await createOrgWithLocation(ctx, owner, 'Third');
    const mine = await card(null, { consent: null });
    const mineToo = await card('03-03', { organizationId: other.orgId });
    const erased = await ctx.prisma.customer.create({
      data: {
        organizationId: third.orgId,
        name: 'Deleted',
        phone: '+48000000000',
        email: ANNA,
        anonymizedAt: new Date(),
      },
    });
    const jan = await card('05-05', { email: 'jan@example.com' });
    const noEmail = await card(null, { email: null });
    const auth = await signIn();
    const before = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: mine.id } });
    await setBirthday(auth, '01-10');
    expect(await birthdayOf(mine.id)).toBe('01-10');
    expect(await birthdayOf(mineToo.id)).toBe('01-10');
    expect(await birthdayOf(erased.id)).toBeNull();
    expect(await birthdayOf(jan.id)).toBe('05-05');
    expect(await birthdayOf(noEmail.id)).toBeNull();
    // The salon sees it on its card, and a form it opened earlier must reload.
    const after = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: mine.id } });
    expect(after.version).toBe(before.version + 1);
    expect(after.updatedAt).toEqual(before.updatedAt);
    const salonCard = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/customers/${mine.id}`)
      .set(owner.auth)
      .expect(200);
    expect(salonCard.body.birthday).toBe('01-10');
    const exported = await ctx.http().get('/v1/client/export').set(auth).expect(200);
    expect(exported.body.person.birthday).toBe('01-10');
    // Removing it clears the cards too.
    await setBirthday(auth, null);
    expect(await birthdayOf(mine.id)).toBeNull();
    expect(await birthdayOf(mineToo.id)).toBeNull();
    expect(await birthdayOf(jan.id)).toBe('05-05');
  });

  it('the latest change of a card wins: the salon after the client, the client after the salon', async () => {
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    const mine = await card('03-03');
    const mineToo = await card(null, { organizationId: other.orgId });
    const auth = await signIn();
    const path = `/v1/organizations/${orgId}/customers/${mine.id}`;
    const opened = (await ctx.http().get(path).set(owner.auth).expect(200)).body;
    await setBirthday(auth, '01-10');
    // The salon's form was opened before the client's change.
    await ctx
      .http()
      .patch(path)
      .set(owner.auth)
      .send({ version: opened.version, birthday: '04-04' })
      .expect(409);
    expect(await birthdayOf(mine.id)).toBe('01-10');
    // The salon changes its own card afterwards: its card only.
    await ctx
      .http()
      .patch(path)
      .set(owner.auth)
      .send({ version: opened.version + 1, birthday: '04-04' })
      .expect(200);
    expect(await birthdayOf(mine.id)).toBe('04-04');
    expect(await birthdayOf(mineToo.id)).toBe('01-10');
    expect((await me(auth)).body.birthday).toBe('01-10');
    // The client saves again (even the same date): all cards follow.
    await setBirthday(auth, '01-10');
    expect(await birthdayOf(mine.id)).toBe('01-10');
    // And the salon may remove it from its card.
    const current = (await ctx.http().get(path).set(owner.auth)).body;
    await ctx
      .http()
      .patch(path)
      .set(owner.auth)
      .send({ version: current.version, birthday: null })
      .expect(200);
    expect(await birthdayOf(mine.id)).toBeNull();
    expect(await birthdayOf(mineToo.id)).toBe('01-10');
  });

  describe('new cards', () => {
    let serviceId: string;
    let staffId: string;

    beforeEach(async () => {
      serviceId = (
        await ctx
          .http()
          .post(`${base}/services`)
          .set(owner.auth)
          .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
          .expect(201)
      ).body.id;
      staffId = (
        await ctx
          .http()
          .post(`${base}/staff`)
          .set(owner.auth)
          .send({ displayName: 'Kasia', serviceIds: [serviceId] })
          .expect(201)
      ).body.id;
      await ctx
        .http()
        .put(`${base}/staff/${staffId}/working-hours`)
        .set(owner.auth)
        .send({
          days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            intervals: [{ start: '09:00', end: '18:00' }],
          })),
        })
        .expect(200);
      await settings({ onlineBookingEnabled: true, ...LEGAL_TEXTS });
    });

    async function book(email: string, hour: number) {
      const day = addDays(localToday(Date.now(), 'Europe/Warsaw'), 3);
      const h = await ctx
        .http()
        .post(`/v1/public/locations/${slug}/holds`)
        .send({ serviceId, staffId, start: at(day, hour, 'Europe/Warsaw').toISOString() })
        .expect(201);
      await ctx
        .http()
        .post(`/v1/public/holds/${h.body.holdId}/code`)
        .send({
          holdToken: h.body.holdToken,
          name: 'Anna Kowalska',
          phone: '+48 600 100 200',
          email,
          locale: 'pl',
          acceptTerms: true,
          marketingConsent: true,
        })
        .expect(202);
      const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
      await ctx
        .http()
        .post(`/v1/public/holds/${h.body.holdId}/confirm`)
        .send({ holdToken: h.body.holdToken, code })
        .expect(200);
      return ctx.prisma.customer.findFirstOrThrow({ where: { organizationId: orgId, email } });
    }

    it('my first booking in a salon creates the card with my birthday; a card the salon types does not learn it', async () => {
      const auth = await signIn();
      await setBirthday(auth, '01-10');
      // The salon types a client with this address: the address alone proves nothing.
      const other = await createOrgWithLocation(ctx, owner, 'Other');
      const typed = await ctx
        .http()
        .post(`/v1/organizations/${other.orgId}/customers`)
        .set(owner.auth)
        .send({ name: 'Anna', phone: '+48600100200', email: ANNA })
        .expect(201);
      expect(typed.body.birthday).toBeNull();
      // The booking confirmed with the code sent to that address.
      expect((await book(ANNA, 10)).birthday).toBe('01-10');
      // Someone without a birthday in the app: an empty card, as before.
      expect((await book('jan@example.com', 12)).birthday).toBeNull();
      // Saving once more reaches the card the salon typed, too.
      await setBirthday(auth, '01-10');
      expect(await birthdayOf(typed.body.id)).toBe('01-10');
    });

    it('a booking does not rewrite the birthday of a card that exists', async () => {
      const mine = await card('04-04', { consent: null });
      const auth = await signIn();
      await setBirthday(auth, '01-10');
      const path = `/v1/organizations/${orgId}/customers/${mine.id}`;
      const current = (await ctx.http().get(path).set(owner.auth)).body;
      await ctx
        .http()
        .patch(path)
        .set(owner.auth)
        .send({ version: current.version, birthday: '04-04' })
        .expect(200);
      expect((await book(ANNA, 10)).birthday).toBe('04-04');
    });
  });

  it('a date typed by the client gets the gift — once: changing it after the gift gives no second one', async () => {
    const TZ = 'Europe/Warsaw';
    await settings({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    await card(null);
    const auth = await signIn();
    await phone(auth, 'pl');
    // Typed three days before the birthday: the "7 days before" day has passed → on the birthday.
    await setBirthday(auth, '06-15');
    expect(await runAt(at('2027-06-12', 10, TZ))).toBe(0);
    expect(await runAt(at('2027-06-15', 10, TZ))).toBe(1);
    expect(ctx.clientPush.sent).toHaveLength(1);
    await setBirthday(auth, '07-20');
    expect(await runAt(at('2027-07-13', 10, TZ))).toBe(0);
    expect(await runAt(at('2027-07-20', 10, TZ))).toBe(0);
    await setBirthday(auth, null);
    await setBirthday(auth, '08-01');
    expect(await runAt(at('2027-07-25', 10, TZ))).toBe(0);
    expect(await runAt(at('2027-08-01', 10, TZ))).toBe(0);
    expect(ctx.clientPush.sent).toHaveLength(1);
    expect(await ctx.prisma.loyaltyCoupon.count()).toBe(1);
    // Next year, a week before the new date.
    expect(await runAt(at('2028-07-25', 10, TZ))).toBe(1);
  });
});
