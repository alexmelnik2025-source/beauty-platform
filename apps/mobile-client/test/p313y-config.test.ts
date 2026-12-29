import { afterEach, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ OS: 'ios' }));
vi.mock('react-native', () => ({ Platform: platform }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([undefined, '', '   '])('uses platform defaults for blank settings (%j)', async (value) => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', value);
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', value);
  for (const os of ['ios', 'android', 'web']) {
    platform.OS = os;
    vi.resetModules();
    const { API_URL, WEB_URL } = await import('../src/config');
    expect.soft(API_URL).toBe(os === 'web' ? '' : 'http://localhost:4000');
    expect.soft(WEB_URL).toBe('http://localhost:3000');
  }
});

it('opens local booking links when the web setting is empty', async () => {
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', '');
  const { parseDeepLink } = await import('../src/deepLink');
  expect(parseDeepLink('http://localhost:3000/pl/b/salon')).toEqual({ slug: 'salon' });
});

it('keeps configured addresses and paths without surrounding spaces', async () => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', ' https://example.org/api ');
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', ' https://example.org/book ');
  const { API_URL, WEB_URL } = await import('../src/config');
  expect.soft(API_URL).toBe('https://example.org/api');
  expect.soft(WEB_URL).toBe('https://example.org/book');
});
