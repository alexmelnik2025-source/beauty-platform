import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOCALES } from '../src/auth/auth.schemas';
import {
  formatPrice,
  formatWhen,
  renderAppointmentEmail,
  renderCalendarEvent,
  renderCodeEmail,
  renderCodeSms,
  renderPointsExpiringEmail,
  type NotificationKind,
} from '../src/booking/booking-templates';
import { stockCsv } from '../src/booking/stock-csv';
import { marketingEmail } from '../src/booking/marketing-templates';
import { notificationPreview, previewInput } from '../src/booking/notification-preview';
import { renderRebookEmail } from '../src/booking/rebook-reminder';
import {
  birthdayGiftPushText,
  referralRewardPushText,
  VISIT_SUMMARY_WORDS,
  visitSummaryPushText,
  voucherPaidPushText,
  waitlistOfferPushText,
} from '../src/client-push/client-push.texts';
import { renderClientCodeEmail } from '../src/client/client-templates';
import { formatMoney } from '../src/common/currency';
import type { Locale, Prisma } from '../src/generated/prisma/client';
import { bonusReceipt } from '../src/loyalty/bonus-mail';
import { outgoing } from '../src/mail/mail.service';
import { templates } from '../src/mail/templates';
import { addUsedProducts } from '../src/mail/used-products';
import { renderVisitChange } from '../src/mail/visit-change';
import type { PrismaService } from '../src/prisma/prisma.service';
import { payoutCsv } from '../src/reports/payout-csv';
import { productsCsv } from '../src/reports/products-csv';
import { stockHistoryCsv } from '../src/reports/stock-history-csv';
import { tillCsv } from '../src/reports/till-csv';
import { visitsCsv } from '../src/reports/visits-csv';
import { renderReviewRequestEmail } from '../src/reviews/review-request';
import { words as picksWords } from '../src/shop/master-picks-mail';
import { codeSubject, queueClientOrderMail, queueOrderMail } from '../src/shop/shipping-mail';
import { NO_SHOW_WORDS, renderNoShowRebook } from '../src/staff-alerts/no-show-offer';
import {
  ALERT_WORDS,
  MONTHLY_WORDS,
  ORDER_WORDS,
  SETTLEMENT_WORDS,
  VOUCHER_ORDER_WORDS,
} from '../src/staff-alerts/staff-alert-texts';
import { vouchersCsv, voucherUsesCsv } from '../src/vouchers/vouchers-csv';
import {
  renderWaitlistFreeEmail,
  renderWaitlistJoinedEmail,
  renderWaitlistOfferEmail,
} from '../src/waitlist/waitlist-templates';
import { createTestApp, LOCATION, resetState, signUp, type TestContext } from './helpers';

/** Owner 01.01.2027: every official language of the EU except Irish and Maltese. */
const NEW = [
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
] as const;

/** Words that Czech and Slovak share with Polish. */
const SAME_AS_POLISH = new Set(['cs products', 'sk products']);

const AT = new Date('2027-07-23T08:30:00Z');
const TZ = 'Europe/Warsaw';
const SALON = 'SALON-X';
const LINK = 'https://example.com/link';
const MARKS =
  /SALON-X|STREET-X|SERVICE-X|STAFF-X|CLIENT-X|PHONE-X|PRODUCT-X|REASON-X|TOKEN-X|CODE-X|123456|12:00–19:00|10:30|14:30|10:15|https:\/\/\S+/g;
const visit = {
  salonName: SALON,
  address: 'STREET-X',
  serviceName: 'SERVICE-X',
  staffName: 'STAFF-X',
  customerName: 'CLIENT-X',
  customerPhone: 'PHONE-X',
  products: ['PRODUCT-X'],
  reason: 'REASON-X',
  manageLink: `${LINK}/m`,
  calendarLink: `${LINK}/calendar.ics`,
};
const state = (hour: string) => ({
  start: `2027-07-23T${hour}:30:00.000Z`,
  end: `2027-07-23T${hour}:50:00.000Z`,
  staff: 'STAFF-X',
  service: 'SERVICE-X',
  staffId: 'a',
  serviceId: 'b',
});
const KINDS: NotificationKind[] = [
  'client_confirmation',
  'client_rescheduled',
  'client_cancelled',
  'client_reminder',
  'salon_new_booking',
  'salon_client_cancelled',
  'salon_client_rescheduled',
  'client_awaiting_approval',
  'salon_approval_needed',
];
const waiting = { salonName: SALON, serviceName: 'SERVICE-X', date: '2027-07-23', timeZone: TZ };

