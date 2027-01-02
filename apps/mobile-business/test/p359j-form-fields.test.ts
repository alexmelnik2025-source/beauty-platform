import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FormScrollView } from '../src/FormScrollView';
import { FormField } from '../src/formFields';

type Box = { children?: ReactNode; ref?: Ref<object> };
type Measure = (x: number, y: number, width: number, height: number) => void;
let measureInput: Measure;
let resize: (event: { nativeEvent: { layout: { height: number } } }) => void;
let relayoutField: () => void;
let field: { 'aria-describedby'?: string; 'aria-invalid'?: boolean };
let alertId: string | undefined;
let groupHeight = 260;
const input = {
  isFocused: () => true,
  focus: vi.fn(),
  measureLayout(_: unknown, done: Measure) {
    measureInput = done;
  },
};
const scrollTo = vi.fn();
const viewport = { getInnerViewRef: () => ({}), scrollTo };
const group = {
  measureLayout(_: unknown, done: Measure) {
    done(0, 180, 320, groupHeight);
  },
};

vi.mock('../src/ui', () => ({ colors: {} }));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  ScrollView(props: Box & { onLayout: typeof resize }) {
    resize = props.onLayout;
    useImperativeHandle(props.ref, () => viewport);
    return props.children;
  },
  View(props: Box & { onLayout: () => void }) {
    relayoutField = props.onLayout;
    useImperativeHandle(props.ref, () => group);
    return props.children;
  },
  TextInput: Object.assign(
    function Input(props: Box & typeof field) {
      field = props;
      useImperativeHandle(props.ref, () => input);
      return null;
    },
    { State: { currentlyFocusedInput: () => input } },
  ),
  Text({ nativeID }: { nativeID: string }) {
    alertId = nativeID;
    return null;
  },
}));

afterEach(() => vi.unstubAllGlobals());

it('ignores a pending input measurement after correcting a large wrapped error at 320 px', async () => {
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
      root.render(h(FormScrollView, {}, h(FormField, { 'aria-describedby': 'help', error }))),
    );
  try {
    render('Required');
    expect(alertId).toBeTruthy();
    expect(field['aria-describedby']).toBe('help ' + alertId);
    expect(field['aria-invalid']).toBe(true);
    // With enlarged text the group exceeds the viewport and needs a second measurement.
    resize({ nativeEvent: { layout: { height: 140 } } });
    const late = measureInput;
    expect(scrollTo).not.toHaveBeenCalled();

    render();
    expect(field['aria-describedby']).toBe('help');
    expect(field['aria-invalid']).toBe(false);
    groupHeight = 80;
    act(() => relayoutField());
    expect(scrollTo).toHaveBeenCalledOnce();
    const { y } = scrollTo.mock.calls[0]![0];
    expect(y).toBeLessThanOrEqual(180);
    expect(y + 140).toBeGreaterThanOrEqual(260);

    late(0, 200, 320, 80);
    expect(scrollTo).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});
