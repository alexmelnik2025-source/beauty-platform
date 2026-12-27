import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { DrinkMenuEditor } from '../src/screens/DrinkMenuEditor';
import { SalonDraft } from '../src/screens/SalonDraft';

type Button = { label: string; a11yLabel?: string; onPress(): void | Promise<void> };
type Input = { multiline: boolean; 'aria-invalid': boolean; onChangeText(value: string): void };
const dimensions = { width: 320, fontScale: 1 };
const buttons = new Map<string, Button>();
const inputs = new Map<string, Input>();
const mockPick = jest.fn<() => Promise<object>>();
const mockError = jest.fn((_props: { children: ReactNode }) => null);
function mockContainer({ children }: { children: ReactNode }) {
  return children;
}
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: () => mockPick() }));
jest.mock('../src/FormScrollView', () => ({ FormGroup: mockContainer }));
jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  useWindowDimensions: () => dimensions,
  View: mockContainer,
  Text: () => null,
  Image: () => null,
  TextInput: (props: Input & { accessibilityLabel: string }) => {
    inputs.set(props.accessibilityLabel, props);
    return null;
  },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: (props: Button) => {
    buttons.set(props.a11yLabel ?? props.label, props);
    return null;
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
function show(errors: Record<string, string> = {}) {
  buttons.clear();
  mockError.mockClear();
  act(() =>
    root.render(h(DrinkMenuEditor, { draft, api, t, busy: false, validate: true, errors })),
  );
}
const input = (i: number) => inputs.get(s.drinkName + ' ' + i)!;
const pick = (name: string) => buttons.get(s.photoAdd + ' · ' + name)!.onPress();
beforeEach(() => {
  inputs.clear();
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

it('edits a new drink independently after restoring browser draft keys', () => {
  show();
  buttons.get(s.addDrink)!.onPress();
  show();
  input(3).onChangeText('Coffee');
  expect(draft.values.drinkMenu.map((row) => row.name)).toEqual(['Tea', 'Water', 'Coffee']);
});

it.each([1, 2])('wraps a full length drink name at 320 points and font scale %s', (scale) => {
  dimensions.fontScale = scale;
  draft.change('drinkMenu', [{ ...tea, name: 'W'.repeat(30) }]);
  show();
  expect(input(1).multiline).toBe(true);
});

it('keeps a valid name valid when photo access fails and announces the affected action', async () => {
  mockPick.mockRejectedValueOnce(new Error());
  show();
  await act(async () => {
    await pick('Tea');
  });
  expect(input(1)['aria-invalid']).toBe(false);
  expect([...buttons.keys()]).toContain(s.photoAdd + ' · Tea. ' + s.photoNoAccess);
});

it('reports both blank name and photo access failure', async () => {
  draft.change('drinkMenu', [{ ...tea, name: '' }]);
  mockPick.mockRejectedValueOnce(new Error());
  show();
  await act(async () => {
    await pick('1');
  });
  const errors = mockError.mock.calls.map(([props]) => props.children).flat();
  expect(errors).toContain(s.drinkNameError);
  expect(errors).toContain(s.photoNoAccess);
});

it('serializes picker launches across rows and allows retry after cancellation', async () => {
  mockPick.mockResolvedValue({ canceled: true });
  show();
  await act(async () => {
    await Promise.all([pick('Tea'), pick('Water')]);
  });
  expect(mockPick).toHaveBeenCalledTimes(1);
  await act(async () => {
    await pick('Water');
  });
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
  await act(async () => {
    await buttons.get(s.changeDrinkPhoto + ' · Tea. ' + t.error.network)!.onPress();
  });
  show(errors);
  expect(buttons.has(s.changeDrinkPhoto + ' · Tea')).toBe(true);
  expect(buttons.has(s.changeDrinkPhoto + ' · Water. ' + t.error.network)).toBe(true);
});

it('does not mark the name invalid for an unsupported photo format', () => {
  show({ [tea.key]: s.drinkPhotoFormat });
  expect(input(1)['aria-invalid']).toBe(false);
});

it('allows adding the first drink to an empty menu', () => {
  draft.change('drinkMenu', []);
  show();
  expect(inputs.size).toBe(0);
  buttons.get(s.addDrink)!.onPress();
  show();
  expect(input(1)['aria-invalid']).toBe(true);
  input(1).onChangeText('Tea');
  show();
  expect(input(1)['aria-invalid']).toBe(false);
});
