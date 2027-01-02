import { beforeEach, expect, it, jest } from '@jest/globals';

const mockSaved = new Map<string, string>();
const mockScheme = jest.fn();
const mockPlatform = { OS: 'ios', select: () => ({}) };
jest.mock('react-native', () => ({
  Appearance: { setColorScheme: (value: string) => mockScheme(value) },
  Platform: mockPlatform,
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('expo-secure-store', () => ({
  getItem: (key: string) => {
    if (mockSaved.has('broken')) throw new Error('locked');
    return mockSaved.get(key) ?? null;
  },
  setItem: (key: string, value: string) => {
    if (mockSaved.has('broken')) throw new Error('locked');
    mockSaved.set(key, value);
  },
}));

const KEY = 'beauty.client.theme';
/** The app started anew: modules forget, the phone's storage does not. */
function start() {
  jest.resetModules();
  const choice = jest.requireActual<typeof import('../src/themeChoice')>('../src/themeChoice');
  const theme = jest.requireActual<typeof import('../src/theme')>('../src/theme');
  return { ...choice, colors: theme.colors, getTheme: theme.getTheme, first: choice.startTheme() };
}

beforeEach(() => {
  mockSaved.clear();
  mockScheme.mockClear();
  mockPlatform.OS = 'ios';
});

it('starts in Classic and leaves the phone alone', () => {
  const app = start();
  expect(app.first).toBe('Classic');
  expect(app.colors.accent).toBe('#111111');
  expect(mockScheme).not.toHaveBeenCalled();
  expect(mockSaved.size).toBe(0);
});

it('shows the chosen theme at once and after a restart, under one key', () => {
  const app = start();
  expect(app.chooseTheme('Midnight')).toBe('Midnight');
  expect(app.colors.dark).toBe(true);
  expect([...mockSaved]).toEqual([[KEY, 'Midnight']]);
  expect(mockScheme.mock.calls).toEqual([['dark']]);

  const again = start();
  expect(again.first).toBe('Midnight');
  expect(again.getTheme()).toBe('Midnight');
  expect(again.colors.dark).toBe(true);
  again.chooseTheme('Matcha');
  expect(again.colors.accent).toBe('#52674A');
  expect(mockScheme.mock.calls.at(-1)).toEqual(['light']);
  expect([...mockSaved]).toEqual([[KEY, 'Matcha']]);
});

it.each(['', 'midnight', 'Neon', '#111111'])('reads the unknown value %j as Classic', (value) => {
  mockSaved.set(KEY, value);
  expect(start().first).toBe('Classic');
});

it('keeps working when the storage does not answer', () => {
  mockSaved.set('broken', '1');
  const app = start();
  expect(app.first).toBe('Classic');
  expect(app.chooseTheme('Graphite')).toBe('Graphite');
  expect(app.colors.dark).toBe(true);
});
