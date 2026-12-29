import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { DrinkMenuEditor } from '../src/screens/DrinkMenuEditor';
import { SalonDraft } from '../src/screens/SalonDraft';

type ButtonProps = { label: string; a11yLabel?: string; onPress(): void };
const platform = vi.hoisted(() => ({ OS: 'android', select: () => undefined }));
const buttons = new Map<string, ButtonProps>();
const inputs = new Map<string, (name: string) => void>();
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
  TextInput: (props: { accessibilityLabel: string; onChangeText(name: string): void }) => {
    inputs.set(props.accessibilityLabel, props.onChangeText);
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: (props: ButtonProps) => {
    buttons.set(props.a11yLabel ?? props.label, props);
    return null;
  },
  ErrorText: () => null,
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
  act(() =>
    root.render(
      createElement(DrinkMenuEditor, { draft, api, t: words, busy: false, validate: true, errors }),
    ),
  );
}
const press = (label: string) => act(() => buttons.get(label)!.onPress());
const rename = () => inputs.get(s.drinkName + ' 1')!('Green tea');
const names = () => draft.values.drinkMenu.map((row) => row.name);

it('keeps the last keystroke when adding a drink before the next render', () => {
  show();
  rename();
  press(s.addDrink);
  expect(names()).toEqual(['Green tea', 'Water', '']);
});

it('moves the edited drink without losing its new name', () => {
  show();
  rename();
  press(fill(t.services.down, { name: 'Tea' }));
  expect(names()).toEqual(['Water', 'Green tea']);
});

it('keeps edits to other drinks when confirming removal before rerender', () => {
  show();
  press(s.photoRemove + ' · Water');
  rename();
  press(s.photoRemoveYes);
  expect(names()).toEqual(['Green tea']);
});

it.each(LOCALES)('%s announces the format error on the affected photo button', (locale) => {
  const words = DICTIONARIES[locale];
  const salon = words.salon;
  draft.change(
    'drinkMenu',
    draft.values.drinkMenu.map((row) => ({ ...row, photo: { uri: 'file://' + row.key } })),
  );
  show(words, { tea: salon.drinkPhotoFormat });
  expect(buttons.has(salon.changeDrinkPhoto + ' · Tea. ' + salon.drinkPhotoFormat)).toBe(true);
  expect(buttons.has(salon.changeDrinkPhoto + ' · Water')).toBe(true);
});

it('does not restore a removed drink on a queued move', () => {
  show();
  press(s.photoRemove + ' · Water');
  press(s.photoRemoveYes);
  press(fill(t.services.up, { name: 'Water' }));
  expect(names()).toEqual(['Tea']);
});

it('keeps the web replacement button name stable after a format error', () => {
  platform.OS = 'web';
  draft.change('drinkMenu', [
    { key: 'tea', name: 'Tea', photoUrl: null, photo: { uri: 'file://tea' } },
  ]);
  show(t, { tea: s.drinkPhotoFormat });
  expect(buttons.has(s.changeDrinkPhoto + ' · Tea')).toBe(true);
});
