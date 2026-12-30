import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { DrinkMenuEditor } from '../src/screens/DrinkMenuEditor';
import { SalonDraft } from '../src/screens/SalonDraft';

type ButtonProps = { label: string; a11yLabel?: string; onPress(): void };
const platform = vi.hoisted(() => ({ OS: 'android', select: () => undefined }));
const buttons = new Map<string, ButtonProps>();
type Input = {
  accessibilityLabel: string;
  onChangeText(name: string): void;
  'aria-describedby'?: string;
};
const inputs = new Map<string, Input>();
const messages = new Map<string, string>();
vi.mock('expo-image-picker', () => ({}));
vi.mock('../src/FormScrollView', () => ({
  FormGroup: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('react-native', () => ({
  Platform: platform,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Image: () => null,
  TextInput: (props: Input) => {
    inputs.set(props.accessibilityLabel, props);
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: (props: ButtonProps) => {
    buttons.set(props.a11yLabel ?? props.label, props);
    return null;
  },
  ErrorText: ({ nativeID, children }: { nativeID: string; children: string[] }) => {
    messages.set(nativeID, children.join(''));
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
const s = t.salon;
beforeEach(() => {
  platform.OS = 'android';
  buttons.clear();
  inputs.clear();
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
  act(() =>
    root.render(
      createElement(DrinkMenuEditor, { draft, api, t: words, busy: false, validate: true, errors }),
    ),
  );
}
it.each(LOCALES)('links blank and oversized restored names to their own errors (%s)', (locale) => {
  const words = DICTIONARIES[locale];
  const salon = words.salon;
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
  for (const i of [1, 2]) {
    const field = inputs.get(salon.drinkName + ' ' + i)!;
    expect(field).toMatchObject({
      'aria-invalid': true,
      accessibilityHint: salon.drinkNameError,
      multiline: true,
      maxLength: 30,
    });
    expect(messages.get(field['aria-describedby']!)).toBe('! ' + salon.drinkNameError);
    field.onChangeText('Tea');
  }
  expect(messages.size).toBe(2);
  show(words);
  expect(messages.size).toBe(0);
});

it('distinguishes duplicate drinks by position and keeps the error on the right row', () => {
  draft.change(
    'drinkMenu',
    draft.values.drinkMenu.map((row) => ({ ...row, name: 'Tea' })),
  );
  show(t, { water: 'Invalid' });
  expect(inputs.get(s.drinkName + ' 1')!['aria-describedby']).toBeUndefined();
  expect(messages.get(inputs.get(s.drinkName + ' 2')!['aria-describedby']!)).toBe('! Invalid');
  const remove = [...buttons.values()].filter((button) => button.label === s.photoRemove);
  expect(remove).toHaveLength(2);
  act(() => remove[1]!.onPress());
  act(() => buttons.get(s.photoRemoveYes)!.onPress());
  expect(draft.values.drinkMenu.map((row) => row.key)).toEqual(['tea']);
});
