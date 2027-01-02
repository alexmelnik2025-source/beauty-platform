import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet, type TextStyle } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { SaveBar, useLeaveCheck } from '../src/screens/SaveBar';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
  onRequestClose?: () => void;
  onAccessibilityEscape?: () => void;
  scrollable?: boolean;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  style?: TextStyle;
};
const mounted = new Set<Control>();
const MockScrollContext = createContext(false);
function MockControl(props: Control) {
  const scrollable = useContext(MockScrollContext);
  useLayoutEffect(() => {
    const control = { ...props, scrollable };
    mounted.add(control);
    return () => {
      mounted.delete(control);
    };
  }, [props, scrollable]);
  return typeof props.children === 'string' ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Modal: MockControl,
  View: MockControl,
  Text: MockControl,
  Pressable: MockControl,
  KeyboardAvoidingView: MockControl,
  ScrollView: ({ children, scrollEnabled = true }: Control & { scrollEnabled?: boolean }) =>
    createElement(MockScrollContext.Provider, { value: scrollEnabled }, children),
  ActivityIndicator: () => null,
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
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
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.ru;
const w = t.settings;
const what = 'You changed the booking rules for all team members.';
const find = (label: string) => [...mounted].find((c) => c.accessibilityLabel === label);
const press = (label: string) => {
  find(label)!.onPress!();
};

function setup() {
  const save = jest.fn<() => Promise<boolean | void>>();
  const discard = jest.fn();
  const go = jest.fn<() => void>();
  let leave: ReturnType<typeof useLeaveCheck>['leave'];
  function Screen({ dirty, busy }: { dirty: boolean; busy: boolean }) {
    const check = useLeaveCheck({ t, what, dirty, busy, save, discard });
    leave = check.leave;
    return check.sheet;
  }
  function render(dirty: boolean, busy = false) {
    act(() => root.render(createElement(Screen, { dirty, busy })));
  }
  return { render, save, discard, go, exit: (target: () => void = go) => act(() => leave(target)) };
}

it('ignores a busy exit and leaves a clean screen immediately without prompting', () => {
  const { render, exit, go, save, discard } = setup();
  render(true, true);
  exit();
  expect(go).not.toHaveBeenCalled();
  expect(find(w.saveAsk)).toBeUndefined();
  render(false);
  exit();
  expect(go).toHaveBeenCalledTimes(1);
  expect(find(w.saveAsk)).toBeUndefined();
  expect(save).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
});

it('forgets a cancelled destination and discards before going to the new one', () => {
  const { render, exit, go, save, discard } = setup();
  render(true);
  exit();
  act(() => find(w.saveAsk)!.onRequestClose!());
  expect(find(w.saveAsk)).toBeUndefined();
  expect(discard).not.toHaveBeenCalled();
  const other = jest.fn<() => void>();
  exit(other);
  act(() => press(w.dontSave));
  expect(discard).toHaveBeenCalledTimes(1);
  expect(other).toHaveBeenCalledTimes(1);
  expect(discard.mock.invocationCallOrder[0]!).toBeLessThan(other.mock.invocationCallOrder[0]!);
  expect(go).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(find(w.saveAsk)).toBeUndefined();
});

it.each([false, undefined])(
  'stays after save returns %s and allows a successful retry',
  async (result) => {
    const { render, exit, go, save, discard } = setup();
    save.mockResolvedValueOnce(result).mockResolvedValueOnce(true);
    render(true);
    exit();
    await act(async () => press(w.save));
    expect(go).not.toHaveBeenCalled();
    expect(find(w.saveAsk)).toBeUndefined();
    exit();
    await act(async () => press(w.save));
    expect(save).toHaveBeenCalledTimes(2);
    expect(go).toHaveBeenCalledTimes(1);
    expect(discard).not.toHaveBeenCalled();
    expect(find(w.saveAsk)).toBeUndefined();
  },
);

it('saves once on a double tap and blocks dismissal and discard while busy', async () => {
  const { render, exit, go, save, discard } = setup();
  let finish!: (ok: boolean) => void;
  save.mockReturnValue(
    new Promise<boolean>((resolve) => {
      finish = resolve;
    }),
  );
  render(true);
  exit();
  await act(async () => {
    press(w.save);
    press(w.save);
  });
  render(true, true);
  expect(find(w.save)!.disabled).toBe(true);
  expect(find(w.dontSave)!.disabled).toBe(true);
  act(() => {
    press(w.save);
    find(w.saveAsk)!.onRequestClose!();
    [...mounted].find((c) => c.onAccessibilityEscape)!.onAccessibilityEscape!();
  });
  expect(find(w.saveAsk)).toBeDefined();
  expect(save).toHaveBeenCalledTimes(1);
  expect(go).not.toHaveBeenCalled();
  await act(async () => finish(true));
  expect(go).toHaveBeenCalledTimes(1);
  expect(discard).not.toHaveBeenCalled();
  expect(find(w.saveAsk)).toBeUndefined();
});

it('lets the confirmation text wrap and the actions scroll at 320px and 200% font size', () => {
  const { render, exit } = setup();
  render(true);
  exit();
  expect(find(w.close)).toBeUndefined();
  for (const label of [w.saveAsk, what, w.save, w.dontSave]) {
    const text = [...mounted].find((c) => c.children === label)!;
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
    expect(StyleSheet.flatten(text.style)?.height).toBeUndefined();
  }
  const sheet = [...mounted].find((c) => c.onAccessibilityEscape)!;
  expect(StyleSheet.flatten(sheet.style)?.maxHeight).toBe('90%');
  expect(find(w.save)!.scrollable).toBe(true);
  expect(find(w.dontSave)!.scrollable).toBe(true);
});

it('submits the bar once per double tap and allows retry when busy clears', async () => {
  const onSave = jest.fn<() => void>();
  const render = (busy: boolean) =>
    act(() => root.render(createElement(SaveBar, { label: w.save, busy, onSave })));
  render(false);
  await act(async () => {
    press(w.save);
    press(w.save);
  });
  expect(onSave).toHaveBeenCalledTimes(1);
  render(true);
  expect(find(w.save)!.disabled).toBe(true);
  await act(async () => press(w.save));
  expect(onSave).toHaveBeenCalledTimes(1);
  render(false);
  await act(async () => press(w.save));
  expect(onSave).toHaveBeenCalledTimes(2);
});
