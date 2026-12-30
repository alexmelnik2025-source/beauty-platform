import { afterEach, expect, it, vi } from 'vitest';
import { homeDistrict as webDistrict } from '../src/screens/home/homeDistrict';
import { homeDistrict } from '../src/screens/home/homeDistrict.native';
import { LocationArrow } from '../src/screens/home/icons/LocationArrow';

const { lookup, platform } = vi.hoisted(() => ({
  lookup: vi.fn(),
  platform: { OS: 'web' },
}));
vi.mock('expo-location', () => ({ reverseGeocodeAsync: lookup }));
vi.mock('react-native', () => ({ Image: 'Image', Platform: platform }));

const place = { latitude: 52.23, longitude: 21.01 };

afterEach(() => {
  lookup.mockReset();
  platform.OS = 'web';
});

it('skips address lookup without a place and on the web', async () => {
  await expect(homeDistrict(null)).resolves.toBeNull();
  await expect(webDistrict(null)).resolves.toBeNull();
  await expect(webDistrict(place)).resolves.toBeNull();
  expect(lookup).not.toHaveBeenCalled();
});

it.each([undefined, null, '  ', 42])(
  'keeps the city for an unknown district (%s)',
  async (district) => {
    lookup.mockResolvedValueOnce([{ city: ' Warszawa ', district }]);
    await expect(homeDistrict(place)).resolves.toBe('Warszawa');
  },
);

it('can resolve a district without a city after an unsuccessful lookup', async () => {
  lookup
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce([{ city: 42, district: ' Wola ' }]);
  await expect(homeDistrict(place)).resolves.toBeNull();
  await expect(homeDistrict(place)).resolves.toBe('Wola');
});

it.each(['web', 'ios', 'android'])('leaves the spoken label to the location button on %s', (os) => {
  platform.OS = os;
  const arrow = LocationArrow({ color: '#123456' });
  expect(arrow.props['aria-hidden']).toBe(os === 'web' ? 'true' : true);
  if (os !== 'web') expect(arrow.props.accessible).toBe(false);
});
