import { orderPushText } from '../src/shop/order-texts';
import { expect, it } from 'vitest';
import {
  appointmentPushText,
  birthdayGiftPushText,
  CLIENT_PUSH_TYPES,
  isAppointmentPushType,
  type OwnTextPushType,
  type PushText,
  referralRewardPushText,
  visitSummaryPushText,
  voucherPaidPushText,
  invibConsentPushText,
  searchAlertPushText,
  waitlistOfferPushText,
} from '../src/client-push/client-push.texts';
import { pushMessage } from '../src/push/push-texts';
import { firstName, fitList, PUSH_BODY_MAX, PUSH_TITLE_MAX, shorten } from '../src/push/push-fit';
import { NOTIFICATION_TYPES } from '../src/common/system.responses';

const locales = [
  'pl',
  'uk',
  'ru',
  'en',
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
] as const;
const visit = {
  startAt: new Date('2026-07-01T22:30:00Z'),
  timeZone: 'Europe/Warsaw',
  date: '2026-07-02',
  time: '00:30',
  minutes: 30,
  salonName: 'Studio',
  serviceName: 'Cut',
  customerName: 'Jan Nowak',
  phone: '+48123456789',
  reason: 'Private',
};
const data = {
  ...visit,
  visits: [visit],
  staffName: 'Anna',
  productName: 'Wax',
  monthly: {
    month: '2026-06',
    revenueGrosze: 123456,
    ownerEarningsGrosze: 100000,
    noShows: 2,
    currency: 'PLN',
  },
  statement: { month: '2026-06', visits: 2, payoutGrosze: 100000, currency: 'PLN' },
  order: { id: 'o', number: 'ABC', pickup: visit },
  voucherOrder: { id: 'v', number: 4821, amountGrosze: 20000, currency: 'PLN' },
};
const staff = (type: string, fields: object = data, locale: (typeof locales)[number] = 'pl') =>
  pushMessage(locale, { type, appointmentId: null, data: fields });
