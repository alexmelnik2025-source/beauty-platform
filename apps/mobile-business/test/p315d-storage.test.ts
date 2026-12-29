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

const calendarKey = 'beauty.business.ownCalendar.anna.salon';

async function setup(os: string) {
  platform.OS = os;
  const data = new Map<string, string>();
  const get = (key: string) => data.get(key) ?? null;
  const set = (key: string, value: string) => {
    data.set(key, value);
  };
  const remove = (key: string) => {
    data.delete(key);
  };
  const web = { getItem: vi.fn(get), setItem: vi.fn(set), removeItem: vi.fn(remove) };
  if (os === 'web') vi.stubGlobal('localStorage', web);
  else {
    secure.getItemAsync.mockImplementation(async (key: string) => get(key));
    secure.setItemAsync.mockImplementation(async (key: string, value: string) => set(key, value));
    secure.deleteItemAsync.mockImplementation(async (key: string) => remove(key));
  }
  const { readOwnCalendar, saveOwnCalendar } = await import('../src/storage');
  return {
    data,
    web,
    read: () => readOwnCalendar('anna', 'salon'),
    save: (own: boolean) => saveOwnCalendar('anna', 'salon', own),
  };
}

describe.each(['web', 'ios', 'android'])('storage preferences on %s', (os) => {
  it('only enables my calendar for the exact saved flag', async () => {
    const { data, read } = await setup(os);
    expect(await read()).toBe(false);
    for (const value of ['', '0', 'true', ' 1', '1\n', '{"own":']) {
      data.set(calendarKey, value);
      expect(await read()).toBe(false);
    }
    data.set(calendarKey, '1');
    expect(await read()).toBe(true);
  });

  it('keeps the new choice for the session on storage errors and allows a retry', async () => {
    const { data, web, read, save } = await setup(os);
    const error = new Error('Storage unavailable');
    const fail = () => {
      throw error;
    };
    if (os === 'web') {
      web.setItem.mockImplementationOnce(fail);
      web.removeItem.mockImplementationOnce(fail);
    } else {
      secure.setItemAsync.mockRejectedValueOnce(error);
      secure.deleteItemAsync.mockRejectedValueOnce(error);
    }

    await save(true);
    expect(data.has(calendarKey)).toBe(false);
    expect(await read()).toBe(true);
    await save(true);
    expect(data.get(calendarKey)).toBe('1');
    expect(await read()).toBe(true);

    if (os === 'web') web.getItem.mockImplementationOnce(fail);
    else secure.getItemAsync.mockRejectedValueOnce(error);
    expect(await read()).toBe(false);
    expect(await read()).toBe(true);

    await save(false);
    expect(data.get(calendarKey)).toBe('1');
    expect(await read()).toBe(false);
    await save(false);
    expect(data.has(calendarKey)).toBe(false);
    expect(await read()).toBe(false);
  });

  it('reads the last language selected while writes are pending', async () => {
    await setup(os);
    const { readLocale, saveLocale } = await import('../src/storage');
    const writes = [saveLocale('ru'), saveLocale('en'), saveLocale('uk')];
    const restored = readLocale();
    await Promise.all(writes);
    expect(await restored).toBe('uk');
  });

  it('restores the latest choice when the day reopens during a quick toggle', async () => {
    const { read, save } = await setup(os);
    await save(true);
    // DayScreen starts writes without waiting for them before navigating away.
    const writes = [save(false), save(true), save(false)];
    const restored = read();
    await Promise.all(writes);
    expect(await restored).toBe(false);
  });
});
