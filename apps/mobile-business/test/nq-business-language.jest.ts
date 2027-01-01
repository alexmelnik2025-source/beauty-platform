import { afterEach, expect, it, jest } from '@jest/globals';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetModules();
});

it.each(['ru-RU', 'uk-UA', 'en-US'])('opens in Polish on a new %s phone', async (locale) => {
  const options = new Intl.DateTimeFormat().resolvedOptions();
  jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ ...options, locale });
  const secure = await import('expo-secure-store');
  jest.mocked(secure.getItemAsync).mockResolvedValue(null);
  const { readLocale } = await import('../src/storage');
  await expect(readLocale()).resolves.toBe('pl');
});

it.each([
  ['lt-LT', 'lt'],
  ['de-AT', 'de'],
  ['fr-FR', 'fr'],
  ['es-ES', 'es'],
  ['it-IT', 'it'],
  ['pt-PT', 'pt'],
  ['cs-CZ', 'cs'],
  ['el-GR', 'el'],
  ['ja-JP', 'pl'],
])('opens a new %s phone in %s', async (phone, locale) => {
  const options = new Intl.DateTimeFormat().resolvedOptions();
  jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ ...options, locale: phone });
  const secure = await import('expo-secure-store');
  jest.mocked(secure.getItemAsync).mockResolvedValue(null);
  const { readLocale } = await import('../src/storage');
  await expect(readLocale()).resolves.toBe(locale);
});

it.each([
  'pl',
  'en',
  'uk',
  'ru',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
] as const)('restores a saved %s selection on a new launch', async (locale) => {
  const device = new Map<string, string>();
  const secure = await import('expo-secure-store');
  jest.mocked(secure.setItemAsync).mockImplementation(async (key, value) => {
    device.set(key, value);
  });
  await (await import('../src/storage')).saveLocale(locale);
  jest.resetModules();
  const restored = await import('expo-secure-store');
  jest.mocked(restored.getItemAsync).mockImplementation(async (key) => device.get(key) ?? null);
  await expect((await import('../src/storage')).readLocale()).resolves.toBe(locale);
});
