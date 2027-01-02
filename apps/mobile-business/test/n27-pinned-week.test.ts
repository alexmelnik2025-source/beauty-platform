import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-secure-store', () => ({}));

const saved = new Map<string, string>();
beforeEach(() => {
  saved.clear();
  vi.resetModules();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  });
});
const open = () => import('../src/storage');

it('keeps the pinned week for the person who pinned it, also after a restart', async () => {
  let storage = await open();
  expect(storage.knownPinnedWeek(null)).toBeUndefined();
  expect(storage.knownPinnedWeek('ola')).toBeUndefined();
  expect(await storage.readPinnedWeek('ola')).toBe(false);
  expect(await storage.savePinnedWeek('ola', true)).toBe(true);
  vi.resetModules();
  storage = await open();
  expect(await storage.readPinnedWeek('ola')).toBe(true);
  expect(storage.knownPinnedWeek('ola')).toBe(true);
  expect(await storage.readPinnedWeek('jan')).toBe(false);
  await storage.savePinnedWeek('ola', false);
  vi.resetModules();
  expect(await (await open()).readPinnedWeek('ola')).toBe(false);
  // Each restart loads the module anew, which a busy machine does slowly.
}, 20_000);

it('keeps the choice of this session when the device cannot save it', async () => {
  const storage = await open();
  const reading = storage.readPinnedWeek('ola');
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new Error('private mode');
    },
  });
  expect(await storage.savePinnedWeek('ola', true)).toBe(false);
  expect(await reading).toBe(true);
  expect(await storage.readPinnedWeek('ola')).toBe(true);
}, 20_000);
