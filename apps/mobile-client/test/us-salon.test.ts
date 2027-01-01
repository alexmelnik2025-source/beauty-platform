import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  distanceText,
  formatDay,
  formatInstant,
  formatMoment,
  formatPrice,
  LOCALE_TAGS,
  nearestText,
  salonAddress,
  salonTag,
} from '../src/format';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { dialForTimeZone, formatPhone, normalizePhone } from '../src/phone';
import {
  addressText,
  directionsUrl,
  filterSalons,
  openingRows,
  openStatusText,
} from '../src/salon';
import { clockText, US_TIME_ZONES, usTimeZone, weekDays } from '../src/us';

/** The client app in the USA (owner's "yes" of 01.01.2027); Poland reads exactly as before. */
const NY = 'America/New_York';
const WARSAW = 'Europe/Warsaw';

afterEach(() => vi.restoreAllMocks());

describe('a salon in the USA', () => {
  it('follows the time zone of the salon, never the language alone', () => {
    for (const zone of US_TIME_ZONES) {
      expect(usTimeZone(zone)).toBe(zone);
      expect(dialForTimeZone(zone)).toBe('1');
    }
    expect(usTimeZone('America/Detroit')).toBe(NY);
    expect(usTimeZone('America/Toronto')).toBeNull();
    for (const locale of LOCALES) {
      const american = { en: 'en-US', es: 'es-US' }[locale as string];
      expect(salonTag(locale, NY)).toBe(american ?? LOCALE_TAGS[locale]);
      expect(salonTag(locale, WARSAW)).toBe(LOCALE_TAGS[locale]);
      expect(salonTag(locale, '')).toBe(LOCALE_TAGS[locale]);
    }
  });

  it('asks the phone for its zone only when there is no salon', () => {
    const device = (timeZone: string) =>
      vi
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
    device('America/Chicago');
    expect(salonTag('en')).toBe('en-US');
    expect(salonTag('en', WARSAW)).toBe('en-GB');
    device(WARSAW);
    expect(salonTag('en')).toBe('en-GB');
  });

  it('writes the time of New York, Phoenix and Honolulu (no summer time in the last two)', () => {
    const winter = '2027-01-05T20:30:00Z';
    const summer = '2027-07-05T20:30:00Z';
    expect(formatMoment(winter, NY, 'en')).toBe('January 5 at 3:30 PM');
    expect(formatMoment(summer, NY, 'en')).toBe('July 5 at 4:30 PM');
    for (const [zone, time] of [
      ['America/Phoenix', '1:30 PM'],
      ['Pacific/Honolulu', '10:30 AM'],
    ] as const)
      for (const moment of [winter, summer])
        expect(formatMoment(moment, zone, 'en')).toContain(time);
    expect(
      formatInstant(winter, 'en', {
        timeZone: NY,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    ).toBe('3:30 PM');
  });

  it('writes slots and days', () => {
    expect(
      ['00:00', '09:05', '12:00', '15:30', '24:00'].map((t) => clockText(t, 'en', NY)),
    ).toEqual(['12:00 AM', '9:05 AM', '12:00 PM', '3:30 PM', '12:00 AM']);
    expect(clockText('15:30', 'es', NY)).toBe('3:30 p.m.');
    expect(clockText('15:30', 'pl', NY)).toBe('15:30');
    expect(formatDay('2027-01-05', 'en', NY)).toBe('Tuesday, January 5');
    const texts = {
      nearestToday: 'Today {time}',
      nearestTomorrow: 'Tomorrow {time}',
      nearestOn: '{day}, {time}',
      nearestNone: '-',
    };
    const slot = { date: '2027-01-05', time: '15:30' } as Parameters<typeof nearestText>[0];
    const days = { today: '2027-01-01', tomorrow: '2027-01-02' };
    expect(nearestText(slot, days, texts, 'en', NY)).toBe('Tue, Jan 5, 3:30 PM');
  });

  it('starts the week on Sunday and opens at 9:00 AM', () => {
    expect(weekDays(NY)).toEqual([7, 1, 2, 3, 4, 5, 6]);
    const openingHours = [{ weekday: 1, intervals: [{ start: '09:00', end: '18:00' }] }];
    const rows = openingRows({ openingHours, timezone: NY } as never, 'en');
    expect(rows[0]).toMatchObject({ weekday: 7, name: 'Sunday', hours: null });
    expect(rows[1]).toMatchObject({ weekday: 1, hours: '9:00 AM–6:00 PM' });
    const polish = openingRows({ openingHours, timezone: WARSAW } as never, 'en');
    expect(polish[0]).toMatchObject({ weekday: 1, hours: '09:00–18:00' });
  });

  it('says until when it is open', () => {
    const t = DICTIONARIES.en.salon as unknown as Parameters<typeof openStatusText>[1];
    const open = { kind: 'open', until: '18:00' } as const;
    expect(openStatusText(open, { ...t, openUntil: 'until {time}' }, 'en', NY)).toBe(
      'until 6:00 PM',
    );
    expect(openStatusText(open, { ...t, openUntil: 'until {time}' }, 'en', WARSAW)).toBe(
      'until 18:00',
    );
  });

  it('shows dollars, miles, the state and the phone', () => {
    expect(formatPrice(2000, 'USD', 'en')).toBe('$20');
    expect(formatPrice(123450, 'USD', 'en')).toBe('$1,234.50');
    expect(formatPrice(2000, 'USD', 'es')).toBe('$20');

    const austin = {
      name: 'Cuts',
      addressLine: '123 Main St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
    };
    expect(addressText(austin)).toBe('123 Main St, Austin, TX 78701');
    expect(salonAddress(austin)).toBe('123 Main St, Austin, TX 78701');
    expect(decodeURIComponent(directionsUrl(austin, 'ios'))).toContain('Austin, TX 78701');
    expect(filterSalons([austin] as never, 'austin tx')).toHaveLength(1);

    for (const typed of ['(212) 555-0123', '212.555.0123', '1 212 555 0123', '+1 212-555-0123'])
      expect(normalizePhone(typed, '1')).toBe('+12125550123');
    expect(normalizePhone('555-0123', '1')).toBe('5550123');
    expect(formatPhone('+12125550123')).toBe('+1 212-555-0123');
    expect(formatPhone('+48600100200')).toBe('+48600100200');
  });

  it('counts in miles in every language, and in kilometres elsewhere', () => {
    for (const locale of LOCALES) {
      const text = DICTIONARIES[locale].catalog.distance;
      const near = distanceText(text, 1.609344, locale, NY);
      expect(near, locale).toMatch(/1[.,]0 (mi|мили|милі)(?!\p{L})/u);
      expect(near, locale).not.toMatch(/(km|км|χλμ)/);
      expect(distanceText(text, 12, locale, WARSAW), locale).toBe(text.replace('{km}', '12'));
    }
  });
});

describe('a salon in Warsaw', () => {
  it('reads as before in English', () => {
    expect(formatMoment('2027-01-05T14:30:00Z', WARSAW, 'en')).toBe('5 January at 15:30');
    expect(formatDay('2027-01-05', 'en', WARSAW)).toBe('Tuesday 5 January');
    expect(formatDay('2027-01-05', 'pl', WARSAW)).toBe('wtorek, 5 stycznia');
    expect(clockText('15:30', 'en', WARSAW)).toBe('15:30');
    expect(weekDays(WARSAW)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const salon = { addressLine: 'ul. Bema 91', postalCode: '01-233', city: 'Warszawa' };
    expect(addressText({ ...salon, state: null })).toBe('ul. Bema 91, 01-233 Warszawa');
    expect(normalizePhone('600 100 200')).toBe('+48600100200');
    expect(formatPrice(2000, 'PLN', 'pl').replace(/\s/g, ' ')).toBe('20 zł');
  });
});