/** Every message with its own words, by name, as one string (subject, title, text, buttons). */
async function messages(locale: Locale): Promise<Record<string, string>> {
  const all: Record<string, unknown> = {};
  const details = {
    ...visit,
    when: formatWhen(AT, TZ, locale),
    price: formatPrice(8000, 'EUR', locale),
  };
  for (const kind of KINDS) {
    all[kind] = renderAppointmentEmail(kind, locale, details);
    all[`${kind} with buttons`] = renderAppointmentEmail(kind, locale, {
      ...details,
      reminderStart: AT.toISOString(),
    });
  }
  all.calendar = renderCalendarEvent(locale, details);
  all.code = renderCodeEmail(locale, '123456', SALON);
  all.sms = renderCodeSms(locale, '123456', SALON);
  all.expiring = renderPointsExpiringEmail(locale, {
    salonName: SALON,
    points: 2000,
    currency: 'EUR',
    expiresAt: AT,
    timeZone: TZ,
  });
  const offer = { percent: 15, code: 'CODE-X', validThrough: '2027-07-23', timeZone: TZ };
  all.birthday = marketingEmail(locale, SALON, LINK, LINK, offer);
  all.birthdaySoon = marketingEmail(locale, SALON, LINK, LINK, { ...offer, early: true });
  all.winback = marketingEmail(locale, SALON, LINK, LINK, null);
  all.rebook = renderRebookEmail(locale, {
    ...visit,
    salonText: null,
    lastVisit: AT,
    timeZone: TZ,
    bookLink: LINK,
    unsubscribeLink: LINK,
  });
  all.review = renderReviewRequestEmail(locale, { ...visit, link: LINK });
  all.receipt = bonusReceipt(locale, SALON, 2000, 3000, 'EUR');
  all.change = renderVisitChange(locale, state('06'), state('08'), TZ, LINK, details);
  for (const staffName of ['STAFF-X', null]) {
    const d = { ...waiting, staffName, window: staffName && '12:00–19:00' };
    all[`joined ${staffName}`] = renderWaitlistJoinedEmail(locale, d, LINK);
    all[`joined, held ${staffName}`] = renderWaitlistJoinedEmail(locale, d, LINK, 30);
    all[`free ${staffName}`] = renderWaitlistFreeEmail(locale, d, ['10:15', '14:30'], LINK);
    all[`offer ${staffName}`] = renderWaitlistOfferEmail(locale, d, '14:30', 30, LINK);
  }
  all.clientCode = renderClientCodeEmail(locale, '123456');
  for (const kind of ['verifyEmail', 'resetPassword'] as const) {
    const t = templates[kind][locale];
    all[kind] = [t.subject, t.text('CLIENT-X', LINK, 'TOKEN-X')];
  }
  all.noShow = renderNoShowRebook(locale, {
    name: 'CLIENT-X',
    timeZone: TZ,
    date: '2027-07-23',
    time: '14:30',
    service: 'SERVICE-X',
    salon: SALON,
    link: LINK,
  });
  const used = { to: '', subject: '', text: '' };
  await addUsedProducts(
    {
      appointment: {
        findUniqueOrThrow: () =>
          Promise.resolve({
            endAt: AT,
            customer: { locale, email: null },
            staff: { displayName: 'STAFF-X' },
            usedProducts: [{ product: { name: 'PRODUCT-X' } }],
          }),
      },
      person: { findUnique: () => Promise.resolve(null) },
      appointmentAccessToken: { create: () => Promise.resolve({}) },
    } as unknown as PrismaService,
    'https://example.com',
    'visit',
    used,
  );
  // The token in the link is random, and the page is in the reader's language.
  expect(used.text).toContain(`https://example.com/${locale}/m/`);
  all.used = leaves(used).map((text) => text.replaceAll(/\/\w\w\/m\/[\w-]+/g, '/m/t'));
  const summary = VISIT_SUMMARY_WORDS[locale];
  all.summary = [summary, summary.intro(SALON, 'SERVICE-X', 'STAFF-X')];
  all.summaryPush = visitSummaryPushText(locale, { salonName: SALON, products: ['PRODUCT-X'] });
  all.waitlistPush = waitlistOfferPushText(locale, { ...waiting, time: '14:30', minutes: 30 });
  for (const yes of [true, false]) {
    all[`gift ${yes}`] = birthdayGiftPushText(locale, { ...offer, salonName: SALON, early: yes });
    all[`voucher ${yes}`] = voucherPaidPushText(locale, {
      salonName: SALON,
      amountGrosze: 20000,
      currency: 'EUR',
      gift: yes,
    });
  }
  all.referral = referralRewardPushText(locale, {
    salonName: SALON,
    rewardGrosze: 2000,
    currency: 'EUR',
  });
  all.picks = picksWords[locale];
  all.orderCode = codeSubject(locale);
  const queued: unknown[] = [];
  const tx = {
    shopOrderMail: {
      create: ({ data }: { data: { subject: string; text: string } }) => {
        queued.push([data.subject, data.text]);
        return Promise.resolve();
      },
    },
  } as unknown as Prisma.TransactionClient;
  const salon = {
    email: 'x@example.com',
    defaultLocale: locale,
    name: SALON,
    organizationId: 'o',
    timezone: 'Europe/Warsaw',
  };
  const order = { id: 'o', email: 'c@example.com', locale, carrier: 'inpost', trackingNumber: '1' };
  for (const status of ['new', 'accepted', 'shipped', 'cancelled'] as const)
    for (const pickupAt of [null, AT])
      await queueOrderMail(tx, { ...order, status, pickupAt }, salon, LINK);
  await queueClientOrderMail(tx, order, [{ id: 'o', salon, statusUrl: LINK }]);
  all.orders = queued;
  return Object.fromEntries(
    Object.entries(all).map(([name, value]) => [name, leaves(value).join('\n')]),
  );
}

