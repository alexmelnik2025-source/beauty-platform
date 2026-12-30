import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { PAYMENT_METHODS } from '../src/payment';
import { PaymentMethodPicker } from '../src/screens/PaymentMethodPicker';

type Control = {
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked: boolean; disabled: boolean };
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
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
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

function control(label: string) {
  const found = [...controls].find((c) => (c.accessibilityLabel ?? c.label) === label);
  if (!found) throw new Error('Missing control: ' + label);
  return found;
}

it.each(LOCALES)('labels the remaining amount and each disabled option in %s', async (locale) => {
  const t = DICTIONARIES[locale];
  const label = fill(t.checkout.rest, { amount: '1,01 zł' });
  const onChange = jest.fn();
  await act(async () =>
    root.render(
      createElement(PaymentMethodPicker, { t, label, value: 'blik', disabled: true, onChange }),
    ),
  );
  expect(control(label).accessibilityRole).toBe('radiogroup');
  for (const method of PAYMENT_METHODS) {
    const radio = control(t.visit.paymentMethods[method]);
    expect(radio.accessibilityRole).toBe('radio');
    expect(radio.accessibilityState).toMatchObject({ checked: method === 'blik', disabled: true });
    await act(async () => radio.onPress!());
  }
  expect(onChange).not.toHaveBeenCalled();
});

const t = DICTIONARIES.pl;
const card = t.visit.paymentMethods.card;
const press = (label: string) => act(async () => control(label).onPress!());

it('ignores a double tap across confirmation but allows a later deselection', async () => {
  const clock = jest.spyOn(performance, 'now').mockReturnValue(0);
  const onChange = jest.fn();
  const render = (value: 'card' | null) =>
    act(async () => root.render(createElement(PaymentMethodPicker, { t, value, onChange })));
  await render(null);
  await press(card);
  await render('card');
  clock.mockReturnValue(349);
  await press(card);
  expect(onChange.mock.calls).toEqual([['card']]);
  expect(control(card).accessibilityState?.checked).toBe(true);
  clock.mockReturnValue(350);
  await press(card);
  expect(onChange.mock.calls).toEqual([['card'], [null]]);
});

it('retries an unconfirmed selection only once on a double tap of Save', async () => {
  const clock = jest.spyOn(performance, 'now').mockReturnValue(0);
  const onChange = jest.fn();
  await act(async () =>
    root.render(createElement(PaymentMethodPicker, { t, value: 'cash', onChange })),
  );
  await press(card);
  clock.mockReturnValue(500);
  await press(t.day.tillSave);
  clock.mockReturnValue(600);
  await press(t.day.tillSave);
  expect(onChange.mock.calls).toEqual([['card'], ['card']]);
  clock.mockReturnValue(1000);
  await press(t.day.tillSave);
  expect(onChange).toHaveBeenCalledTimes(3);
});
