import { afterEach, expect, it, vi } from 'vitest';

const { platform, secure } = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  secure: { getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() },
}));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-secure-store', () => secure);

afterEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it.each(['ios', 'android'])(
  'keeps sign-in and logout independent of a stalled language write on %s',
  async (os) => {
    platform.OS = os;
    const { tokenStore, saveLocale, readLocale } = await import('../src/storage');
    const data = new Map<string, string>();
    secure.getItemAsync.mockImplementation(async (key: string) => data.get(key) ?? null);
    secure.deleteItemAsync.mockImplementation(async (key: string) => {
      data.delete(key);
    });
    let fail!: () => void;
    secure.setItemAsync
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            fail = () => reject(new Error('Storage full'));
          }),
      )
      .mockImplementation(async (key: string, value: string) => {
        data.set(key, value);
      });

    const first = saveLocale('uk');
    const retry = saveLocale('en');
    const restored = readLocale();
    await Promise.resolve();
    expect(secure.setItemAsync).toHaveBeenCalledWith('beauty.business.locale', 'uk');
    await tokenStore.set('test-session');
    expect(await tokenStore.get()).toBe('test-session');
    await tokenStore.set(null);
    expect(await tokenStore.get()).toBeNull();
    expect(secure.setItemAsync).not.toHaveBeenCalledWith('beauty.business.locale', 'en');
    fail();
    expect(await first).toBe(false);
    expect(await retry).toBe(true);
    expect(await restored).toBe('en');
    expect(await tokenStore.get()).toBeNull();
  },
);

it('recovers when the browser denies access to localStorage itself and later allows it', async () => {
  platform.OS = 'web';
  const { tokenStore, readLocale, saveLocale } = await import('../src/storage');
  vi.stubGlobal('localStorage', undefined);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('Access denied', 'SecurityError');
    },
  });
  await expect(tokenStore.get()).resolves.toBeNull();
  await expect(tokenStore.set(null)).resolves.toBeUndefined();
  expect(await readLocale()).toBe('pl');
  expect(await saveLocale('uk')).toBe(false);

  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  expect(await saveLocale('uk')).toBe(true);
  await tokenStore.set('test-session');
  expect(await readLocale()).toBe('uk');
  expect(await tokenStore.get()).toBe('test-session');
  expect(secure.setItemAsync).not.toHaveBeenCalled();
});
