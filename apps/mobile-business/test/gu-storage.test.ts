import { afterEach, expect, it, vi } from 'vitest';

const { platform, readSecure } = vi.hoisted(() => ({
  platform: { OS: 'web' },
  readSecure: vi.fn(),
}));

vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-secure-store', () => ({ getItemAsync: readSecure }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each(['web', 'ios'])('treats a damaged stored token as signed out on %s', async (os) => {
  platform.OS = os;
  const read = os === 'web' ? vi.fn() : readSecure;
  if (os === 'web') vi.stubGlobal('localStorage', { getItem: read });
  const { tokenStore } = await import('../src/storage');
  for (const damaged of ['', '   ', '{"token":', 'broken\nvalue']) {
    read.mockReturnValueOnce(damaged);
    await expect(tokenStore.get()).resolves.toBeNull();
  }
});
