import { DeliverySupplierPicker } from '../src/screens/DeliverySupplierPicker';
import { fill } from '../src/i18n';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { pl as t } from '../src/locales/pl';
// Keep React state and effects real. Capture only mounted native controls and messages.
type Control = {
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean; expanded?: boolean };
  numberOfLines?: number;
  role?: string;
  a11yLabel?: string;
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  value?: boolean | string;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
};
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.accessibilityRole === 'radio' ? props.children : null;
}
function mockContainer({ children }: Control) {
  return children;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: mockContainer,
  Modal: mockContainer,
  KeyboardAvoidingView: mockContainer,
  FlatList: ({
    data,
    renderItem,
    ListEmptyComponent,
  }: {
    data: { value: string; label: string }[];
    renderItem: (row: { item: { value: string; label: string } }) => ReactNode;
    ListEmptyComponent: ReactNode;
  }) =>
    data.length
      ? data.map((item) => createElement(mockContainer, { key: item.value }, renderItem({ item })))
      : ListEmptyComponent,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: mockControl,
  TextInput: mockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: mockControl,
  Pressable: mockControl,
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});
const render = (node: ReactNode) => act(async () => root.render(node));
const messages = () =>
  [...mounted].map(({ children }) => (Array.isArray(children) ? children.join('') : children));
const find = (label: string) =>
  [...mounted].find((c) => (c.label ?? c.accessibilityLabel) === label);
function control(label: string) {
  const item = find(label);
  if (!item) throw new Error('Missing control: ' + label);
  return item;
}
const press = (label: string) =>
  act(async () => {
    const item = control(label);
    expect(item.disabled).not.toBe(true);
    await item.onPress!();
  });
const name = 'Łódź '.repeat(20).trim();
const trigger = t.products.supplier + ': ' + t.products.supplierAll;
const search = fill(t.salon.choiceSearch, { what: t.products.supplier });
const onChange = jest.fn();
async function openPicker() {
  onChange.mockClear();
  await render(
    createElement(DeliverySupplierPicker, {
      t,
      suppliers: [name],
      value: '',
      disabled: false,
      onChange,
    }),
  );
  await press(trigger);
}

it('ignores a delayed search and selection from the previous opening', async () => {
  await openPicker();
  const oldInput = control(search).onChangeText!;
  const oldPress = control(name).onPress!;
  await press(t.salon.choiceClose);
  await press(trigger);
  act(() => {
    oldInput('zzz');
    oldPress();
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(control(search).value).toBe('');
  await press(name);
  expect(onChange.mock.calls).toEqual([[name]]);
});

it('ignores a queued selection after leaving the screen', async () => {
  await openPicker();
  const select = control(name).onPress!;
  await render(null);
  act(() => select());
  expect(onChange).not.toHaveBeenCalled();
});

it('announces no matches, restores all options on whitespace and accepts one tap', async () => {
  await openPicker();
  await act(async () => control(search).onChangeText!('zzz'));
  expect(messages()).toContain(t.salon.choiceNone);
  expect(find(name)).toBeUndefined();
  await act(async () => control(search).onChangeText!('  '));
  expect(control(t.products.supplierAll).accessibilityState?.checked).toBe(true);
  expect(control(name).accessibilityRole).toBe('radio');
  expect(messages()).toContain(name);
  expect([...mounted].every((c) => !c.numberOfLines)).toBe(true);
  const select = control(name).onPress!;
  act(() => {
    select();
    select();
  });
  expect(onChange.mock.calls).toEqual([[name]]);
});
