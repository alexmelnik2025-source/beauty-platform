import React, {
  act,
  createElement as h,
  useImperativeHandle,
  type ReactNode,
  type Ref,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FormScrollView } from '../src/FormScrollView';
import { FormField } from '../src/formFields';

type Container = { children: ReactNode; ref?: Ref<object> };
const platform = { OS: 'web' };
const scrollTo = vi.fn();
const input = {
  isFocused: () => true,
  focus: vi.fn(),
  scrollIntoView: vi.fn(),
  measureLayout(_: unknown, done: (x: number, y: number, width: number, height: number) => void) {
    done(0, 200, 320, 116);
  },
};
const group = {
  contains: (node: unknown) => node === input,
  scrollIntoView: vi.fn(),
  getBoundingClientRect: () => ({ height: 240 }),
};
const viewport = {
  contains: (node: unknown) => node === group,
  getInnerViewRef: () => ({}),
  clientHeight: 120,
  scrollTo,
};
let layout: (event: { nativeEvent: { layout: { height: number } } }) => void;
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  get Platform() {
    return platform;
  },
  Keyboard: { addListener: () => ({ remove: vi.fn() }) },
  ScrollView(props: Container & { onLayout: typeof layout }) {
    layout = props.onLayout;
    useImperativeHandle(props.ref, () => viewport);
    return props.children;
  },
  View({ ref, children }: Container) {
    useImperativeHandle(ref, () => group);
    return children;
  },
  Text: () => null,
  TextInput: Object.assign(
    function Input({ ref }: Container) {
      useImperativeHandle(ref, () => input);
      return null;
    },
    { State: { currentlyFocusedInput: () => input } },
  ),
}));
vi.mock('../src/ui', () => ({ colors: {} }));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', {
    HTMLIFrameElement: class {},
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal('document', { activeElement: input });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => fn(0));
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('keeps the active web input visible when its wrapped error exceeds the viewport', async () => {
  platform.OS = 'web';
  await act(async () =>
    root.render(
      h(FormScrollView, {}, h(FormField, { accessibilityLabel: 'Name', error: 'Required' })),
    ),
  );
  expect(group.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  expect(input.scrollIntoView).toHaveBeenCalledAfter(group.scrollIntoView);
});

it('sacrifices padding before clipping a standalone native input above the keyboard', () => {
  platform.OS = 'android';
  act(() => root.render(h(FormScrollView, {})));
  layout({ nativeEvent: { layout: { height: 120 } } });
  const { y } = scrollTo.mock.lastCall![0];
  expect(y).toBeLessThanOrEqual(200);
  expect(y + 120).toBeGreaterThanOrEqual(316);
});
