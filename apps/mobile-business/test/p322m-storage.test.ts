import { afterEach, expect, it, vi } from 'vitest';

const { platform, get, set } = vi.hoisted(() => ({
  platform: { OS: 'web' },
  get: vi.fn(),
  set: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-secure-store', () => ({ getItemAsync: get, setItemAsync: set }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.resetModules();
});

it.each(['web', 'ios', 'android'])(
  'recovers preferences after damaged data and read errors on %s',
  async (os) => {
    platform.OS = os;
    if (os === 'web') vi.stubGlobal('localStorage', { getItem: get, setItem: set });
    const { readLocale, readOwnCalendar, saveLocale, saveOwnCalendar } =
      await import('../src/storage');
    const calendar = () => readOwnCalendar('anna', 'salon');
    for (const value of [null, '', '{"locale":"uk",', '"uk"']) {
      get.mockReturnValue(value);
      expect(await readLocale()).toBe('pl');
      expect(await calendar()).toBe(false);
    }
    get.mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    expect(await readLocale()).toBe('pl');
    expect(await calendar()).toBe(false);

    const data = new Map<string, string>();
    get.mockImplementation((key: string) => data.get(key) ?? null);
    set.mockImplementation((key: string, value: string) => {
      data.set(key, value);
    });
    await Promise.all([saveLocale('uk'), saveOwnCalendar('anna', 'salon', true)]);
    vi.resetModules();
    const reopened = await import('../src/storage');
    expect(await reopened.readLocale()).toBe('uk');
    expect(await reopened.readOwnCalendar('anna', 'salon')).toBe(true);
    expect(await reopened.readOwnCalendar('anna', 'other')).toBe(false);
  },
);
