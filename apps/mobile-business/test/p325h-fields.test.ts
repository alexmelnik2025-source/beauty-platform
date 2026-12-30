import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FormScrollView } from '../src/FormScrollView';
import { FormField } from '../src/formFields';

type Box = { children?: ReactNode; ref?: Ref<object> };
type Measure = (x: number, y: number, width: number, height: number) => void;
const scrollTo = vi.fn();
const pending: Measure[] = [];
const input = {
  isFocused: () => true,
  focus: vi.fn(),
  measureLayout: (_: unknown, done: Measure) => done(0, 300, 320, 56),
};
let layout: (event: { nativeEvent: { layout: { height: number } } }) => void;
let hint: string | undefined;
const viewport = { getInnerViewRef: () => ({}), scrollTo };
const group = { measureLayout: (_: unknown, done: Measure) => pending.push(done) };
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  Platform: { OS: 'android' },
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  TextInput: Object.assign(
    function Input(props: Box & { accessibilityHint?: string }) {
      hint = props.accessibilityHint;
      useImperativeHandle(props.ref, () => input);
      return null;
    },
    { State: { currentlyFocusedInput: () => input } },
  ),
  Text: () => null,
  View({ children, ref }: Box) {
    useImperativeHandle(ref, () => group);
    return children;
  },
  ScrollView(props: Box & { onLayout: typeof layout }) {
    layout = props.onLayout;
    useImperativeHandle(props.ref, () => viewport);
    return props.children;
  },
}));
vi.mock('../src/ui', () => ({ colors: {} }));
afterEach(() => vi.unstubAllGlobals());

it('keeps the input visible after a late 320 px measurement and updates the TalkBack hint', async () => {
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
  const render = (error?: string) =>
    act(() =>
      root.render(h(FormScrollView, {}, h(FormField, { accessibilityHint: 'Name', error }))),
    );
  try {
    render('Required');
    expect(hint).toBe('Name. Required');
    layout({ nativeEvent: { layout: { height: 180 } } });
    render('Too short');
    expect(hint).toBe('Name. Too short');
    layout({ nativeEvent: { layout: { height: 100 } } });
    // The label wraps at large font sizes while the keyboard opens.
    pending[1]!(0, 200, 320, 220);
    pending[0]!(0, 140, 320, 96);
    render();
    expect(hint).toBe('Name');
    const { y } = scrollTo.mock.lastCall![0];
    expect(y).toBeLessThanOrEqual(300);
    expect(y + 100).toBeGreaterThanOrEqual(356);
  } finally {
    act(() => root.unmount());
  }
});
