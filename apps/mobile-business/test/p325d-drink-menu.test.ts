import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { DrinkMenuEditor } from '../src/screens/DrinkMenuEditor';
import { SalonDraft } from '../src/screens/SalonDraft';

type ButtonProps = {
  label: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  onPress(): void;
};
const platform = vi.hoisted(() => ({ OS: 'android', select: () => undefined }));
const buttons = new Map<string, ButtonProps>();
type Input = {
  accessibilityLabel: string;
  onChangeText(name: string): void;
  'aria-describedby'?: string;
};
let mockInput: Input | null = null;
const messages = new Map<string, string>();
vi.mock('expo-image-picker', () => ({}));
vi.mock('../src/FormScrollView', () => ({
  FormGroup: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('react-native', () => ({
  Platform: platform,
  StyleSheet: { create: (styles: object) => styles, absoluteFill: {} },
  BackHandler: { addEventListener: () => ({ remove() {} }) },
  Modal: ({ children }: { children: ReactNode }) => children,
  KeyboardAvoidingView: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Image: () => null,
  TextInput: (props: Input) => {
    mockInput = props;
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: (props: ButtonProps) => {
    buttons.set(props.a11yLabel ?? props.label, props);
    return null;
  },
  Pressable: (props: ButtonProps & { children: ReactNode }) => {
    buttons.set(props.accessibilityLabel!, props);
    return props.children;
  },
  ErrorText: ({ nativeID, children }: { nativeID?: string; children: string[] }) => {
    messages.set(nativeID ?? children.join(''), children.join(''));
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let draft: SalonDraft;
const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
const t = DICTIONARIES.ru;
beforeEach(() => {
  platform.OS = 'android';
  buttons.clear();
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  draft = SalonDraft.restore({ name: 'Studio' } as Location, {
    drinkMenu: [
      { key: 'tea', name: 'Tea', photoUrl: null },
      { key: 'water', name: 'Water', photoUrl: null },
    ],
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function show(words = t, errors: Record<string, string> = {}) {
  messages.clear();
  buttons.clear();
  act(() =>
    root.render(
      createElement(DrinkMenuEditor, { draft, api, t: words, busy: false, validate: true, errors }),
    ),
  );
}
const press = (label: string) => act(() => buttons.get(label)!.onPress());
it.each(LOCALES)('links blank and oversized restored names to their own errors (%s)', (locale) => {
  const words = DICTIONARIES[locale];
  const { drinkNameError } = words.salon;
  const w = words.settings.questions;
  const limit = 'Я'.repeat(30);
  draft.change(
    'drinkMenu',
    ['  \t', limit + 'a', ' ' + limit + ' '].map((name, i) => ({
      key: String(i),
      name,
      photoUrl: null,
    })),
  );
  show(words);
  expect([...messages.values()]).toEqual([
    `! ${w.newDrink}: ${drinkNameError}`,
    `! ${limit}a: ${drinkNameError}`,
  ]);
  for (const name of [w.newDrink, limit + 'a']) {
    press(w.drink + ': ' + name);
    show(words);
    expect(mockInput).toMatchObject({
      'aria-invalid': true,
      accessibilityHint: drinkNameError,
      maxLength: 30,
    });
    expect(messages.get(mockInput!['aria-describedby']!)).toBe('! ' + drinkNameError);
    mockInput!.onChangeText('Tea');
    show(words);
    expect(mockInput).toMatchObject({ 'aria-invalid': false });
    press(words.settings.done);
    show(words);
  }
  expect(messages.size).toBe(0);
});

it('distinguishes duplicate drinks by position and keeps the error on the right one', () => {
  draft.change(
    'drinkMenu',
    draft.values.drinkMenu.map((row) => ({ ...row, name: 'Tea' })),
  );
  const errors = { water: 'Invalid' };
  const w = t.settings.questions;
  show(t, errors);
  expect([...messages.values()]).toEqual(['! Tea · 2: Invalid']);
  press(w.drink + ': Tea · 2');
  show(t, errors);
  expect(messages.get(mockInput!['aria-describedby']!)).toBe('! Invalid');
  press(w.remove);
  expect(draft.values.drinkMenu.map((row) => row.key)).toEqual(['tea']);
});
