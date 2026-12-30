import { afterEach, describe, expect, it, vi } from 'vitest';

const { platform, secure } = vi.hoisted(() => ({
  platform: { OS: 'web' },
  secure: { getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() },
}));

vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-secure-store', () => secure);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.resetModules();
});

const locale = 'beauty.business.locale';
const calendar = 'beauty.business.ownCalendar.anna.north';
const token = 'beauty.business.refreshToken';

async function setup(os: string) {
  platform.OS = os;
  const data = new Map<string, string>();
  const getItem = (key: string) => data.get(key) ?? null;
  const setItem = (key: string, value: string) => {
    data.set(key, value);
  };
  const removeItem = (key: string) => {
    data.delete(key);
  };
  const web = { getItem, setItem: vi.fn(setItem), removeItem: vi.fn(removeItem) };
  if (os === 'web') vi.stubGlobal('localStorage', web);
  else {
    secure.getItemAsync.mockImplementation(async (key: string) => getItem(key));
    secure.setItemAsync.mockImplementation(async (key: string, value: string) =>
      setItem(key, value),
    );
    secure.deleteItemAsync.mockImplementation(async (key: string) => removeItem(key));
  }
  return { data, web, ...(await import('../src/storage')) };
}

describe.each(['web', 'ios', 'android'])('business storage on %s', (os) => {
  it('ignores empty and damaged entries without overwriting them or caching defaults', async () => {
    const { data, readLocale, readOwnCalendar, tokenStore } = await setup(os);
    for (const [language, flag, session] of [
      ['', '', ''],
      ['uk\0', '1\0', 'abc\0'],
      ['"en"', '"1"', '"abc"'],
    ] as const) {
      data.set(locale, language);
      data.set(calendar, flag);
      data.set(token, session);
      const before = new Map(data);
      expect(await readLocale()).toBe('pl');
      expect(await readOwnCalendar('anna', 'north')).toBe(false);
      expect(await tokenStore.get()).toBeNull();
      expect(data).toEqual(before);
    }
    data.set(locale, 'uk');
    data.set(calendar, '1');
    data.set(token, 'abc_-');
    expect(await readLocale()).toBe('uk');
    expect(await readOwnCalendar('anna', 'north')).toBe(true);
    expect(await tokenStore.get()).toBe('abc_-');
  });

  it('keeps the previous language after a failed write and allows a retry', async () => {
    const { web, saveLocale, readLocale, saveOwnCalendar, readOwnCalendar } = await setup(os);
    await saveLocale('en');
    const error = new Error('Storage full');
    if (os === 'web')
      web.setItem.mockImplementationOnce(() => {
        throw error;
      });
    else secure.setItemAsync.mockRejectedValueOnce(error);
    await saveLocale('ru');
    expect(await readLocale()).toBe('en');
    await saveOwnCalendar('anna', 'north', true);
    await saveLocale('ru');
    expect(await readLocale()).toBe('ru');
    expect(await readOwnCalendar('anna', 'north')).toBe(true);
  });

  it('retains the last toggle for this salon when removal fails after a successful write', async () => {
    const { data, web, saveOwnCalendar, readOwnCalendar } = await setup(os);
    await saveOwnCalendar('anna', 'south', true);
    const error = new Error('Storage locked');
    if (os === 'web')
      web.removeItem.mockImplementationOnce(() => {
        throw error;
      });
    else secure.deleteItemAsync.mockRejectedValueOnce(error);
    const enable = saveOwnCalendar('anna', 'north', true);
    const disable = saveOwnCalendar('anna', 'north', false);
    await Promise.all([enable, disable]);
    expect(data.get(calendar)).toBe('1');
    expect(await readOwnCalendar('anna', 'north')).toBe(false);
    expect(await readOwnCalendar('anna', 'south')).toBe(true);
    await saveOwnCalendar('anna', 'north', false);
    expect(data.has(calendar)).toBe(false);
    // After the retry, a later change in storage must be visible again.
    data.set(calendar, '1');
    expect(await readOwnCalendar('anna', 'north')).toBe(true);
  });
});
