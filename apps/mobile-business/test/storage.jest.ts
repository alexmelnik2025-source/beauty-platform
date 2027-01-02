import { afterEach, describe, expect, it, jest } from '@jest/globals';

const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

function setup(os: string) {
  const data = new Map<string, string>();
  const browser = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: os === 'web' ? browser : undefined,
  });
  const secure = {
    getItemAsync: jest.fn(async (key: string) => browser.getItem(key)),
    setItemAsync: jest.fn(async (key: string, value: string) => browser.setItem(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => browser.removeItem(key)),
  };
  jest.resetModules();
  jest.doMock('react-native', () => ({ Platform: { OS: os } }));
  jest.doMock('expo-secure-store', () => secure);
  const storage = jest.requireActual<typeof import('../src/storage')>('../src/storage');
  return { ...storage, data, secure };
}

describe.each(['web', 'ios', 'android'])('%s storage', (os) => {
  it('hides first steps for this person and salon only', async () => {
    const { readSetupHidden, hideSetup } = setup(os);
    await hideSetup('anna', 'salon');
    expect(await readSetupHidden('anna', 'salon')).toBe(true);
    expect(await readSetupHidden('anna', 'other')).toBe(false);
    expect(await readSetupHidden('ola', 'salon')).toBe(false);
  });

  it('remembers "my calendar" per person and salon, also after signing out', async () => {
    const { tokenStore, readOwnCalendar, saveOwnCalendar, data } = setup(os);
    expect(await readOwnCalendar('anna', 'salon')).toBe(false);
    await saveOwnCalendar('anna', 'salon', true);
    expect(await readOwnCalendar('anna', 'salon')).toBe(true);
    // Another salon, and another person on the same phone, start with everyone.
    expect(await readOwnCalendar('anna', 'other')).toBe(false);
    await tokenStore.set(null);
    expect(await readOwnCalendar('ola', 'salon')).toBe(false);
    expect(await readOwnCalendar('anna', 'salon')).toBe(true);
    // SecureStore accepts only these characters in a key.
    expect([...data.keys()].every((key) => /^[\w.-]+$/.test(key))).toBe(true);
    await saveOwnCalendar('anna', 'salon', false);
    expect(await readOwnCalendar('anna', 'salon')).toBe(false);
    expect(data.size).toBe(0);
  });

  it('keeps the locale when signing out and rejects damaged tokens', async () => {
    const { tokenStore, readLocale, saveLocale, data, secure } = setup(os);
    expect(await tokenStore.get()).toBeNull();
    await tokenStore.set('Az9_-');
    expect(data.get('beauty.business.refreshToken')).toBe('Az9_-');
    for (const locale of ['en', 'ru', 'uk', 'pl'] as const) {
      await saveLocale(locale);
      expect(data.get('beauty.business.locale')).toBe(locale);
      expect(await readLocale()).toBe(locale);
    }
    expect(await tokenStore.get()).toBe('Az9_-');
    await tokenStore.set(null);
    expect(data.has('beauty.business.refreshToken')).toBe(false);
    expect(data.get('beauty.business.locale')).toBe('pl');
    for (const value of ['', ' ', 'abc=', 'a/b', 'abc\n']) {
      data.set('beauty.business.refreshToken', value);
      expect(await tokenStore.get()).toBeNull();
    }
    if (os === 'web') expect(secure.getItemAsync).not.toHaveBeenCalled();
  });
  it('defaults to Polish for missing, empty and unknown settings', async () => {
    const { data, readLocale } = setup(os);
    expect(await readLocale()).toBe('pl');
    for (const value of ['', 'xx']) {
      data.set('beauty.business.locale', value);
      expect(await readLocale()).toBe('pl');
    }
  });
});

it('tolerates blocked browser storage', async () => {
  const { tokenStore, readLocale, saveLocale } = setup('web');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('blocked');
    },
  });
  await tokenStore.set('abc');
  await tokenStore.set(null);
  expect(await tokenStore.get()).toBeNull();
  await saveLocale('en');
  expect(await readLocale()).toBe('pl');
});

it('queues native locale changes and recovers after a failed write', async () => {
  const { secure, saveLocale, readLocale } = setup('ios');
  let rejectWrite!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => {
    rejectWrite = reject;
  });
  secure.setItemAsync.mockReturnValueOnce(pending);
  const first = saveLocale('ru');
  const last = saveLocale('uk');
  await Promise.resolve();
  expect(secure.setItemAsync).toHaveBeenCalledTimes(1);
  rejectWrite(new Error('busy'));
  await Promise.all([first, last]);
  expect(await readLocale()).toBe('uk');
  secure.getItemAsync.mockRejectedValueOnce(new Error('unavailable'));
  expect(await readLocale()).toBe('pl');
});

it('works without browser storage and never falls back to native storage', async () => {
  const { tokenStore, readLocale, saveLocale, secure } = setup('web');
  Reflect.deleteProperty(globalThis, 'localStorage');
  await tokenStore.set('abc');
  await saveLocale('uk');
  expect(await tokenStore.get()).toBeNull();
  expect(await readLocale()).toBe('pl');
  await tokenStore.set(null);
  expect(secure.getItemAsync).not.toHaveBeenCalled();
  expect(secure.setItemAsync).not.toHaveBeenCalled();
  expect(secure.deleteItemAsync).not.toHaveBeenCalled();
});

it('reports native token failures and preserves the last saved value until deletion succeeds', async () => {
  const { tokenStore, secure } = setup('android');
  await tokenStore.set('original');
  const error = new Error('locked');
  secure.getItemAsync.mockRejectedValueOnce(error);
  await expect(tokenStore.get()).rejects.toBe(error);
  secure.setItemAsync.mockRejectedValueOnce(error);
  await expect(tokenStore.set('replacement')).rejects.toBe(error);
  secure.deleteItemAsync.mockRejectedValueOnce(error);
  await expect(tokenStore.set(null)).rejects.toBe(error);
  expect(await tokenStore.get()).toBe('original');
  await tokenStore.set(null);
  expect(await tokenStore.get()).toBeNull();
});
