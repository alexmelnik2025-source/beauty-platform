import { expect, it } from 'vitest';
import {
  appointmentPushText,
  birthdayGiftPushText,
  CLIENT_PUSH_TYPES,
  isAppointmentPushType,
  type OwnTextPushType,
  type PushText,
  visitSummaryPushText,
  waitlistOfferPushText,
} from '../src/client-push/client-push.texts';
import { pushMessage } from '../src/push/push-texts';
import { NOTIFICATION_TYPES } from '../src/common/system.responses';

const locales = ['pl', 'uk', 'ru', 'en', 'tr', 'sq'] as const;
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
};
const staff = (type: string, fields: object = data, locale: (typeof locales)[number] = 'pl') =>
  pushMessage(locale, { type, appointmentId: null, data: fields });
function check({ title, body }: { title: string; body: string }) {
  expect.soft(title).toMatch(/\S/);
  expect.soft(title.length).toBeLessThanOrEqual(40);
  expect.soft(body).toMatch(/\S/);
  expect.soft(body.length).toBeLessThanOrEqual(110);
  expect.soft(title + body).not.toMatch(/Nowak|48123456789|Private|undefined/);
}
it.each(locales)(
  'staff notifications in %s keep customer details off the lock screen',
  (locale) => {
    for (const type of NOTIFICATION_TYPES) {
      const message = staff(type, data, locale);
      check(message);
      expect.soft(message.url).toMatch(new RegExp('^/' + locale + '/app/'));
      if (type.startsWith('appointment.') || type === 'visits.unclosed')
        expect.soft(message.body).toContain('00:30');
    }
  },
);
/** One sample per push with its own text: a new kind does not compile (or run) without one. */
const ownTexts: Record<OwnTextPushType, (locale: (typeof locales)[number]) => PushText> = {
  visit_summary: (locale) => visitSummaryPushText(locale, { ...visit, products: ['Wax'] }),
  waitlist_offer: (locale) => waitlistOfferPushText(locale, visit),
  birthday_gift: (locale) =>
    birthdayGiftPushText(locale, {
      salonName: 'Studio',
      percent: 15,
      validThrough: '2026-07-23',
      early: true,
    }),
};
it.each(locales)('client notifications in %s use salon time and fit the lock screen', (locale) => {
  for (const type of CLIENT_PUSH_TYPES) {
    const message = isAppointmentPushType(type)
      ? appointmentPushText(type, locale, visit)
      : ownTexts[type](locale);
    check(message);
    // The summary of a past visit and the birthday gift have no visit time.
    if (type !== 'visit_summary' && type !== 'birthday_gift')
      expect.soft(message.body).toMatch(/00:30|12:30 (AM|p\.d\.)/i);
  }
});
const long = 'Superlongproduct'.repeat(8);
it('keeps complete fields and deadlines with long names', () => {
  const input = { ...visit, serviceName: long, products: [long] };
  for (const message of [
    staff('appointment.booked', input),
    staff('summary.morning', input),
    appointmentPushText('client_confirmation', 'pl', input),
    waitlistOfferPushText('pl', input),
    visitSummaryPushText('pl', input),
  ]) {
    check(message);
    expect.soft(message.body).not.toContain('Superlong');
  }
  expect.soft(waitlistOfferPushText('pl', input).body).toContain('30 min');
  expect.soft(visitSummaryPushText('pl', input).body).toContain('Odbierz w salonie');
});
it('limits stock and settlement titles even for a single long word', () => {
  check(staff('shop.low_stock', { productName: long }));
  check(staff('settlement.reminder', { ...data, staffName: long, shift: { kind: 'manager' } }));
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
  const de = 'de' as 'pl';
  for (const type of ['appointment.created', 'shop.order_new'])
    expect.soft(staff(type, data, de)).toEqual(staff(type));
  expect
    .soft(appointmentPushText('client_changed', de, visit))
    .toEqual(appointmentPushText('client_changed', 'pl', visit));
  expect.soft(waitlistOfferPushText(de, visit)).toEqual(waitlistOfferPushText('pl', visit));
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
