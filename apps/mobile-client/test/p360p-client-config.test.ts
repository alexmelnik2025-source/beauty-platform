import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([
  ['EXPO_PUBLIC_API_URL', 'https://api.example.org:65536/v1'],
  ['EXPO_PUBLIC_WEB_URL', 'https://book.studio.HOME.ARPA./book'],
  ['EXPO_PUBLIC_API_URL', 'https:///api.example.org'],
  ['EXPO_PUBLIC_WEB_URL', 'https://[2001:db8::1/book'],
])('validates %s in production without an Expo development flag (%s)', async (name, value) => {
  vi.stubGlobal('__DEV__', undefined);
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://api.example.org');
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', 'https://book.example.org');
  vi.stubEnv(name, value);
  await expect(import('../src/config')).rejects.toThrow(name);
});
