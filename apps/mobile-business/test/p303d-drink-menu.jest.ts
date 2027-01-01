import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { DrinkMenuEditor } from '../src/screens/DrinkMenuEditor';
import { SalonDraft } from '../src/screens/SalonDraft';

type Button = {
  label: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  onPress(): void | Promise<void>;
};
type Input = {
  maxLength: number;
  value: string;
  'aria-invalid': boolean;
  onChangeText(value: string): void;
};
const dimensions = { width: 320, fontScale: 1 };
const buttons = new Map<string, Button>();
let mockInput: Input | null = null;
const mockPick = jest.fn<() => Promise<object>>();
const mockError = jest.fn((_props: { children: ReactNode }) => null);
function mockContainer({ children }: { children: ReactNode }) {
  return children;
}
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: () => mockPick() }));
jest.mock('../src/FormScrollView', () => ({ FormGroup: mockContainer }));
jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  StyleSheet: { create: (styles: object) => styles, absoluteFill: {} },
  BackHandler: { addEventListener: () => ({ remove() {} }) },
  Modal: mockContainer,
  KeyboardAvoidingView: mockContainer,
  ScrollView: mockContainer,
  useWindowDimensions: () => dimensions,
  View: mockContainer,
  Text: () => null,
  Image: () => null,
  TextInput: (props: Input) => {
    mockInput = props;
    return null;
  },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: (props: Button) => {
    buttons.set(props.a11yLabel ?? props.label, props);
    return null;
  },
  Pressable: (props: Button & { children: ReactNode }) => {
    buttons.set(props.accessibilityLabel!, props);
    return props.children;
  },
  ErrorText: (props: { children: ReactNode }) => mockError(props),
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const t = DICTIONARIES.ru;
const s = t.salon;
const tea = { key: 'new-1', name: 'Tea', photoUrl: null };
const water = { key: 'new-2', name: 'Water', photoUrl: null };
let draft: SalonDraft;
const w = t.settings.questions;
function show(errors: Record<string, string> = {}) {
  buttons.clear();
  mockInput = null;
  mockError.mockClear();
  act(() =>
    root.render(h(DrinkMenuEditor, { draft, api, t, busy: false, validate: true, errors })),
  );
}
/** Press something and draw the section again, as the salon screen does. */
async function press(label: string, errors?: Record<string, string>) {
  await act(async () => {
    await buttons.get(label)!.onPress();
  });
  show(errors);
}
const open = (name: string, errors?: Record<string, string>) =>
  press(w.drink + ': ' + name, errors);
const texts = () =>
  mockError.mock.calls.map(([props]) => ([] as ReactNode[]).concat(props.children).join(''));
beforeEach(() => {
  dimensions.fontScale = 1;
  mockPick.mockReset();
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  draft = SalonDraft.restore({ name: 'Studio' } as Location, { drinkMenu: [tea, water] });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('edits a new drink independently after restoring browser draft keys', async () => {
  show();
  await press(s.addDrink);
  mockInput!.onChangeText('Coffee');
  expect(draft.values.drinkMenu.map((row) => row.name)).toEqual(['Tea', 'Water', 'Coffee']);
});

it('leaves nothing behind a tile added by mistake', async () => {
  show();
  await press(s.addDrink);
  expect(draft.values.drinkMenu).toHaveLength(3);
  await press(t.settings.close);
  expect(draft.values.drinkMenu).toEqual([tea, water]);
  expect(mockInput).toBeNull();
});

it.each([1, 2])('bounds a full length drink name at font scale %s', async (scale) => {
  dimensions.fontScale = scale;
  const name = 'W'.repeat(30);
  draft.change('drinkMenu', [{ ...tea, name }]);
  show();
  await open(name);
  expect(mockInput).toMatchObject({ value: name, maxLength: 30, 'aria-invalid': false });
});

it('keeps a valid name valid when photo access fails and says so in the sheet', async () => {
  mockPick.mockRejectedValueOnce(new Error());
  show();
  await open('Tea');
  await press(w.addPhoto);
  expect(mockInput!['aria-invalid']).toBe(false);
  expect(texts()).toEqual(['! ' + s.photoNoAccess]);
});

it('reports both blank name and photo access failure', async () => {
  draft.change('drinkMenu', [{ ...tea, name: '' }]);
  mockPick.mockRejectedValueOnce(new Error());
  show();
  expect(texts()).toEqual(['! ' + w.newDrink + ': ' + s.drinkNameError]);
  await open(w.newDrink);
  await press(w.addPhoto);
  expect(texts()).toEqual(['! ' + s.drinkNameError, '! ' + s.photoNoAccess]);
});

it('opens one picker on a double tap and allows retry after cancellation', async () => {
  mockPick.mockResolvedValue({ canceled: true });
  show();
  await open('Tea');
  const pick = buttons.get(w.addPhoto)!.onPress;
  await act(async () => {
    await Promise.all([pick(), pick()]);
  });
  expect(mockPick).toHaveBeenCalledTimes(1);
  show();
  await press(w.addPhoto);
  expect(mockPick).toHaveBeenCalledTimes(2);
});

it('clears the failed upload warning only for a replaced photo', async () => {
  const errors = { [tea.key]: t.error.network, [water.key]: t.error.network };
  draft.change(
    'drinkMenu',
    [tea, water].map((row) => ({ ...row, photo: { uri: 'old' } })),
  );
  mockPick.mockResolvedValue({ assets: [{ uri: 'new' }] });
  show(errors);
  expect(texts()).toHaveLength(2);
  await open('Tea', errors);
  await press(s.changeDrinkPhoto, errors);
  expect(texts()).toEqual([]);
  await press(t.settings.done, errors);
  expect(texts()).toEqual(['! Water: ' + t.error.network]);
});

it('does not mark the name invalid for an unsupported photo format', async () => {
  const errors = { [tea.key]: s.drinkPhotoFormat };
  show(errors);
  await open('Tea', errors);
  expect(mockInput!['aria-invalid']).toBe(false);
  expect(texts()).toEqual(['! ' + s.drinkPhotoFormat]);
});

it('moves and removes the open drink', async () => {
  show();
  await open('Tea');
  await press(t.services.down.replace('{name}', 'Tea'));
  expect(draft.values.drinkMenu).toEqual([water, tea]);
  await press(w.remove);
  expect(draft.values.drinkMenu).toEqual([water]);
  expect(mockInput).toBeNull();
});

it('allows adding the first drink to an empty menu', async () => {
  draft.change('drinkMenu', []);
  show();
  expect(mockInput).toBeNull();
  await press(s.addDrink);
  expect(mockInput!['aria-invalid']).toBe(true);
  act(() => mockInput!.onChangeText('Tea'));
  show();
  expect(mockInput!['aria-invalid']).toBe(false);
});
