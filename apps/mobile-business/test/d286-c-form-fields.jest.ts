import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createElement as h,
  useImperativeHandle,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { FormScrollView } from '../src/FormScrollView';
import { DICTIONARIES } from '../src/i18n';
import { FormField } from '../src/formFields';

const t = DICTIONARIES.ru;
const { from, to } = t.schedule;
type Input = {
  accessibilityLabel: string;
  onFocus(): void;
  onChangeText(value: string): void;
  'aria-invalid': boolean;
  ref: Ref<object>;
};
const inputs = new Map<string, Input>();
let focused: string | undefined;
let submit: () => void;
let layout: (event: { nativeEvent: { layout: { height: number } } }) => void;
const scrollTo = jest.fn();
const frames: FrameRequestCallback[] = [];

function mockInput(props: Input) {
  const name = props.accessibilityLabel;
  inputs.set(name, props);
  useImperativeHandle(props.ref, () => ({
    isFocused: () => focused === name,
    focus() {
      focused = name;
      props.onFocus();
    },
  }));
  return null;
}
type Container = { children: ReactNode; ref?: Ref<object> };
function mockView({ children, ref }: Container) {
  useImperativeHandle(ref, () => ({
    measureLayout(_: unknown, done: (x: number, y: number, width: number, height: number) => void) {
      done(0, 200, 320, 120);
    },
  }));
  return children;
}
function mockScroll(props: Container & { onLayout: typeof layout }) {
  layout = props.onLayout;
  useImperativeHandle(props.ref, () => ({ getInnerViewRef: () => ({}), scrollTo }));
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'android' },
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  View: mockView,
  ScrollView: mockScroll,
  TextInput: Object.assign(mockInput, {
    State: { currentlyFocusedInput: () => focused && inputs.get(focused) },
  }),
  Text: () => null,
}));
jest.mock('../src/ui', () => ({ colors: {} }));

/** Two dates as text, the way the other forms of the app check their fields on "save". */
function PeriodForm() {
  const [draft, setDraft] = useState({ [from]: '2026-12-01', [to]: '2026-12-10' });
  const [attempt, setAttempt] = useState(0);
  submit = () => setAttempt((n) => n + 1);
  const date = /^\d{4}-\d{2}-\d{2}$/;
  return [from, to].map((name) => {
    const bad = !date.test(draft[name]!)
      ? t.reports.badDate
      : name === to && date.test(draft[from]!) && draft[from]! > draft[to]!
        ? t.reports.badRange
        : undefined;
    return h(FormField, {
      key: name,
      accessibilityLabel: name,
      value: draft[name],
      onChangeText: (value: string) => setDraft((old) => ({ ...old, [name]: value })),
      submitAttempt: attempt,
      error: attempt ? bad : undefined,
    });
  });
}

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (fn: FrameRequestCallback) => frames.push(fn),
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  await act(async () => {
    root.render(h(FormScrollView, {}, h(PeriodForm)));
  });
  act(() => inputs.get(from)!.onChangeText('2026-12-'));
  await act(async () => submit());
  expect(focused).toBe(from);
});
afterEach(() => {
  act(() => root.unmount());
  for (const key of ['window', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame'])
    Reflect.deleteProperty(globalThis, key);
  inputs.clear();
  focused = undefined;
  frames.length = 0;
  jest.clearAllMocks();
});

it('keeps focus while correcting the start date until the next submission', async () => {
  await act(async () => inputs.get(from)!.onChangeText('2026-12-11'));
  expect(inputs.get(to)!['aria-invalid']).toBe(true);
  expect(focused).toBe(from);
  await act(async () => submit());
  expect(focused).toBe(to);
});

it.each([120, 124, 132, 180])(
  'fits the entire wrapped error above the keyboard at height %i',
  (height) => {
    layout({ nativeEvent: { layout: { height } } });
    for (const frame of frames.splice(0)) frame(0);
    const { y } = scrollTo.mock.lastCall![0] as { y: number };
    expect(y).toBeLessThanOrEqual(200);
    expect(y + height).toBeGreaterThanOrEqual(320);
  },
);