function leaves(value: unknown): string[] {
  if (value === undefined || value === null) return ['undefined'];
  if (typeof value === 'function') return [];
  if (typeof value === 'object') return Object.values(value).flatMap(leaves);
  return [String(value)];
}

// Danish and Finnish write the time with a dot: 10.30.
const marks = (text: string) =>
  [...new Set(text.replaceAll(/\b(\d\d)\.(\d\d)\b/g, '$1:$2').match(MARKS) ?? [])].sort();

describe('the twenty languages of 01.01.2027', () => {
  it.each(LOCALES)('%s: every message is complete and says the same as in Polish', async (l) => {
    const [theirs, polish] = [await messages(l), await messages('pl')];
    for (const [name, text] of Object.entries(theirs)) {
      const where = `${l} ${name}: ${text}`;
      expect.soft(marks(text), where).toEqual(marks(polish[name]!));
      expect.soft(text, where).not.toMatch(/undefined|\bnull\b|NaN|\[object|\{\w+\}|\$\{/);
      for (const line of text.split('\n')) {
        expect.soft(line, where).not.toMatch(/ {2}|\.\.| [.,]|\(\s*\)|^\s*:/);
      }
    }
  });

  it.each(NEW)('%s: nothing is left in Polish or English', async (l) => {
    const theirs = await messages(l);
    for (const other of ['pl', 'en'] as const) {
      const reference = await messages(other);
      for (const [name, text] of Object.entries(theirs))
        expect.soft(text, `${l} ${name}`).not.toBe(reference[name]);
    }
  });

  it.each(NEW)('%s: the staff alerts keep the placeholders of the Polish text', (l) => {
    const keys = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    // Languages where "N times" changes its word have {times} on top.
    const own = ALERT_WORDS[l].syncMailTimes ? ['{times}'] : [];
    for (const table of [
      ALERT_WORDS,
      MONTHLY_WORDS,
      SETTLEMENT_WORDS,
      ORDER_WORDS,
      VOUCHER_ORDER_WORDS,
      NO_SHOW_WORDS,
    ] as Record<Locale, object>[]) {
      const [theirs, polish] = [table[l], table.pl] as Record<string, unknown>[];
      for (const [key, text] of Object.entries(polish!)) {
        const mine = theirs![key];
        expect(mine, `${l} ${key}`).toMatch(/\S/);
        if (!SAME_AS_POLISH.has(`${l} ${key}`)) expect(mine, `${l} ${key}`).not.toBe(text);
        expect(new Set(keys(String(mine))), `${l} ${key}`).toEqual(
          new Set([...keys(String(text)), ...(key === 'syncMailText' ? own : [])]),
        );
      }
    }
  });

  // "SALON: title" is put together by the code for every language and stays.
  it('French has a space before every colon, question and exclamation mark', async () => {
    for (const [name, text] of Object.entries(await messages('fr')))
      for (const line of text.split('\n'))
        if (!line.startsWith('{'))
          expect.soft(line.replace(/SALON-X:/, ''), name).not.toMatch(/[^\s\u00a0][:?!](?=\s|$)/);
  });

  it.each(NEW)('%s: a booking code is one SMS, also with accents in a long salon name', (l) => {
    const sms = renderCodeSms(l, '123456', 'Žąsų ir gėlių grožio salonas „Ūla“ Vilniuje');
    expect(sms).toMatch(/^123456 - /);
    expect(sms).toContain('10');
    expect(sms.length).toBeLessThanOrEqual(70);
  });

  it('writes dates and money the way each country does', () => {
    const JULY =
      'liepos Juli juillet julio luglio julho jūlij juuli července júla juli iulie юли srpnja julij juli juli heinäkuuta Ιουλίου július'.split(
        ' ',
      );
    const times = NEW.map((l) => formatWhen(AT, TZ, l));
    expect(JULY).toHaveLength(NEW.length);
    for (const [i, word] of JULY.entries()) {
      expect(times[i]).toContain(word);
      expect(times[i]).toMatch(/10[:.]30/);
    }
    // A bare "pt" is Brazilian ("€ 1.234,50").
    expect(formatMoney(4500, 'EUR', 'pt')).toMatch(/^45,00\s€$/);
    for (const l of NEW) {
      expect(formatMoney(4500, 'EUR', l)).toMatch(l === 'nl' ? /^€\s45,00$/ : /^45,00\s(€|EUR)$/);
      expect(formatMoney(4500, 'PLN', l)).toMatch(/^45,00\szł$/);
    }
  });

  it.each(NEW)('%s: every preview in the salon settings works and the email is marked', (l) => {
    for (const kind of previewInput.shape.kind.options) {
      const mail = notificationPreview(
        {
          state: null,
          name: SALON,
          defaultLocale: l,
          addressLine: 'STREET-X',
          postalCode: '00-001',
          city: 'X',
          timezone: TZ,
          currency: 'EUR',
        },
        { kind },
      );
      expect(mail.subject + mail.text).not.toMatch(/undefined|\bnull\b|\{\w+\}/);
      const sent = outgoing({ to: 'x@example.com', lang: l, ...mail }, 'x@example.com');
      expect(sent.html).toContain(`<html lang="${l}">`);
    }
  });

  it.each(NEW)('%s: the files for the accountant have every column', (l) => {
    const files = (locale: (typeof NEW)[number] | 'pl') => [
      visitsCsv([], locale),
      tillCsv([], locale),
      payoutCsv([], locale),
      productsCsv([], locale, true),
      stockCsv([], locale),
      stockHistoryCsv([], locale),
      vouchersCsv([], locale),
      voucherUsesCsv([], locale),
    ];
    const polish = files('pl');
    for (const [i, csv] of files(l).entries()) {
      const header = csv.split('\r\n')[0]!.replace('\uFEFF', '').split(';');
      expect(header).toHaveLength(polish[i]!.split('\r\n')[0]!.split(';').length);
      for (const column of header) expect(column).toMatch(/\S/);
      expect(new Set(header).size).toBe(header.length);
      expect(csv).not.toBe(polish[i]);
    }
  });
});

describe('on the server', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetState(ctx);
  });

  it('the migration adds the languages to a table with data and keeps the old rows', async () => {
    const sql = ['20270101160000_six_more_locales', '20270101180000_more_eu_locales']
      .map((name) =>
        readFileSync(resolve(__dirname, `../prisma/migrations/${name}/migration.sql`), 'utf8'),
      )
      .join('\n')
      .replaceAll(/^--.*$/gm, '')
      .replaceAll('"locale"', 'old_locale."locale"');
    const db = ctx.prisma;
    await db.$executeRawUnsafe('DROP SCHEMA IF EXISTS old_locale CASCADE');
    try {
      await db.$executeRawUnsafe('CREATE SCHEMA old_locale');
      await db.$executeRawUnsafe(
        `CREATE TYPE old_locale."locale" AS ENUM ('pl', 'uk', 'ru', 'en', 'tr', 'sq')`,
      );
      await db.$executeRawUnsafe(
        `CREATE TABLE old_locale.person AS SELECT unnest(enum_range(NULL::old_locale."locale")) AS locale`,
      );
      const statements = sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      // Twice: a migration repeated after a failure must not stop on a value that is there.
      for (let run = 0; run < 2; run += 1) {
        await db.$transaction(statements.map((s) => db.$executeRawUnsafe(s)));
      }
      await db.$executeRawUnsafe(
        `INSERT INTO old_locale.person SELECT unnest(ARRAY['${NEW.join("','")}']::old_locale."locale"[])`,
      );
      const rows = await db.$queryRawUnsafe<{ locale: string }[]>(
        'SELECT locale::text AS locale FROM old_locale.person ORDER BY person.locale',
      );
      expect(rows.map((r) => r.locale)).toEqual([...LOCALES]);
    } finally {
      await db.$executeRawUnsafe('DROP SCHEMA IF EXISTS old_locale CASCADE');
    }
    const [live] = await db.$queryRawUnsafe<{ values: string[] }[]>(
      'SELECT enum_range(NULL::"locale")::text[] AS values',
    );
    expect(live!.values).toEqual([...LOCALES]);
  });

  it.each(NEW)('%s: account, salon, invitation and sign-in codes', async (l) => {
    const owner = await signUp(ctx, 'owner@example.com');
    const register = { email: 'new@example.com', password: 'long-enough-password', name: 'Ana' };
    await ctx
      .http()
      .post('/v1/auth/register')
      .send({ ...register, locale: l })
      .expect((r) => expect(r.status).toBeLessThan(300));
    expect(ctx.mail.lastTo(register.email)).toMatchObject({
      lang: l,
      subject: templates.verifyEmail[l].subject,
    });
    expect(ctx.mail.lastTo(register.email)!.text).toContain(`/${l}/`);

    const org = await ctx
      .http()
      .post('/v1/organizations')
      .set(owner.auth)
      .send({ name: SALON })
      .expect(201);
    const base = `/v1/organizations/${org.body.id}`;
    const location = await ctx
      .http()
      .post(`${base}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, defaultLocale: l })
      .expect(201);
    expect(location.body.defaultLocale).toBe(l);
    const staff = await ctx
      .http()
      .post(`${base}/locations/${location.body.id}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Ana', serviceIds: [] })
      .expect(201);
    expect(staff.body.languages).toEqual([l]);

    const phone = '+37060012345';
    await ctx
      .http()
      .post(`${base}/invitations`)
      .set(owner.auth)
      .send({
        email: 'ona@example.com',
        phone,
        role: 'staff',
        locationIds: [location.body.id],
        locale: l,
      })
      .expect(201);
    const invitation = ctx.mail.lastTo('ona@example.com')!;
    expect(invitation.lang).toBe(l);
    expect(invitation.text).toMatch(new RegExp(`/${l}/invite/\\S+`));
    for (const part of [SALON, phone, '7']) expect(invitation.text).toContain(part);
    expect(invitation.subject + invitation.text).not.toMatch(
      /undefined|\bnull\b|invites you|zaprasza/,
    );

    await ctx
      .http()
      .post('/v1/auth/code')
      .send({ email: 'ona@example.com', locale: l })
      .expect(202);
    const code = ctx.mail.lastTo('ona@example.com')!;
    expect(code.lang).toBe(l);
    expect(code.text).toMatch(/\d{6}\n\n.*10 /s);
    expect(code.subject).not.toBe('Sign-in code for the salon app');

    for (const file of [
      'customers/export.csv',
      `locations/${location.body.id}/reviews/export.csv`,
    ]) {
      const csv = await ctx.http().get(`${base}/${file}?lang=${l}`).set(owner.auth).expect(200);
      const polish = await ctx.http().get(`${base}/${file}?lang=pl`).set(owner.auth).expect(200);
      expect(csv.text).not.toBe(polish.text);
      expect(csv.text.split(';')).toHaveLength(polish.text.split(';').length);
    }
  });
});
