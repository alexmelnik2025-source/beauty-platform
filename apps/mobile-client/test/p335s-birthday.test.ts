import { isValidElement, act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { knownBirthday } from '../src/birthday';
import { DICTIONARIES } from '../src/i18n';
import { BirthdayRow } from '../src/screens/BirthdayRow';
import { birthdayWords } from '../src/screens/birthdayWords';
import { Button, ErrorText, FieldInput, Pressable } from '../src/ui';

const fieldLayout = vi.fn();
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  View: ({ children, style }: { children: ReactNode; style?: unknown }) => {
    if (
      Array.isArray(children) &&
      children.length === 2 &&
      children.every((child, i) => isValidElement(child) && child.key === ['day', 'month'][i])
    )
      fieldLayout(style);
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

it('does not restore a birthday when an earlier save returns after confirmed removal', async () => {
  const { person, write, render } = await setup('reopened', '01-31');
  let finish!: () => void;
  write.mockImplementationOnce(
    (birthday) =>
      new Promise((resolve) => {
        finish = () => resolve({ ...person, birthday });
      }),
  );
  await open();
  await edit('month', '3');
  await save();
  await act(async () => root.render(null));
  await render(person);
  await open();
  await act(async () => {
    const remove = button(words.remove).onPress;
    remove();
    remove();
  });
  expect(write.mock.calls).toEqual([['03-31'], [null]]);
  expect(knownBirthday(person)).toBeNull();
  await act(async () => finish());
  expect(knownBirthday(person)).toBeNull();
});

it('rejects invalid dates and retries a missing confirmation without losing the draft', async () => {
  const { person, write } = await setup('bad-date', '04-31');
  expect(toggle().accessibilityLabel).toBe(`${words.title}: ${words.empty}`);
  await open();
  await save();
  expect(field('day').error).toBe(words.badDay);
  await edit('day', '31');
  await edit('month', '13');
  await save();
  expect(field('month').error).toBe(words.badMonth);
  await edit('month', '4');
  await save();
  expect(field('day').error).toBe(words.badDay);
  expect(write).not.toHaveBeenCalled();
  await edit('month', '5');
  write.mockResolvedValueOnce(null as never).mockResolvedValueOnce({ id: person.id } as never);
  for (let i = 0; i < 2; i++) {
    await save();
    expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.pl.error.generic);
    expect(field('month').value).toBe('5');
    expect(knownBirthday(person)).toBeNull();
  }
  await save();
  expect(knownBirthday(person)).toBe('05-31');
});

it('stacks the labelled fields at 320 px with double text size', async () => {
  await setup('narrow', '02-29');
  await open();
  expect(fieldLayout).toHaveBeenCalledOnce();
  expect(fieldLayout.mock.calls[0]![0].flexDirection ?? 'column').toBe('column');
  expect(field('day').value).toBe('29');
  expect(field('month').value).toBe('2');
});
