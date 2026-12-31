import {
  Fragment,
  act,
  createContext,
  createElement as h,
  useContext,
  useImperativeHandle,
  type ReactNode,
  type Ref,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FormButton, FormScrollView, FormSection } from '../src/FormScrollView';
import { FormField } from '../src/formFields';

type Box = { children?: ReactNode; ref?: Ref<object> };
type Measure = (x: number, y: number, width: number, height: number) => void;
const inline = createContext(false);
const buttons = new Map<string, boolean>();
const scrollTo = vi.fn();
const pending: Measure[] = [];
const group = { measureLayout: (_: unknown, done: Measure) => pending.push(done) };
const viewport = { getInnerViewRef: () => ({}), scrollTo };
let show: () => void;
let layout: (event: { nativeEvent: { layout: { height: number; width: number } } }) => void;
let field: Box & {
  onFocus(): void;
  accessibilityLabel: string;
  accessibilityHint: string;
  'aria-invalid': boolean;
};
let focused = false;
const input = {
  isFocused: () => focused,
  focus() {
    focused = true;
    field.onFocus();
  },
};
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Keyboard: {
    addListener(event: string, callback: () => void) {
      if (event === 'keyboardDidShow') show = callback;
      return { remove: () => {} };
    },
  },
  TextInput: Object.assign(
    function Input(props: typeof field) {
      field = props;
      useImperativeHandle(props.ref, () => input);
      return null;
    },
    { State: { currentlyFocusedInput: () => (focused ? input : null) } },
  ),
  Text: () => null,
  View({ children, ref }: Box) {
    useImperativeHandle(ref, () => group);
    return children;
  },
  ScrollView(props: Box & { onLayout: typeof layout }) {
    layout = props.onLayout;
    useImperativeHandle(props.ref, () => viewport);
    return h(inline.Provider, { value: true }, props.children);
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button({ label }: { label: string }) {
    buttons.set(label, useContext(inline));
    return null;
  },
}));
afterEach(() => vi.unstubAllGlobals());

it('reveals the wrapped error and docks only the nested editor action above the keyboard', async () => {
  const { createRoot } = await vi.importActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => fn(0));
  const root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  const editor = (label: string, child: ReactNode) =>
    h(FormSection, {
      children: h(Fragment, null, child, h(FormButton, { label, onPress: vi.fn() })),
    });
  const name = h(FormField, {
    accessibilityLabel: 'Name',
    accessibilityHint: 'Required',
    error: 'Too short',
  });
  try {
    await act(async () =>
      root.render(h(FormScrollView, {}, editor('Outer', editor('Inner', name)))),
    );
    expect(field.accessibilityLabel).toBe('Name');
    expect(field.accessibilityHint).toBe('Required. Too short');
    expect(field['aria-invalid']).toBe(true);
    act(() => show());
    layout({ nativeEvent: { layout: { width: 320, height: 180 } } });
    // A two-line message at 200% leaves only four pixels for padding.
    pending.shift()!(0, 240, 320, 176);
    const y = scrollTo.mock.lastCall![0].y;
    expect(y).toBeLessThanOrEqual(240);
    expect(y + 180).toBeGreaterThanOrEqual(416);
    expect(buttons.get('Inner')).toBe(false);
    expect(buttons.get('Outer')).toBe(true);
    layout({ nativeEvent: { layout: { width: 320, height: 150 } } });
    act(() => root.unmount());
    pending.shift()!(0, 500, 320, 120);
    expect(scrollTo).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});
