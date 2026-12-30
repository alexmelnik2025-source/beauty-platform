import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { knownBirthday } from '../src/birthday';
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
  vi.unstubAllGlobals();
});

const words = birthdayWords.pl;
const toggle = () => vi.mocked(Pressable).mock.lastCall![0];
const field = (name: 'day' | 'month') =>
  vi.mocked(FieldInput).mock.calls.findLast(([p]) => p.accessibilityLabel === words[name])![0];
const button = (label: string) =>
  vi.mocked(Button).mock.calls.findLast(([p]) => p.label === label)![0];
const open = () => act(async () => toggle().onPress!({} as never));
const edit = (name: 'day' | 'month', value: string) =>
  act(async () => field(name).onChangeText!(value));
const save = () => act(async () => button(words.save).onPress());

async function setup(id: string, birthday: string | null) {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const person = {
    id,
    birthday,
    email: 'a@example.test',
    locale: 'pl' as const,
    receiveVisitSummary: true,
  };
  const write = vi
    .spyOn(api, 'setBirthday')
    .mockImplementation(async (next) => ({ ...person, birthday: next }));
  const render = (profile: typeof person) =>
    act(async () =>
      root.render(
        createElement(BirthdayRow, { api, person: profile, locale: 'pl', t: DICTIONARIES.pl }),
      ),
    );
  await render(person);
  return { person, write, render };
}

it('validates empty fields and February 30 before saving leap day without a year', async () => {
  const { write, person } = await setup('empty', null);
  expect(toggle().accessibilityLabel).toBe(`${words.title}: ${words.empty}`);
  await open();
  expect(field('day').value).toBe('');
  expect(field('month').value).toBe('');
  expect(vi.mocked(Button).mock.calls.some(([p]) => p.label === words.remove)).toBe(false);
  await save();
  expect(field('day').error).toBe(words.badDay);
  await edit('day', '30');
  await save();
  expect(field('month').error).toBe(words.badMonth);
  await edit('month', '2');
  await save();
  expect(field('day').error).toBe(words.badDay);
  expect(write).not.toHaveBeenCalled();
  await edit('day', '29');
  expect(field('day').error).toBeUndefined();
  await save();
  expect(write.mock.calls).toEqual([['02-29']]);
  expect(knownBirthday(person)).toBe('02-29');
  expect(toggle().accessibilityLabel).toContain('29 lutego');
  await open();
  expect(field('day').value).toBe('29');
  expect(field('month').value).toBe('2');
});

it('keeps the draft after a failed double tap and retries once', async () => {
  const { write, person } = await setup('retry', '02-28');
  write.mockRejectedValueOnce(new TypeError('offline'));
  await open();
  await edit('day', '29');
  await act(async () => {
    const press = button(words.save).onPress;
    press();
    press();
  });
  expect(write.mock.calls).toEqual([['02-29']]);
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.pl.error.network);
  expect(knownBirthday(person)).toBe('02-28');
  expect(field('day').value).toBe('29');
  await save();
  expect(write.mock.calls).toEqual([['02-29'], ['02-29']]);
  expect(toggle().accessibilityState?.expanded).toBe(false);
  expect(knownBirthday(person)).toBe('02-29');
});

it('only clears a saved leap day through explicit removal', async () => {
  const { write, person } = await setup('remove', '02-29');
  await open();
  await edit('day', '');
  await edit('month', '');
  await save();
  expect(write).not.toHaveBeenCalled();
  expect(knownBirthday(person)).toBe('02-29');
  await act(async () => button(words.remove).onPress());
  expect(write.mock.calls).toEqual([[null]]);
  expect(knownBirthday(person)).toBeNull();
  await open();
  expect(field('day').value).toBe('');
  expect(field('month').value).toBe('');
});

it('keeps a new profile empty when the previous save finishes late', async () => {
  const { write, person, render } = await setup('first', '02-28');
  let finish!: () => void;
  write.mockImplementationOnce(
    (birthday) =>
      new Promise((resolve) => {
        finish = () => resolve({ ...person, birthday });
      }),
  );
  await open();
  await edit('day', '29');
  await save();
  expect(button(words.save).busy).toBe(true);
  expect(button(words.remove).disabled).toBe(true);
  const other = { ...person, id: 'second', birthday: null };
  await render(other);
  await act(async () => finish());
  expect(knownBirthday(person)).toBe('02-29');
  expect(knownBirthday(other)).toBeNull();
  expect(toggle().accessibilityLabel).toBe(`${words.title}: ${words.empty}`);
  await open();
  expect(field('day').value).toBe('');
  expect(field('month').value).toBe('');
});
