import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { birthdayFields, birthdayText, knownBirthday } from '../src/birthday';
import { DICTIONARIES } from '../src/i18n';
import { BirthdayRow } from '../src/screens/BirthdayRow';
import { birthdayWords } from '../src/screens/birthdayWords';
import { Button, ErrorText, FieldInput, Pressable } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: vi.fn(() => null),
  FieldInput: vi.fn(() => null),
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  colors: {},
}));
// The leaf controls render no DOM. React still owns effects, updates and unmounting.
const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
function createTestRoot() {
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
}
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const row = () => vi.mocked(Pressable).mock.lastCall![0];
const fields = () =>
  vi
    .mocked(FieldInput)
    .mock.calls.slice(-2)
    .map(([props]) => props);
const save = async (label: string) => {
  const button = vi.mocked(Button).mock.calls.findLast(([props]) => props.label === label)![0];
  await act(async () => button.onPress());
};

it('ignores a full future birth date instead of extracting a recurring birthday', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-15T12:00:00Z'));
  const birthday = '2028-02-29';
  expect(knownBirthday({ id: 'future-year', birthday })).toBeNull();
  expect(birthdayFields(birthday)).toEqual({ day: '', month: '' });
  expect(birthdayText(birthday, 'en')).toBeNull();
});

it('announces only confirmed dates across a failed first save and a language change', async () => {
  // February 29 is a valid recurring birthday even in January of a non-leap year.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-15T12:00:00Z'));
  const person = { id: 'first-birthday', birthday: null };
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const write = vi
    .spyOn(api, 'setBirthday')
    .mockRejectedValueOnce(new Error('save failed'))
    .mockResolvedValueOnce({
      ...person,
      birthday: '02-29',
      email: 'a@example.test',
      locale: 'pl',
      receiveVisitSummary: true,
    });
  const render = (locale: 'pl' | 'en') =>
    act(async () => {
      root.render(createElement(BirthdayRow, { api, person, locale, t: DICTIONARIES[locale] }));
    });
  const { pl, en } = birthdayWords;
  await render('pl');
  expect(row()).toMatchObject({
    accessibilityRole: 'button',
    accessibilityLabel: `${pl.title}: ${pl.empty}`,
    accessibilityState: { expanded: false },
  });
  await act(async () => row().onPress!({} as never));
  expect(fields()).toMatchObject([
    { accessibilityLabel: pl.day, value: '' },
    { accessibilityLabel: pl.month, value: '' },
  ]);
  await act(async () => {
    const [day, month] = fields();
    day!.onChangeText!('29');
    month!.onChangeText!('2');
  });
  await save(pl.save);
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.pl.error.generic);
  expect(knownBirthday(person)).toBeNull();

  await render('en');
  expect(row()).toMatchObject({
    accessibilityLabel: `${en.title}: ${en.empty}`,
    accessibilityState: { expanded: true },
  });
  expect(fields()).toMatchObject([
    { accessibilityLabel: en.day, value: '29', editable: true },
    { accessibilityLabel: en.month, value: '2', editable: true },
  ]);
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.en.error.generic);
  await save(en.save);
  expect(write.mock.calls).toEqual([['02-29'], ['02-29']]);
  expect(knownBirthday(person)).toBe('02-29');
  expect(row()).toMatchObject({
    accessibilityLabel: `${en.title}: ${en.set.replace('{date}', '29 February')}`,
    accessibilityState: { expanded: false },
  });
});
