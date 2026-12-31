import { expect, it } from 'vitest';
import { currencyForTimeZone, salonTimeZones, timeZoneLabel } from '../src/country';
import { recoveredOrganization } from '../src/newSalon';
import { workOutcome } from '../src/salonPhotos';

it('does not replay an upload when the refreshed portfolio lost existing photos', () => {
  const photo = { id: 'old', url: '/old', caption: 'Style', serviceName: 'Cut' };
  const before = [photo, { ...photo, id: 'second' }];
  const check = (after: typeof before) => workOutcome(before, after, 'Style', 'Cut', true);
  expect(check(before)).toBe('missing');
  expect(check([])).toBe('unknown');
  expect(check([photo, photo])).toBe('unknown');
});

it('requires all previous memberships before allowing another creation attempt', () => {
  const attempt = { name: 'Studio', previousIds: ['one', 'two'] };
  const old = { id: 'one', name: 'Other', role: 'staff' };
  expect(recoveredOrganization(attempt, [old, { ...old, id: 'two' }])).toBeNull();
  expect(recoveredOrganization(attempt, [])).toBe('ambiguous');
  expect(recoveredOrganization(attempt, [old, old])).toBe('ambiguous');
});

it('shows the same unknown zone in the field and the list while retaining new salon defaults', () => {
  const zone = ' America/Toronto\u00a0';
  const saved = salonTimeZones('en', zone).find((row) => row.timeZone === zone.trim());
  expect(saved?.label).toBe('America/Toronto');
  expect(timeZoneLabel(zone, 'en')).toBe(saved?.label);
  expect(currencyForTimeZone(zone)).toBe('PLN');
});
