import { afterEach, describe, expect, it, vi } from 'vitest';
import * as country from '../../web/lib/country';
import { LOCALES, LOCALE_TAGS } from '../../web/lib/i18n/languages';
import { DICTIONARIES } from '../../web/lib/i18n/locales';
import { distanceText } from '../../web/lib/location';
import { openStatus, openStatusText, salonNow } from '../../web/lib/open-status';
import { dialForTimeZone, dialOf, formatPhone, normalizePhone } from '../../web/lib/phone';
import { salonJsonLd, salonMetadata } from '../../web/lib/seo';
import { formatDay, formatMoment, formatPrice, formatServicePrice } from '../../web/lib/time';
import type { PublicLocation } from '../../web/lib/types';
import {
  addressText,
  clockText,
  isUsTimeZone,
  salonTag,
  US_STATES,
  US_TIME_ZONES,
  usTimeZone,
  weekDays,
  weekStart,
} from '../../web/lib/us';

/** The website in the USA (owner's "yes" of 01.01.2027); Poland reads exactly as before. */
const NY = 'America/New_York';
const WARSAW = 'Europe/Warsaw';

afterEach(() => vi.restoreAllMocks());

describe('website: American salons', () => {
  it('maps every other US zone to one a salon can choose', () => {
    for (const zone of US_TIME_ZONES) expect(usTimeZone(zone)).toBe(zone);
    const nearest: Record<string, string> = {
      'America/Detroit': NY,
      'America/Indiana/Marengo': NY,
      'America/Kentucky/Monticello': NY,
      'America/Indiana/Knox': 'America/Chicago',
      'America/Indiana/Tell_City': 'America/Chicago',
      'America/Menominee': 'America/Chicago',
      'America/North_Dakota/Center': 'America/Chicago',
      'America/Boise': 'America/Denver',
      'America/Juneau': 'America/Anchorage',
      'America/Adak': 'Pacific/Honolulu',
    };
    for (const [zone, expected] of Object.entries(nearest)) expect(usTimeZone(zone)).toBe(expected);
    for (const zone of [
      WARSAW,
      'America/Toronto',
      'America/Mexico_City',
      'UTC',
      '',
      null,
      1 as never,
    ])
      expect(isUsTimeZone(zone)).toBe(false);
  });

  it('follows the time zone of the salon, never the language alone', () => {
    expect(salonTag('en', NY)).toBe('en-US');
    expect(salonTag('es', NY)).toBe('es-US');
    for (const locale of LOCALES) {
      expect(salonTag(locale, WARSAW)).toBe(LOCALE_TAGS[locale]);
      if (locale !== 'en' && locale !== 'es')
        expect(salonTag(locale, NY)).toBe(LOCALE_TAGS[locale]);
    }
  });

  it('writes the time of New York, Phoenix and Honolulu (no summer time in the last two)', () => {
    const winter = '2027-01-05T20:30:00Z';
    const summer = '2027-07-05T20:30:00Z';
    const at = (iso: string, zone: string, locale: 'en' | 'es' | 'pl' = 'en') =>
      formatMoment(iso, zone, salonTag(locale, zone));
    expect([at(winter, NY), at(summer, NY)]).toEqual(['3:30 PM', '4:30 PM']);
    expect([at(winter, 'America/Phoenix'), at(summer, 'America/Phoenix')]).toEqual([
      '1:30 PM',
      '1:30 PM',
    ]);
    expect([at(winter, 'Pacific/Honolulu'), at(summer, 'Pacific/Honolulu')]).toEqual([
      '10:30 AM',
      '10:30 AM',
    ]);
    expect(at(winter, NY, 'es')).toMatch(/^3:30\sp\.\s?m\.$/);
    expect(at(winter, NY, 'pl')).toBe('15:30');
    expect(at(winter, WARSAW)).toBe('21:30');
    expect(at('2027-01-05T08:05:00Z', WARSAW)).toBe('09:05');
  });

  it('writes ready "HH:MM" texts the same way', () => {
    const texts = ['00:00', '00:30', '09:05', '12:00', '15:30', '24:00'];
    expect(texts.map((time) => clockText(time, 'en-US'))).toEqual([
      '12:00 AM',
      '12:30 AM',
      '9:05 AM',
      '12:00 PM',
      '3:30 PM',
      '12:00 AM',
    ]);
    expect(clockText('15:30', 'es-US')).toBe('3:30 p.m.');
    for (const locale of LOCALES)
      expect(texts.map((time) => clockText(time, salonTag(locale, WARSAW)))).toEqual(texts);
  });

  it('writes dates and dollars', () => {
    const tag = salonTag('en', NY);
    expect(formatDay('2027-01-05', tag, { short: true })).toBe('Tue, Jan 5');
    expect(formatDay('2027-01-05', salonTag('en', WARSAW), { short: true })).toBe('Tue 5 Jan');
    expect(formatServicePrice(2000, 'USD', tag)).toBe('$20');
    expect(formatServicePrice(2000, 'USD', 'en-GB')).toBe('$20');
    expect(formatPrice(2050, 'USD', tag)).toBe('$20.50');
    expect(formatPrice(2050, 'USD', salonTag('es', NY))).toBe('$20.50');
    expect(formatPrice(2050, 'GBP', 'en-GB')).toBe('£20.50');
    expect(formatPrice(4500, 'PLN', 'en-GB')).toBe('45,00\u00a0zł');
  });

  it('starts the week on Sunday only in the USA', () => {
    expect(weekDays(NY)).toEqual([7, 1, 2, 3, 4, 5, 6]);
    expect(weekDays(WARSAW)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // 2027-01-03 is a Sunday.
    expect(weekStart('2027-01-03', NY)).toBe('2027-01-03');
    expect(weekStart('2027-01-09', NY)).toBe('2027-01-03');
    expect(weekStart('2027-01-03', WARSAW)).toBe('2026-12-28');
    expect(weekStart('2027-01-04', WARSAW)).toBe('2027-01-04');
  });

  it('tells until when a salon is open', () => {
    const words = DICTIONARIES.en.profile;
    const now = salonNow(NY, Date.parse('2027-01-05T15:00:00Z'));
    const week = [{ weekday: 2, intervals: [{ start: '09:00', end: '20:00' }] }];
    const text = (tag?: string) => openStatusText(openStatus(null, week, now), words, String, tag);
    expect(text(salonTag('en', NY))).toContain('8:00 PM');
    expect(text(salonTag('en', WARSAW))).toContain('20:00');
    expect(text()).toContain('20:00');
  });

  it('measures in miles near a US salon, in every language', () => {
    for (const locale of LOCALES) {
      const t = DICTIONARIES[locale];
      for (const text of [t.directory.distance, t.booking.nearbyDistance]) {
        const miles = distanceText(text, 0.64, salonTag(locale, NY), NY);
        expect(miles, locale).toMatch(/0[.,]4 (mi|мили|милі)/);
        expect(miles, locale).not.toMatch(/km|км|χλμ|\{/);
        expect(distanceText(text, 1.2, LOCALE_TAGS[locale], WARSAW)).toMatch(/1[.,]2 (km|км|χλμ)/);
      }
    }
    expect(distanceText(DICTIONARIES.en.directory.distance, 0.64, 'en-US', NY)).toBe(
      '0.4 mi from you',
    );
    expect(distanceText(DICTIONARIES.pl.directory.distance, 1.2, 'pl-PL', WARSAW)).toBe(
      '1,2 km od Ciebie',
    );
  });

  it('writes the address of a US salon with its state', () => {
    const austin = { addressLine: '123 Main St', postalCode: '78701', city: 'Austin', state: 'TX' };
    expect(addressText(austin)).toBe('123 Main St, Austin, TX 78701');
    expect(addressText(austin, { short: true })).toBe('123 Main St, Austin, TX 78701');
    const warsaw = { addressLine: 'ul. Prosta 1', postalCode: '00-001', city: 'Warszawa' };
    for (const state of [undefined, null]) {
      expect(addressText({ ...warsaw, state })).toBe('ul. Prosta 1, 00-001 Warszawa');
      expect(addressText({ ...warsaw, state }, { short: true })).toBe('ul. Prosta 1, Warszawa');
    }
  });

  it('tells search engines the state', () => {
    const salon = {
      slug: 'main-st',
      name: 'Main St Barbers',
      addressLine: '123 Main St',
      postalCode: '78701',
      city: 'Austin',
      timezone: 'America/Chicago',
      currency: 'USD',
      photos: [],
      services: [],
      openingHours: [],
    } as unknown as PublicLocation;
    const us = { ...salon, state: 'TX' } as PublicLocation;
    expect(salonJsonLd(us, 'en').address).toMatchObject({
      addressRegion: 'TX',
      addressCountry: 'US',
    });
    expect(salonMetadata(us, 'en').description).toContain('123 Main St, Austin, TX');
    expect(salonJsonLd(salon, 'en').address).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '123 Main St',
      addressLocality: 'Austin',
      postalCode: '78701',
    });
  });

  it('knows 50 states and DC, each with a zone a salon can choose', () => {
    expect(US_STATES).toHaveLength(51);
    expect(new Set(US_STATES.map((s) => s.code)).size).toBe(51);
    for (const s of US_STATES) expect(US_TIME_ZONES).toContain(s.timeZone);
  });

  it('gives ten digits the American code', () => {
    const dial = dialForTimeZone(NY);
    expect(dial).toBe('1');
    for (const typed of ['(212) 555-0123', '212.555.0123', '1 212 555 0123', '+1 (212) 555-0123'])
      expect(normalizePhone(typed, dial)).toBe('+12125550123');
    expect(normalizePhone('555-0123', dial)).toBe('5550123');
    expect(dialOf('+1 212')).toBe('1');
    expect(formatPhone('+12125550123')).toBe('+1 212-555-0123');
    expect(formatPhone('+48600100200')).toBe('+48600100200');
    expect(normalizePhone('600 100 200', dialForTimeZone(WARSAW))).toBe('+48600100200');
  });

  it('suggests the country, the currency and the zone of a browser in the USA', () => {
    const inZone = (timeZone: string) =>
      vi
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
    expect(country.regionForTimeZone(NY)).toBe('US');
    expect(country.currencyForTimeZone('Pacific/Honolulu')).toBe('USD');
    expect(country.currencyForTimeZone(WARSAW)).toBe('PLN');
    const zones = country.salonTimeZones('en-GB').map((z) => z.timeZone);
    expect(zones[0]).toBe(WARSAW);
    for (const zone of US_TIME_ZONES) expect(zones).toContain(zone);
    expect(country.timeZoneLabel(NY, 'en-GB')).toBe('United States (New York)');
    inZone('America/Detroit');
    expect(country.browserCountry()).toBe('US');
    expect(country.browserSalonTimeZone()).toBe(NY);
    inZone(WARSAW);
    expect(country.browserCountry()).toBe('PL');
    expect(country.browserSalonTimeZone()).toBe(WARSAW);
  });
});
