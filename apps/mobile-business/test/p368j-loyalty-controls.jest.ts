import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type TextStyle, type StyleProp } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { loyaltyWords } from '../src/loyaltyWords';
import { BusinessNetwork, OfflineError } from '../src/network';
import { LoyaltyCloseLabel, LoyaltySaveError } from '../src/screens/LoyaltyControls';
import { LoyaltySpendSheet } from '../src/screens/LoyaltySpendSheet';
import { BusinessNetworkContext } from '../src/ui';

type Point = { pageX: number; pageY: number };
type NodeProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessible?: boolean;
  onPress?: () => void | Promise<void>;
  onRequestClose?: () => void;
  onAccessibilityEscape?: () => void;
  onTouchStart?: (event: { nativeEvent: { touches: Point[] } }) => void;
  onTouchEnd?: (event: { nativeEvent: { changedTouches: Point[] } }) => void;
  onTouchCancel?: () => void;
  style?: StyleProp<TextStyle> | ((state: { pressed: boolean }) => StyleProp<TextStyle>);
  numberOfLines?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
};
const mounted = new Set<NodeProps>();
function useMountedNode(props: NodeProps) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockNode(props: NodeProps) {
  useMountedNode(props);
  return props.children;
}
function MockText(props: NodeProps) {
  useMountedNode(props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Modal: MockNode,
  ActivityIndicator: () => null,
  KeyboardAvoidingView: MockNode,
  View: MockNode,
  ScrollView: MockNode,
  Pressable: MockNode,
  Text: MockText,
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function one(predicate: (node: NodeProps) => boolean) {
  const matches = [...mounted].filter(predicate);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
const control = (label: string) => one((node) => node.accessibilityLabel === label);
const press = (label: string) =>
  act(async () => {
    await control(label).onPress!();
  });
const t = DICTIONARIES.ru;
const w = loyaltyWords.ru;
const service = 'Стрижка и укладка длинных волос с консультацией специалиста';

function editor() {
  const network = new BusinessNetwork();
  const close = jest.fn<() => void>();
  const save = jest
    .fn<Parameters<typeof LoyaltySpendSheet>[0]['save']>()
    .mockResolvedValue(undefined);
  const show = (error = '', busy = false) =>
    act(async () => {
      root.render(
        createElement(
          BusinessNetworkContext.Provider,
          { value: network },
          createElement(
            Fragment,
            null,
            error && createElement(LoyaltySaveError, { message: error, offline: t.offline.title }),
            createElement(
              LoyaltyCloseLabel.Provider,
              { value: t.visit.close },
              createElement(LoyaltySpendSheet, {
                t,
                locale: 'ru',
                close,
                save,
                error,
                busy,
                startProducts: false,
                products: null,
                services: [{ id: 'cut', name: service }],
                form: {
                  enabled: true,
                  cashback: '5',
                  months: '12',
                  minBalance: '0',
                  spendCap: '100',
                  spendServices: false,
                  spendProducts: false,
                  spendServiceIds: [],
                  spendProductIds: [],
                },
              }),
            ),
          ),
        ),
      );
    });
  return { network, close, save, show };
}

it('keeps the offline error only inside the modal while the banner is active and retries the edited choice', async () => {
  const { network, save, show, close } = editor();
  const write = jest
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue(undefined);
  save.mockImplementation(() => network.send(write, false));
  await show();
  await press(w.allow);
  await press(service);
  await act(async () => {
    await expect(control(w.save).onPress!()).rejects.toBeInstanceOf(OfflineError);
  });
  expect(network.snapshot()).not.toBeNull();
  await show(t.offline.title);
  const message = one((node) => node.children === t.offline.title);
  expect(message).not.toHaveProperty('role', 'alert');
  expect(control(service)).toMatchObject({
    'aria-checked': true,
    accessibilityState: { checked: true },
  });
  await press(t.retry);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  expect(save).toHaveBeenLastCalledWith(
    expect.objectContaining({ spendServices: true, spendServiceIds: ['cut'] }),
  );
  expect(network.snapshot()).toBeNull();
  await show();
  expect(
    [...mounted].some(
      (node) => node.children === t.offline.title || node.accessibilityLabel === t.retry,
    ),
  ).toBe(false);
  expect(close).not.toHaveBeenCalled();
});

it.each<[string, () => void | Promise<void>]>([
  ['close button', () => control(t.visit.close).onPress!()],
  ['cancel', () => control(t.loyalty.cancel).onPress!()],
  ['backdrop', () => one((node) => node.accessible === false && !!node.onPress).onPress!()],
  ['system back', () => one((node) => !!node.onRequestClose).onRequestClose!()],
  [
    'accessibility escape',
    () => one((node) => !!node.onAccessibilityEscape).onAccessibilityEscape!(),
  ],
])('dismisses unsaved edits via %s only when idle', async (_, dismiss) => {
  const { show, close, save } = editor();
  await show();
  await press(w.allow);
  await show('', true);
  expect(control(w.allow)).toMatchObject({
    accessibilityRole: 'switch',
    disabled: true,
    accessibilityState: { checked: true, disabled: true },
  });
  await act(async () => {
    await dismiss();
  });
  expect(close).not.toHaveBeenCalled();
  await show();
  await act(async () => {
    await dismiss();
  });
  expect(close).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});

it('ignores cancelled, multi-touch and diagonal drags and consumes a downward swipe once', async () => {
  const { show, close, save } = editor();
  await show();
  const handle = one((node) => !!node.onTouchStart);
  const origin = { pageX: 100, pageY: 100 };
  const start = (...touches: Point[]) => handle.onTouchStart!({ nativeEvent: { touches } });
  const end = (pageX = 100, pageY = 148) =>
    handle.onTouchEnd!({ nativeEvent: { changedTouches: [{ pageX, pageY }] } });
  start(origin);
  handle.onTouchCancel!();
  end();
  start(origin, { pageX: 120, pageY: 100 });
  end();
  start(origin);
  end(100, 147);
  start(origin);
  end(132, 148);
  expect(close).not.toHaveBeenCalled();
  start(origin);
  end();
  end();
  expect(close).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});

it('allows long choice and title text to wrap at 320 px and 200% without shrinking tap targets', async () => {
  const { show } = editor();
  await show();
  await press(w.allow);
  for (const label of [w.spend, w.allow, service]) {
    const text = one((node) => node.children === label);
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
    expect(text.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
    expect(
      StyleSheet.flatten(
        typeof text.style === 'function' ? text.style({ pressed: false }) : text.style,
      ),
    ).toMatchObject({ flex: 1, minWidth: 0 });
  }
  for (const label of [t.visit.close, w.allow, service]) {
    const { style } = control(label);
    const target = StyleSheet.flatten(
      typeof style === 'function' ? style({ pressed: false }) : style,
    );
    expect(target?.minWidth).toBeGreaterThanOrEqual(44);
    expect(target?.minHeight).toBeGreaterThanOrEqual(44);
  }
  expect(control(service)).toMatchObject({ accessibilityRole: 'checkbox', 'aria-checked': false });
});
