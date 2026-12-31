import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { type PaymentMethod } from '../src/payment';
import { PaymentMethodPicker } from '../src/screens/PaymentMethodPicker';

type Control = {
  style?: StyleProp<ViewStyle>;
  'aria-checked'?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked: boolean; disabled?: boolean };
  label?: string;
  onPress?: () => void;
  children?: ReactNode;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 1 }),
  View: MockControl,
  Text: () => null,
}));
jest.mock('../src/ui', () => ({ colors: {}, Pressable: MockControl, Button: MockControl }));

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
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

jest.mock('../src/payment', () => ({
  ...jest.requireActual<object>('../src/payment'),
  get PAYMENT_METHODS() {
    return methods;
  },
}));
let methods: PaymentMethod[];
const byRole = (role: string) => [...controls].filter((c) => c.accessibilityRole === role);

async function render(options: PaymentMethod[], value: PaymentMethod | null, t = DICTIONARIES.pl) {
  methods = options;
  const onChange = jest.fn();
  await act(async () => root.render(createElement(PaymentMethodPicker, { t, value, onChange })));
  return onChange;
}

it('offers no payment or save action when there are no methods', async () => {
  const onChange = await render([], null);
  expect(byRole('radiogroup')).toHaveLength(1);
  expect(byRole('radio')).toHaveLength(0);
  expect([...controls].some((c) => c.onPress)).toBe(false);
  expect(onChange).not.toHaveBeenCalled();
});

it.each(LOCALES)('announces the only option in %s without preselecting it', async (locale) => {
  const t = DICTIONARIES[locale];
  const onChange = await render(['transfer'], null, t);
  expect(byRole('radiogroup')).toMatchObject([{ accessibilityLabel: t.visit.paymentMethod }]);
  const radio = () => byRole('radio');
  expect(radio()).toMatchObject([
    {
      accessibilityLabel: t.visit.paymentMethods.transfer,
      accessibilityState: { checked: false },
      'aria-checked': false,
    },
  ]);
  expect(onChange).not.toHaveBeenCalled();
  await act(async () => radio()[0]!.onPress!());
  expect(onChange.mock.calls).toEqual([['transfer']]);
  expect(radio()).toMatchObject([{ accessibilityState: { checked: true }, 'aria-checked': true }]);
});

it('keeps the only method cleared on a double tap before confirmation', async () => {
  const clock = jest.spyOn(performance, 'now').mockReturnValue(100);
  const onChange = await render(['cash'], 'cash');
  const press = () => act(async () => byRole('radio')[0]!.onPress!());
  await press();
  clock.mockReturnValue(200);
  await press();
  expect(onChange.mock.calls).toEqual([[null]]);
  expect(byRole('radio')).toMatchObject([
    { accessibilityState: { checked: false }, 'aria-checked': false },
  ]);
});

it('stacks methods within the available width at 320 px with normal text', async () => {
  await render(['cash', 'transfer'], null);
  const [group] = byRole('radiogroup');
  expect(StyleSheet.flatten(group!.style)?.flexDirection ?? 'column').toBe('column');
  const radios = byRole('radio');
  expect(radios).toHaveLength(2);
  for (const radio of radios) expect(StyleSheet.flatten(radio.style)?.maxWidth).toBe('100%');
});
