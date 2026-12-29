import { afterEach, expect, it, vi } from 'vitest';
import { bookingLink } from '../src/share';

const platform = vi.hoisted(() => ({ OS: 'ios' }));
vi.mock('react-native', () => ({ Platform: platform }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each(['', '  ', undefined])(
  'uses phone defaults for missing or blank URLs (%j)',
  async (value) => {
    platform.OS = 'ios';
    vi.stubEnv('EXPO_PUBLIC_API_URL', value);
    vi.stubEnv('EXPO_PUBLIC_WEB_URL', value);
    const { API_URL, WEB_URL } = await import('../src/config');
    expect.soft(API_URL).toBe('http://localhost:4000');
    expect(bookingLink(WEB_URL, { defaultLocale: 'pl', slug: 'salon' })).toBe(
      'http://localhost:3000/pl/b/salon',
    );
  },
);

it.each(['', '  ', '/', undefined])('keeps API requests on the web origin (%j)', async (value) => {
  platform.OS = 'web';
  vi.stubEnv('EXPO_PUBLIC_API_URL', value);
  const { API_URL } = await import('../src/config');
  expect(API_URL + '/v1/health').toBe('/v1/health');
});

it('preserves configured paths without extra separators or spaces', async () => {
  platform.OS = 'android';
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://example.org/api/');
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', ' https://example.org/site/ ');
  const { API_URL, WEB_URL } = await import('../src/config');
  expect.soft(API_URL + '/v1/health').toBe('https://example.org/api/v1/health');
  expect(bookingLink(WEB_URL, { defaultLocale: 'pl', slug: 'salon' })).toBe(
    'https://example.org/site/pl/b/salon',
  );
});
