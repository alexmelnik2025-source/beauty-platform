import { describe, expect, it } from 'vitest';
import { regionForTimeZone, salonTimeZones, timeZoneLabel } from '../src/country';
import { dialForTimeZone, normalizePhone } from '../src/phone';

describe('salon country and calling code', () => {
  it.each([
    [' Europe/Kyiv\u00a0', 'UA', '380'],
    [' Europe/Rome ', 'IT', '39'],
    ['constructor', 'PL', '48'],
    ['', 'PL', '48'],
  ])('uses the same zone for the country and phone (%j)', (zone, region, dial) => {
    expect(regionForTimeZone(zone)).toBe(region);
    expect(dialForTimeZone(zone)).toBe(dial);
  });

  it.each(['Europe/Kyiv', ' Europe/Rome '])(
    'shows %j once and keeps the saved selection',
    (zone) => {
      const label = timeZoneLabel(zone, 'en');
      expect(salonTimeZones('en', zone).filter((item) => item.label === label)).toEqual([
        { timeZone: zone.trim(), label },
      ]);
    },
  );

  it('does not add an empty option for a blank zone', () => {
    expect(salonTimeZones('pl', ' \u00a0 ')).toEqual(salonTimeZones('pl'));
  });
});

describe('numbers pasted into salon forms', () => {
  it.each([
    ['48 600 100 200', '48', '+48600100200'],
    ['48 123 45 67', '48', '+48481234567'],
    ['+48\u00a0600 100‑200', '380', '+48600100200'],
    ['00 44 20 7946–0000', '48', '+442079460000'],
    ['  \u00a0 ', '48', ''],
  ])('normalizes %j in a +%s salon', (input, dial, expected) => {
    expect(normalizePhone(input, dial)).toBe(expected);
  });
});
