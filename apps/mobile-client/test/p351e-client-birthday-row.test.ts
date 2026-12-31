import { isValidElement, act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { knownBirthday } from '../src/birthday';
import { DICTIONARIES } from '../src/i18n';
import { BirthdayRow } from '../src/screens/BirthdayRow';
import { birthdayWords } from '../src/screens/birthdayWords';
import { Button, ErrorText, FieldInput, Pressable } from '../src/ui';

let fontScale = 1;
const fieldLayout = vi.fn();
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale }),
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  View: ({ children, style }: { children: ReactNode; style?: unknown }) => {
    if (
      Array.isArray(children) &&
      children.length === 2 &&
      children.every((child, i) => isValidElement(child) && child.key === ['day', 'month'][i])
    )
      fieldLayout(
        style,
        children.map((child) => child.props.style),
      );
    return children;
  },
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
  fontScale = 1;
  vi.unstubAllGlobals();
});

const words = birthdayWords.pl;
const toggle = () => vi.mocked(Pressable).mock.lastCall![0];
const field = (name: 'day' | 'month') =>
  vi.mocked(FieldInput).mock.calls.findLast(([p]) => p.accessibilityLabel === words[name])![0];
const button = (label: string) =>
  vi.mocked(Button).mock.calls.findLast(([p]) => p.label === label)![0];
const toggleEditor = () => act(async () => toggle().onPress!({} as never));
const edit = (name: 'day' | 'month', value: string) =>
  act(async () => field(name).onChangeText!(value));
const save = () => act(async () => button(words.save).onPress());

async function setup(id: string, birthday?: string) {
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

it('discards an invalid draft on collapse when the profile has no birthday', async () => {
  const { write } = await setup('no-date');
  await toggleEditor();
  await edit('day', '31');
  await edit('month', '2');
  await save();
  expect(field('day').error).toBe(words.badDay);
  await edit('month', '4');
  expect(field('day').error).toBe(words.badDay);
  await toggleEditor();
  expect(toggle().accessibilityLabel).toBe(`${words.title}: ${words.empty}`);
  await toggleEditor();
  for (const name of ['day', 'month'] as const) {
    expect(field(name).value).toBe('');
    expect(field(name).error).toBeUndefined();
  }
  expect(vi.mocked(Button).mock.calls.some(([p]) => p.label === words.remove)).toBe(false);
  expect(write).not.toHaveBeenCalled();
});

it('locks both actions during a save and ignores a late reply after retrying with leap day', async () => {
  vi.useFakeTimers();
  const { person, write } = await setup('timeout', '02-27');
  let finish!: () => void;
  write.mockImplementationOnce(
    (birthday) =>
      new Promise((resolve) => {
        finish = () => resolve({ ...person, birthday });
      }),
  );
  await toggleEditor();
  await edit('day', '28');
  await act(async () => {
    const press = button(words.save).onPress;
    press();
    press();
  });
  expect(write.mock.calls).toEqual([['02-28']]);
  expect(button(words.save).busy).toBe(true);
  expect(button(words.remove).disabled).toBe(true);
  expect(field('day').editable).toBe(false);
  expect(field('month').editable).toBe(false);
  await toggleEditor();
  expect(toggle().accessibilityState?.expanded).toBe(true);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.pl.error.network);
  expect(knownBirthday(person)).toBe('02-27');
  expect(field('day').value).toBe('28');
  expect(field('day').editable).toBe(true);
  expect(button(words.save).busy).toBe(false);
  expect(button(words.remove).disabled).toBe(false);
  await edit('day', '29');
  await save();
  expect(write.mock.calls).toEqual([['02-28'], ['02-29']]);
  expect(toggle().accessibilityState?.expanded).toBe(false);
  await act(async () => finish());
  expect(knownBirthday(person)).toBe('02-29');
  expect(toggle().accessibilityLabel).toContain('29 lutego');
});

it('preserves the draft and month error when text grows at 320 px', async () => {
  const { person, render, write } = await setup('narrow', '02-29');
  await toggleEditor();
  await edit('month', '00');
  await save();
  expect(field('month').error).toBe(words.badMonth);
  expect(fieldLayout.mock.lastCall).toEqual([
    expect.objectContaining({ flexDirection: 'row' }),
    [
      expect.objectContaining({ flex: 1, minWidth: 0 }),
      expect.objectContaining({ flex: 1, minWidth: 0 }),
    ],
  ]);
  fontScale = 2;
  await render({ ...person });
  const [layout, columns] = fieldLayout.mock.lastCall!;
  expect(layout.flexDirection ?? 'column').toBe('column');
  for (const column of columns) expect(column.flex).toBeUndefined();
  expect(field('day').value).toBe('29');
  expect(field('month').value).toBe('00');
  expect(field('month').error).toBe(words.badMonth);
  expect(write).not.toHaveBeenCalled();
});
