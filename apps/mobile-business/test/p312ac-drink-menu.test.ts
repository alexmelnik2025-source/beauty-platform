import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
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
const errors: string[] = [];
let type: (name: string) => void;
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
  TextInput: (props: { onChangeText(name: string): void }) => {
    type = props.onChangeText;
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
  ErrorText: ({ children }: { children: ReactNode }) => {
    errors.push(([] as ReactNode[]).concat(children).join(''));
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

function show(words = t, failed: Record<string, string> = {}) {
  buttons.clear();
  errors.length = 0;
  act(() =>
    root.render(
      createElement(DrinkMenuEditor, {
        draft,
        api,
        t: words,
        busy: false,
        validate: true,
        errors: failed,
      }),
    ),
  );
}
const press = (label: string) => act(() => buttons.get(label)!.onPress());
const w = t.settings.questions;
function open(name: string, words = t, failed?: Record<string, string>) {
  press(words.settings.questions.drink + ': ' + name);
  show(words, failed);
}
const names = () => draft.values.drinkMenu.map((row) => row.name);

it('keeps the last keystroke when adding a drink before the next render', () => {
  show();
  open('Tea');
  type('Green tea');
  press(s.addDrink);
  expect(names()).toEqual(['Green tea', 'Water', '']);
});

it('moves the edited drink without losing its new name', () => {
  show();
  open('Tea');
  type('Green tea');
  press(fill(t.services.down, { name: 'Tea' }));
  expect(names()).toEqual(['Water', 'Green tea']);
});

it('keeps an edit made right before removing another drink', () => {
  show();
  open('Tea');
  type('Green tea');
  press(t.settings.done);
  show();
  open('Water');
  press(w.remove);
  expect(names()).toEqual(['Green tea']);
});

it.each(LOCALES)('%s names the drink whose photo has a wrong format', (locale) => {
  const words = DICTIONARIES[locale];
  const salon = words.salon;
  draft.change(
    'drinkMenu',
    draft.values.drinkMenu.map((row) => ({ ...row, photo: { uri: 'file://' + row.key } })),
  );
  const failed = { tea: salon.drinkPhotoFormat };
  show(words, failed);
  expect(errors).toEqual(['! Tea: ' + salon.drinkPhotoFormat]);
  open('Tea', words, failed);
  expect(errors).toEqual(['! ' + salon.drinkPhotoFormat]);
  expect(buttons.has(salon.changeDrinkPhoto)).toBe(true);
});

it('does not restore a removed drink on a queued move', () => {
  show();
  open('Water');
  const up = buttons.get(fill(t.services.up, { name: 'Water' }))!;
  press(w.remove);
  act(() => up.onPress());
  expect(names()).toEqual(['Tea']);
});
