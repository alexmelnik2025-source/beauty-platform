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
it.each([
  { id: 'missing-save', remove: false, reply: {} },
  { id: 'missing-remove', remove: true, reply: {} },
  { id: 'unchanged-remove', remove: true, reply: { birthday: '01-31' } },
  { id: 'invalid-save', remove: false, reply: { birthday: '02-31' } },
  { id: 'unchanged-save', remove: false, reply: { birthday: '01-31' } },
  { id: 'other-account', remove: false, reply: { id: 'other', birthday: '03-31' } },
])(
  'keeps the date and draft until the server confirms the change ($id)',
  async ({ id, remove, reply }) => {
    const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
    const profile = {
      id,
      receiveVisitSummary: true,
      email: 'a@example.test',
      locale: 'pl' as const,
    };
    const person = { ...profile, birthday: '01-31' };
    const next = remove ? null : '03-31';
    const write = vi
      .spyOn(api, 'setBirthday')
      .mockResolvedValueOnce({ ...profile, ...reply })
      .mockResolvedValueOnce({ ...profile, birthday: next });
    await act(async () =>
      root.render(createElement(BirthdayRow, { api, person, locale: 'pl', t: DICTIONARIES.pl })),
    );
    const toggle = () => vi.mocked(Pressable).mock.lastCall![0];
    const month = () => vi.mocked(FieldInput).mock.lastCall![0];
    const submit = () =>
      act(async () =>
        vi
          .mocked(Button)
          .mock.calls.findLast(([p]) => p.label === (remove ? words.remove : words.save))![0]
          .onPress(),
      );
    await act(async () => toggle().onPress!({} as never));
    if (!remove) await act(async () => month().onChangeText!('3'));
    await submit();
    expect(toggle().accessibilityState?.expanded).toBe(true);
    expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.pl.error.generic);
    expect(knownBirthday(person)).toBe('01-31');
    expect(month().value).toBe(remove ? '1' : '3');
    await submit();
    expect(write.mock.calls).toEqual([[next], [next]]);
    expect(toggle().accessibilityState?.expanded).toBe(false);
    expect(knownBirthday(person)).toBe(next);
  },
);
