import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FormGroup, FormScrollView } from '../src/FormScrollView';
import { OfflineBanner } from '../src/OfflineBanner';
import { pl } from '../src/locales/pl';

type Box = { children?: ReactNode; ref?: Ref<object>; onFocus?: () => void };
type Measure = (x: number, y: number, width: number, height: number) => void;
const scrollTo = vi.fn();
const input = { measureLayout: (_: unknown, done: Measure) => done(0, 300, 240, 56) };
let focus: () => void;
let layout: (event: { nativeEvent: { layout: { height: number } } }) => void;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  Platform: { OS: 'android' },
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  TextInput: { State: { currentlyFocusedInput: () => input } },
  View({ children, ref, onFocus }: Box) {
    if (onFocus) focus = onFocus;
    useImperativeHandle(ref, () => ({
      measureLayout: (_: unknown, done: Measure) => done(0, 200, 320, 220),
    }));
    return children;
  },
  ScrollView(props: Box & { onLayout: typeof layout }) {
    layout = props.onLayout;
    useImperativeHandle(props.ref, () => ({ getInnerViewRef: () => ({}), scrollTo }));
    return props.children;
  },
}));
vi.mock('../src/ui', () => ({ colors: {} }));
afterEach(() => vi.unstubAllGlobals());

it('marks a new offline warning as a TalkBack live region even without a retry button', async () => {
  vi.stubGlobal('__DEV__', false);
  const { renderToStaticMarkup } = await vi.importActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  const html = renderToStaticMarkup(h(OfflineBanner, { notice: {}, t: pl }));
  expect(html).toContain(pl.offline.title);
  expect(html).toContain('aria-live="polite"');
});

it('keeps the active input visible when a wrapped label and error exceed the keyboard viewport', async () => {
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
  try {
    act(() => root.render(h(FormScrollView, {}, h(FormGroup))));
    act(() => focus());
    layout({ nativeEvent: { layout: { height: 100 } } });
    const { y } = scrollTo.mock.lastCall![0];
    expect(y).toBeLessThanOrEqual(300);
    expect(y + 100).toBeGreaterThanOrEqual(356);
  } finally {
    act(() => root.unmount());
  }
});