function check({ title, body }: { title: string; body: string }) {
  expect.soft(title).toMatch(/\S/);
  expect.soft(title.length).toBeLessThanOrEqual(PUSH_TITLE_MAX);
  expect.soft(body).toMatch(/\S/);
  expect.soft(body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
  expect.soft(title + body).not.toMatch(/Nowak|48123456789|Private|undefined/);
}
it.each(locales)('staff notifications in %s show only the first name of the client', (locale) => {
  for (const type of NOTIFICATION_TYPES) {
    const message = staff(type, data, locale);
    check(message);
    expect.soft(message.url).toMatch(new RegExp('^/' + locale + '/app/'));
    if (type.startsWith('appointment.') || type === 'visits.unclosed')
      expect.soft(message.body).toMatch(/00:30( ·)? Jan/);
  }
});
/** One sample per push with its own text: a new kind does not compile (or run) without one. */
const ownTexts: Record<OwnTextPushType, (locale: (typeof locales)[number]) => PushText> = {
  order_pickup_reminder: (locale) =>
    orderPushText(locale, { name: 'Studio', timezone: visit.timeZone }, '#ABC', visit.startAt),
  order_cancelled: (locale) =>
    orderPushText(locale, { name: 'Studio', timezone: visit.timeZone }, '#ABC', null),
  visit_summary: (locale) => visitSummaryPushText(locale, { ...visit, products: ['Wax'] }),
  waitlist_offer: (locale) => waitlistOfferPushText(locale, visit),
  birthday_gift: (locale) =>
    birthdayGiftPushText(locale, {
      timeZone: 'Europe/Warsaw',
      salonName: 'Studio',
      percent: 15,
      validThrough: '2026-07-23',
      early: true,
    }),
  referral_reward: (locale) =>
    referralRewardPushText(locale, { salonName: 'Studio', rewardGrosze: 2000, currency: 'PLN' }),
  invib_consent: (locale) =>
    invibConsentPushText(locale, { staffName: 'Nazar', salonName: 'Studio' }),
  search_alert: (locale) =>
    searchAlertPushText(locale, {
      salonName: 'Studio',
      serviceName: 'Haircut',
      staffName: 'Nazar',
      date: '2026-07-23',
      time: '00:30',
      timeZone: 'Europe/Warsaw',
    }),
  voucher_paid: (locale) =>
    voucherPaidPushText(locale, {
      salonName: 'Studio',
      amountGrosze: 20000,
      currency: 'PLN',
      gift: true,
    }),
};
it.each(locales)('client notifications in %s use salon time and fit the lock screen', (locale) => {
  for (const type of CLIENT_PUSH_TYPES) {
    const message = isAppointmentPushType(type)
      ? appointmentPushText(type, locale, visit)
      : ownTexts[type](locale);
    check(message);
    // The summary of a past visit, the birthday gift, the referral reward and a paid voucher have no visit.
    if (type === 'order_cancelled') expect.soft(message.body).toContain('#ABC');
    else if (
      ![
        'visit_summary',
        'birthday_gift',
        'referral_reward',
        'voucher_paid',
        'invib_consent',
      ].includes(type)
    )
      expect.soft(message.body).toMatch(/00[:.]30|12:30 (AM|p\.d\.|π\.μ\.)/i);
  }
});
const long = 'Superlongproduct'.repeat(8);
it('shortens long names and keeps the deadlines', () => {
  const input = { ...visit, serviceName: long, products: [long] };
  for (const message of [
    staff('appointment.booked', input),
    staff('summary.morning', input),
    appointmentPushText('client_confirmation', 'pl', input),
    waitlistOfferPushText('pl', input),
    visitSummaryPushText('pl', input),
  ]) {
    check(message);
    expect.soft(message.body).toMatch(/Superlong\w*…/);
  }
  expect.soft(waitlistOfferPushText('pl', input).body).toContain('30 min');
  expect.soft(visitSummaryPushText('pl', input).body).toContain('Odbierz w salonie');
});
it('limits stock and settlement titles even for a single long word', () => {
  for (const locale of locales) {
    for (const message of [
      staff('shop.low_stock', { productName: long }, locale),
      staff(
        'settlement.reminder',
        { ...data, staffName: long, shift: { kind: 'manager' } },
        locale,
      ),
    ]) {
      check(message);
      expect.soft(message.title).toMatch(/Superlong\w*…/);
    }
  }
});
it('keeps whole amounts in long monthly summaries', () => {
  const message = staff(
    'summary.monthly',
    {
      monthly: {
        ...data.monthly,
        revenueGrosze: 123456789012345,
        ownerEarningsGrosze: 123456789012345,
      },
    },
    'uk',
  );
  check(message);
  expect.soft(message.body).toMatch(/45\s*(PLN|zł)/);
});
it('falls back to Polish consistently for an unsupported language', () => {
  const other = 'xx' as 'pl';
  for (const type of ['appointment.created', 'shop.order_new'])
    expect.soft(staff(type, data, other)).toEqual(staff(type));
  expect
    .soft(appointmentPushText('client_changed', other, visit))
    .toEqual(appointmentPushText('client_changed', 'pl', visit));
  expect.soft(waitlistOfferPushText(other, visit)).toEqual(waitlistOfferPushText('pl', visit));
});
it('gives readable text for unknown events', () => {
  check(staff('unknown', {}));
  check(appointmentPushText('unknown' as 'client_changed', 'ru', visit));
});

it.each([1, 2, 5])('sends a separate notification for each of %i new orders', (count) => {
  const messages = Array.from({ length: count }, (_, index) =>
    staff('shop.order_new', { order: { id: String(index), number: 'A' + index } }, 'ru'),
  );
  expect(new Set(messages.map((message) => message.tag)).size).toBe(count);
  for (const [index, message] of messages.entries()) {
    expect(message.title).toBe('Новый заказ');
    expect(message.body).toContain('A' + index);
  }
});

it.each([
  ['Anna', 'Anna'],
  ['Anna Kowalska', 'Anna'],
  ['  Anna   Maria  Kowalska ', 'Anna'],
  ['Anna-Maria Kowalska', 'Anna-Maria'],
  ['\nAnna\r\nKowalska', 'Anna'],
  ['Anna\u00a0Kowalska', 'Anna'],
  ['Олександр Мельник', 'Олександр'],
  ['', null],
  ['  \n ', null],
  [null, null],
  [undefined, null],
  // An erased client, and contacts typed in place of a name.
  ['—', null],
  ['+48600100200', null],
  ['anna@example.com', null],
])('the first name of %j is %j', (stored, expected) => {
  expect(firstName(stored)).toBe(expected);
});
it('a very long first name ends with "…"', () => {
  expect(firstName('A'.repeat(300) + ' Kowalska')).toBe('A'.repeat(23) + '…');
  expect(shorten('👩‍👩‍👧'.repeat(3), 10)).toBe('👩‍👩‍👧…');
});

const booking = {
  date: '2026-10-31',
  time: '14:30',
  customerName: 'Anna Kowalska',
  serviceName: 'Strzyżenie',
  staffName: 'Kasia',
};
it('the staff pushes in Polish, word for word', () => {
  for (const type of ['booked', 'created', 'rescheduled', 'cancelled'])
    expect(staff('appointment.' + type, booking).body).toBe(
      '31.10 14:30 · Anna · Strzyżenie · Kasia',
    );
  expect(staff('appointment.product_added', { ...booking, products: ['Pomada ×2'] }).body).toBe(
    '31.10 14:30 · Anna · Strzyżenie · Kasia · Odłóż: Pomada ×2',
  );
  expect(staff('appointment.awaiting_approval', { ...booking, waitingHours: 2 }).body).toBe(
    '31.10 14:30 · Anna · Strzyżenie · Kasia · Czeka 2 godz.',
  );
  const visits = [booking, { ...booking, time: '15:00', customerName: null }];
  expect(staff('visits.unclosed', { visits }).body).toBe('14:30 Anna Kasia · 15:00 Kasia');
  for (const customerName of [null, undefined, '', '—'])
    expect(staff('appointment.booked', { ...booking, customerName }).body).toBe(
      '31.10 14:30 · Strzyżenie · Kasia',
    );
});

it('a list that does not fit ends with the count of the rest', () => {
  const items = ['Pomada ×2', 'Szampon ×1', 'Wosk ×1', 'Olejek ×3'];
  expect(fitList({ label: 'Odłóż', items }, 100)).toBe('Odłóż: ' + items.join(', '));
  expect(fitList({ label: 'Odłóż', items }, 32)).toBe('Odłóż: Pomada ×2, Szampon ×1, +2');
  expect(fitList({ label: 'Odłóż', items }, 31)).toBe('Odłóż: Pomada ×2, +3');
  // The quantity stays when the only product is shortened.
  expect(fitList({ items: ['Bardzo długa nazwa ×12'] }, 14)).toBe('Bardzo dł… ×12');
});
it.each(locales)('a long booking in %s keeps every field and counts the products', (locale) => {
  const products = Array.from({ length: 9 }, (_, i) => `Pomada matowa ${i} ×2`);
  const { body } = staff(
    'appointment.booked',
    { ...booking, serviceName: 'Strzyżenie męskie z myciem, brodą i stylizacją włosów', products },
    locale,
  );
  expect(body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
  expect(body).toMatch(/^31\.10 14:30 · Anna · Strzyżenie męskie z myciem.*… · Kasia · /);
  const [, shown, rest] = /: (Pomada.*), \+(\d+)$/.exec(body)!;
  expect(shown!.split(', ').length + Number(rest)).toBe(9);
});
it.each(locales)('the longest names in %s still leave the products in sight', (locale) => {
  const { body } = staff(
    'appointment.booked',
    { ...booking, customerName: long, serviceName: long, staffName: long, products: [long, 'Wax'] },
    locale,
  );
  expect(body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
  expect(body).toMatch(/: Super\w*…, \+1$/);
});
it('the morning summary keeps both lists: the specialists and the products', () => {
  const summary = {
    visits: 60,
    newClients: 4,
    byStaff: Array.from({ length: 12 }, (_, i) => ({ staffName: `Aleksandra ${i}`, visits: 5 })),
    wishes: [],
  };
  const products = Array.from({ length: 12 }, (_, i) => `Szampon ${i} ×1`);
  const { body } = staff('summary.morning', { summary, products });
  expect(body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
  expect(body).toMatch(
    /^Wizyty: 60 · Aleksandra 0 5, .*\+\d+ · Nowi klienci: 4 · Przygotuj: Szampon 0 ×1, .*\+\d+$/,
  );
});
it('many unclosed visits: the first ones and the count of the rest', () => {
  const visits = Array.from({ length: 20 }, () => booking);
  const { title, body } = staff('visits.unclosed', { visits });
  expect(title).toBe('Niezamknięte wizyty: 20');
  expect(body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
  const [, rest] = / · \+(\d+)$/.exec(body)!;
  expect(body.split('Anna').length - 1 + Number(rest)).toBe(20);
});
it('the client’s visit summary counts the products that do not fit', () => {
  const products = Array.from({ length: 9 }, (_, i) => `Pomada matowa numer ${i}`);
  const { body } = visitSummaryPushText('pl', { salonName: 'Studio', products });
  expect(body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
  expect(body).toMatch(/^Studio: Pomada matowa numer 0, .*\+\d+\. Odbierz w salonie\.$/);
});
