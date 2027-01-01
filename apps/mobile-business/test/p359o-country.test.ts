import { expect, it, vi } from 'vitest';
import {
  currencyForTimeZone,
  currencyName,
  matching,
  regionForTimeZone,
  salonTimeZones,
  timeZoneLabel,
} from '../src/country';

it('keeps an unknown zone searchable alongside a known city with the same name', () => {
  const saved = 'Other/Podgorica';
  const zones = salonTimeZones('en', `  ${saved}  `);
  const matches = matching(zones, 'podgorica');
  expect(matches.map(({ timeZone }) => timeZone).sort()).toEqual(['Europe/Podgorica', saved]);
  expect(matches).toContainEqual({ timeZone: saved, label: saved });
  expect(regionForTimeZone(saved)).toBe('PL');
  expect(currencyForTimeZone(saved)).toBe('PLN');
});

it.each([
  ['Europe/Podgorica', 'ME', 'Podgorica'],
  ['Asia/Nicosia', 'CY', 'Nicosia'],
])(
  'defaults to EUR for %s even when the phone cannot name the region or currency',
  (zone, region, city) => {
    const names = vi.spyOn(Intl.DisplayNames.prototype, 'of').mockReturnValue(undefined);
    try {
      expect(regionForTimeZone(zone)).toBe(region);
      expect(timeZoneLabel(zone, 'uk')).toBe(`${region} (${city})`);
      const currency = currencyForTimeZone(zone);
      expect(currency).toBe('EUR');
      expect(currencyName(currency, 'uk')).toBe('EUR');
    } finally {
      names.mockRestore();
    }
  },
);
