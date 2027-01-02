import { describe, expect, it } from 'vitest';
import {
  renderAppointmentEmail,
  renderPointsExpiringEmail,
} from '../src/booking/booking-templates';
import { appointmentPushText, voucherPaidPushText } from '../src/client-push/client-push.texts';
import { renderVisitChange } from '../src/mail/visit-change';
import { pushMessage } from '../src/push/push-texts';
import { renderWaitlistJoinedEmail } from '../src/waitlist/waitlist-templates';
import { en } from '../../web/lib/i18n/en';
import { americanEn, EN_US } from '../../web/lib/i18n/publicEnUS';
import { es } from '../../web/lib/i18n/es';
import { americanEs, ES_US } from '../../web/lib/i18n/publicEsUS';

/** American English and Spanish are variants of `en` and `es` for a salon in the USA. */

const US = 'America/Chicago';
const BRITISH =
  /cancelled|favourite|catalogue|colour|programme|voucher|\btick|waiting list|put aside|\btill\b|postcode|parcel|organis|centre|hairdresser/i;
const CASTILIAN =
  /introdu[zc]|\bpulse\b|añad|compruebe|comprobar|cesta|tarjetas? regalo|monedero|\bcoste\b|céntimo|caduc|ordenador|horas punta/i;

type Leaves = Record<string, string>;
function leaves(value: unknown, path = ''): Leaves {
  if (typeof value === 'string') return { [path]: value };
  if (!value || typeof value !== 'object') return {};
  return Object.assign({}, ...Object.entries(value).map(([k, v]) => leaves(v, `${path}/${k}`)));
}

/**
 * The pages for clients; the cabinet of the salon has words of its own. Not `seo`: the search
 * result of the catalogue is written on the server, which does not know where the reader is.
 */
const PUBLIC = (
  'delivery common auth clientNav waitlist wishStep booking manage reviews visits salonProducts ' +
  'visitProducts voucherCheck shareSalon favorites bonuses salonProfile languages specialties unsubscribe'
).split(' ');

describe('words of the website in the USA', () => {
  for (const [name, base, american, changes, foreign] of [
    ['English', en, americanEn, EN_US, BRITISH],
    ['Spanish', es, americanEs, ES_US, CASTILIAN],
  ] as const)
    it(`${name}: only known entries change, none European is left, and they fit`, () => {
      const usual = leaves(base);
      const words = leaves(american);
      expect(Object.keys(words)).toEqual(Object.keys(usual));
      const changed = Object.keys(words).filter((key) => words[key] !== usual[key]);
      expect(changed.sort()).toEqual(Object.keys(leaves(changes)).sort());
      for (const key of changed) {
        expect(words[key]!.match(/\{\w+\}/g) ?? [], key).toEqual(
          usual[key]!.match(/\{\w+\}/g) ?? [],
        );
        // Labels of buttons and tabs: a page 320 px wide has no room for more.
        if (usual[key]!.length <= 40)
          expect(words[key]!.length, key).toBeLessThanOrEqual(usual[key]!.length + 4);
      }
      const left = Object.entries(words).filter(
        ([key, text]) => PUBLIC.includes(key.split('/')[1]!) && foreign.test(text),
      );
      expect(left).toEqual([]);
    });

  it('leaves the usual words as they are', () => {
    expect(en.favorites.tab).toBe('Favourites');
    expect(americanEn.favorites.tab).toBe('Favorites');
    expect(es.voucherCheck.code).toBe('Código de la tarjeta regalo');
  });
});

const AT = new Date('2027-01-05T20:30:00Z');
const visit = {
  salonName: 'SALON',
  address: 'ADDRESS',
  serviceName: 'SERVICE',
  staffName: 'STAFF',
  when: 'WHEN',
  price: 'PRICE',
  customerName: 'CLIENT',
  customerPhone: '',
  products: ['PRODUCT'],
  manageLink: 'https://example.com/m',
  calendarLink: 'https://example.com/c',
};
const KINDS = [
  'client_confirmation',
  'client_rescheduled',
  'client_cancelled',
  'client_reminder',
  'client_awaiting_approval',
  'salon_new_booking',
  'salon_client_cancelled',
  'salon_client_rescheduled',
] as const;
const FEED = [
  'appointment.cancelled',
  'appointment.product_added',
  'shop.order_cancelled',
  'voucher.order_new',
  'settlement.reminder',
];

/** Everything the server writes that differs, for a salon in this time zone. */
function written(locale: 'en' | 'es' | 'pl', timeZone: string) {
  const state = { start: AT.toISOString(), end: AT.toISOString(), staff: 'A', service: 'B' };
  const wait = { ...visit, date: '2027-01-05', timeZone };
  return JSON.stringify([
    KINDS.map((kind) => renderAppointmentEmail(kind, locale, { ...visit, timeZone })),
    appointmentPushText('client_cancelled', locale, { ...visit, startAt: AT, timeZone }),
    voucherPaidPushText(locale, {
      salonName: 'SALON',
      amountGrosze: 5000,
      currency: 'USD',
      gift: true,
      timeZone,
    }),
    renderPointsExpiringEmail(locale, {
      salonName: 'SALON',
      points: 500,
      currency: 'USD',
      expiresAt: AT,
      timeZone,
    }),
    renderVisitChange(
      locale,
      { ...state, staffId: 'a', serviceId: 'b' },
      { ...state, staffId: 'a', serviceId: 'b' },
      timeZone,
      'https://example.com/m',
      visit,
    ),
    renderWaitlistJoinedEmail(locale, wait, 'https://example.com/w'),
    FEED.map((type) => {
      const data = { products: ['P'], shift: { kind: 'manager', missing: 1, staffId: 's' } };
      const { title, body } = pushMessage(locale, { type, appointmentId: null, data }, timeZone);
      return [title, body];
    }),
  ]);
}

describe('letters and pushes of a salon in the USA', () => {
  it('say "canceled", "gift card" and "waitlist"', () => {
    const text = written('en', US);
    expect(text).not.toMatch(BRITISH);
    for (const word of ['canceled', 'gift card is paid', 'waitlist', 'Set aside', 'New gift card'])
      expect(text).toContain(word);
  });

  it('are in American Spanish', () => {
    const text = written('es', US);
    expect(text).not.toMatch(CASTILIAN);
    for (const word of ['Agregar al calendario', 'tarjeta de regalo', 'vencen'])
      expect(text).toContain(word);
  });

  it('stay as they were in Warsaw and London, and in every other language', () => {
    for (const zone of ['Europe/Warsaw', 'Europe/London']) {
      const text = written('en', zone);
      expect(text).toContain('Your appointment has been cancelled.');
      expect(text).toContain('voucher is paid');
      expect(text).toContain('You are on the waiting list');
      expect(written('es', zone)).toContain('Añadir al calendario');
    }
    // Without a time zone nothing changes either.
    expect(renderAppointmentEmail('client_cancelled', 'en', visit).subject).toBe(
      'Appointment cancelled — SALON',
    );
    const polish = (zone: string) =>
      renderAppointmentEmail('client_cancelled', 'pl', { ...visit, timeZone: zone });
    expect(polish(US)).toEqual(polish('Europe/Warsaw'));
  });
});
