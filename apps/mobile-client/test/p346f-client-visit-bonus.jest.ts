import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Text, type GestureResponderEvent } from 'react-native';
import { ClientApi, type Hold } from '../src/api';
import { formatPrice } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { SoftButton } from '../src/screens/booking/SoftButton';
import { VisitBonus } from '../src/screens/booking/VisitBonus';

jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    View: children,
    Text: jest.fn(() => null),
    Pressable: jest.fn(children),
    StyleSheet: { create: (s: unknown) => s },
    Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
  };
});

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
async function render(node: ReactNode) {
  jest.clearAllMocks();
  await act(async () => root.render(node));
}
const button = () => jest.mocked(Pressable).mock.calls.at(-1)![0];
const caption = () => jest.mocked(Text).mock.calls.at(-1)![0].children;
const event = {} as GestureResponderEvent;

function bonusProps() {
  return {
    api: new ClientApi('', { get: async () => null, set: async () => {} }),
    t: DICTIONARIES.en,
    locale: 'en' as const,
    selected: 0,
    disabled: false,
    onSelect: jest.fn<(amount: number, retry: boolean) => Promise<void>>(),
    onSessionEnded: jest.fn(),
  };
}

it('hides the previous offer without a retry prompt when the next hold has zero bonuses', async () => {
  const props = bonusProps();
  jest.spyOn(props.api, 'signedIn', 'get').mockReturnValue(true);
  const quote = jest
    .spyOn(props.api, 'visitBonus')
    .mockResolvedValueOnce({ availableGrosze: 2500 })
    .mockResolvedValueOnce({ availableGrosze: 0 });
  await render(h(VisitBonus, { ...props, hold: { holdId: 'first' } as Hold }));
  expect(button().accessibilityLabel).toBe('Pay with bonuses ' + formatPrice(2500, 'PLN', 'en'));
  const hold = { holdId: 'second' } as Hold;
  await render(h(VisitBonus, { ...props, hold }));
  expect(quote).toHaveBeenLastCalledWith(hold);
  // Inspect the settled render, excluding the previous offer before the effect ran.
  await render(h(VisitBonus, { ...props, hold }));
  expect(Pressable).not.toHaveBeenCalled();
  expect(Text).not.toHaveBeenCalled();
});

it('shows and announces only the amount fitting the price, hiding the action at zero price', async () => {
  const props = { ...bonusProps(), quoted: 5000 };
  const show = (price: number) =>
    render(h(VisitBonus, { ...props, fit: (amount) => Math.min(price, amount) }));
  await show(1250);
  const label = 'Pay with bonuses ' + formatPrice(1250, 'PLN', 'en');
  expect(caption()).toBe(label);
  expect(button()).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: label });
  await show(0);
  expect(Pressable).not.toHaveBeenCalled();
  expect(Text).not.toHaveBeenCalled();
});

it('blocks disabled and repeated cancellation until the pending removal finishes', async () => {
  const props = { ...bonusProps(), selected: 2500 };
  const label = 'Remove bonuses · ' + formatPrice(2500, 'PLN', 'en');
  await render(h(VisitBonus, { ...props, disabled: true }));
  expect(caption()).toBe('✓ ' + label);
  expect(button()).toMatchObject({
    accessibilityLabel: label,
    disabled: true,
    accessibilityState: { disabled: true },
  });
  const press = () => button().onPress!(event);
  await act(async () => {
    press();
  });
  expect(props.onSelect).not.toHaveBeenCalled();

  let finish!: () => void;
  props.onSelect.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await render(h(VisitBonus, props));
  await act(async () => {
    press();
    press();
  });
  expect(props.onSelect).toHaveBeenCalledTimes(1);
  expect(props.onSelect).toHaveBeenCalledWith(0, false);
  expect(button()).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
  await act(async () => finish());
  expect(button().disabled).toBeFalsy();
  expect(button().accessibilityState?.disabled).toBeFalsy();
});

it('keeps SoftButton disabled after busy clears until explicitly enabled', async () => {
  const onPress = jest.fn();
  const show = (busy: boolean, disabled: boolean) =>
    render(
      h(SoftButton, {
        label: 'Edit',
        a11yLabel: '  Edit visit  ',
        onPress,
        busy,
        disabled,
      }),
    );
  await show(true, false);
  expect(button()).toMatchObject({ 'aria-busy': true, disabled: true });
  await show(false, true);
  expect(button()).toMatchObject({
    'aria-busy': false,
    disabled: true,
    accessibilityState: { busy: false, disabled: true },
  });
  await show(false, false);
  expect(button()).toMatchObject({
    accessibilityRole: 'button',
    accessibilityLabel: 'Edit visit',
    disabled: false,
    accessibilityState: { disabled: false, busy: false },
  });
  expect(caption()).toBe('Edit');
  button().onPress!(event);
  expect(onPress).toHaveBeenCalledTimes(1);
});
