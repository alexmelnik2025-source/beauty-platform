import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const { platform, secure } = vi.hoisted(() => ({
  platform: { OS: 'web' },
  secure: {
    getItem: vi.fn(),
    getItemAsync: vi.fn(),
    setItemAsync: vi.fn(),
    deleteItemAsync: vi.fn(),
  },
}));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-secure-store', () => secure);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.resetModules();
});

// The first import also compiles the module.
beforeAll(() => import('../src/storage'), 30_000);

const own = (userId: string) => `beauty.business.theme.${userId}`;
const open = 'beauty.business.theme';

function device(os: string, start: [string, string][] = []) {
  platform.OS = os;
  const values = new Map(start);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
  secure.getItem.mockImplementation((key: string) => values.get(key) ?? null);
  secure.getItemAsync.mockImplementation(async (key: string) => values.get(key) ?? null);
  secure.setItemAsync.mockImplementation(
    async (key: string, value: string) => void values.set(key, value),
  );
  secure.deleteItemAsync.mockImplementation(async (key: string) => void values.delete(key));
  return values;
}

describe.each(['web', 'ios', 'android'])('the theme of each person on %s', (os) => {
  it('keeps the choices of two people on one phone apart', async () => {
    const values = device(os);
    const { readOpenTheme, readTheme, saveOpenTheme, saveTheme } = await import('../src/storage');

    expect(await readTheme('owner')).toBe('Classic');
    expect(readOpenTheme()).toBe('Classic');
    expect(await saveTheme('owner', 'Graphite')).toBe(true);
    expect(await readTheme('owner')).toBe('Graphite');
    expect(await readTheme('specialist')).toBe('Classic');
    // The next start paints the owner's colours before the server answers.
    expect(readOpenTheme()).toBe('Graphite');

    // The owner signs out: their own choice waits for them, the sign-in screen is the usual one.
    expect(await saveOpenTheme(null)).toBe(true);
    expect(readOpenTheme()).toBe('Classic');
    expect(await saveTheme('specialist', 'Matcha')).toBe(true);
    expect(await readTheme('owner')).toBe('Graphite');
    expect(await readTheme('specialist')).toBe('Matcha');
    expect(Object.fromEntries(values)).toEqual({
      [own('owner')]: 'Graphite',
      [own('specialist')]: 'Matcha',
      [open]: 'Matcha',
    });
  });

  it('goes back to Classic', async () => {
    device(os, [
      [own('owner'), 'Midnight'],
      [open, 'Midnight'],
    ]);
    const { readOpenTheme, readTheme, saveTheme } = await import('../src/storage');
    expect(readOpenTheme()).toBe('Midnight');
    await saveTheme('owner', 'Classic');
    expect(await readTheme('owner')).toBe('Classic');
    expect(readOpenTheme()).toBe('Classic');
  });

  it('opens in Classic when the saved value is unknown or unreadable', async () => {
    device(os, [
      [own('owner'), 'Sand'],
      [open, '{}'],
    ]);
    const { readOpenTheme, readTheme, saveTheme } = await import('../src/storage');
    expect(await readTheme('owner')).toBe('Classic');
    expect(readOpenTheme()).toBe('Classic');
    const blocked = () => {
      throw new Error('Storage blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    for (const call of Object.values(secure)) call.mockImplementation(blocked);
    expect(await readTheme('owner')).toBe('Classic');
    expect(readOpenTheme()).toBe('Classic');
    // The screen says that the choice was not kept.
    expect(await saveTheme('owner', 'Lagoon')).toBe(false);
  });
});
