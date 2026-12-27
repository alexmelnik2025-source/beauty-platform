import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  createContext,
  useContext,
  useLayoutEffect,
  act,
  createElement as h,
  useImperativeHandle,
  type ReactNode,
  type Ref,
  type ComponentProps,
} from 'react';
import { DICTIONARIES } from '../src/i18n';
import { ClientContactsFields } from '../src/screens/ClientContactsFields';
import { FormScrollView, FormSection, FormButton } from '../src/FormScrollView';

const t = DICTIONARIES.pl;
const k = t.clientCard;
const form = {
  name: 'Anna',
  phone: '+48600100200',
  email: 'anna@example.org',
  locale: 'pl' as const,
};
const InScroll = createContext(false);
const positions = new Set<boolean>();
function mockButton() {
  const inside = useContext(InScroll);
  useLayoutEffect(() => {
    positions.add(inside);
    return () => {
      positions.delete(inside);
    };
  }, [inside]);
  return null;
}
const change = jest.fn();
type Input = {
  accessibilityLabel: string;
  onFocus: () => void;
  onChangeText: (value: string) => void;
  'aria-describedby'?: string;
  ref: Ref<object>;
};
const inputs = new Map<string, Input>();
const alerts = new Map<string, string>();
const listeners = new Map<string, () => void>();
const scrollTo = jest.fn();
let scroll: { onLayout: (event: { nativeEvent: { layout: { height: number } } }) => void };
let focused: string | undefined;
let frames: FrameRequestCallback[] = [];

function mockInput(props: Input) {
  const label = props.accessibilityLabel;
  inputs.set(label, props);
  useImperativeHandle(props.ref, () => ({
    isFocused: () => focused === label,
    focus() {
      focused = label;
      props.onFocus();
    },
  }));
  return null;
}
function mockView({ children, ref }: { children: ReactNode; ref?: Ref<object> }) {
  // Each field has a distinct position. The email error adds a second line.
  useImperativeHandle(ref, () => ({
    measureLayout(
      _content: unknown,
      done: (x: number, y: number, width: number, height: number) => void,
    ) {
      const label = Array.isArray(children) && children[0].props.accessibilityLabel;
      done(0, label === k.email ? 200 : 60, 300, inputs.get(label)?.['aria-describedby'] ? 80 : 44);
    },
  }));
  return children;
}
function mockScroll(props: typeof scroll & { ref: Ref<object>; children: ReactNode }) {
  scroll = props;
  useImperativeHandle(props.ref, () => ({ getInnerViewRef: () => ({}), scrollTo }));
  return h(InScroll.Provider, { value: true }, props.children);
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'android' },
  Keyboard: {
    addListener: (name: string, handler: () => void) => {
      listeners.set(name, handler);
      return { remove: () => listeners.delete(name) };
    },
  },
  View: mockView,
  ScrollView: mockScroll,
  TextInput: Object.assign(mockInput, { State: { currentlyFocusedInput: () => null } }),
  Text: ({ role, nativeID, children }: { role: string; nativeID: string; children: string[] }) => {
    if (role === 'alert') alerts.set(nativeID, children.join(''));
    return null;
  },
}));
jest.mock('../src/ui', () => ({ Button: mockButton, colors: {}, Pressable: () => null }));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
});
afterEach(() => {
  act(() => root.unmount());
  for (const key of ['window', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame'])
    Reflect.deleteProperty(globalThis, key);
  inputs.clear();
  alerts.clear();
  focused = undefined;
  frames = [];
  jest.clearAllMocks();
  expect(listeners.size).toBe(0);
});
async function render(overrides: Partial<ComponentProps<typeof ClientContactsFields>> = {}) {
  await act(async () => {
    root.render(
      h(
        FormScrollView,
        {},
        h(FormSection, {
          children: [
            h(ClientContactsFields, {
              key: 'contacts',
              t,
              form,
              onChange: change,
              problem: null,
              timeZone: 'Europe/Warsaw',
              ...overrides,
            }),
            h(FormButton, { key: 'save', label: 'Save', onPress: () => {} }),
          ],
        }),
      ),
    );
  });
}
function layout(height: number) {
  scroll.onLayout({ nativeEvent: { layout: { height } } });
  flushFrames();
}
function flushFrames() {
  for (const frame of frames.splice(0)) frame(0);
}

it.each([
  ['phone', k.phone, 'phone-pad', '+48 600 111 222'],
  ['email', k.email, 'email-address', 'a+b@example.org'],
])('updates only %s with the entered text', async (key, label, keyboardType, value) => {
  await render();
  const input = inputs.get(label)!;
  expect(input).toMatchObject({
    keyboardType,
    value: form[key as keyof typeof form],
    autoCapitalize: 'none',
    autoCorrect: false,
  });
  input.onChangeText(value);
  expect(change).toHaveBeenCalledWith({ ...form, [key]: value });
});

it.each(['phone', 'email'] as const)(
  'links validation and duplicate alerts to %s only',
  async (field) => {
    const label = k[field];
    const other = k[field === 'phone' ? 'email' : 'phone'];
    await render({ problem: field });
    const input = inputs.get(label)!;
    expect(input['aria-describedby']).toBeTruthy();
    expect(alerts.get(input['aria-describedby']!)).toContain(
      field === 'phone' ? k.badPhone : k.badEmail,
    );
    expect(inputs.get(other)?.['aria-describedby']).toBeUndefined();
    expect(focused).toBe(label);
    await render({ problem: field, duplicate: { field } });
    expect(alerts.get(inputs.get(label)!['aria-describedby']!)).toContain(
      field === 'phone' ? k.phoneExists : k.emailExists,
    );
    await render();
    expect(inputs.get(label)).toMatchObject({
      'aria-invalid': false,
      'aria-describedby': undefined,
    });
  },
);

it('reveals the entire email error when the input alone would fit', async () => {
  await render();
  layout(260);
  expect(scrollTo).not.toHaveBeenCalled();
  await render({ problem: 'email' });
  flushFrames();
  expect(scrollTo.mock.calls).toEqual([[{ y: 28, animated: false }]]);
});

it('keeps the focused field visible as the keyboard shrinks and restores the viewport', async () => {
  await render({ problem: 'email' });
  expect(scroll).toMatchObject({
    keyboardDismissMode: 'interactive',
    keyboardShouldPersistTaps: 'handled',
  });
  layout(400);
  expect([...positions]).toEqual([true]);
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => listeners.get('keyboardDidShow')!());
  layout(220);
  expect([...positions]).toEqual([false]);
  expect(scrollTo).toHaveBeenCalledWith({ y: 68, animated: false });
  act(() => listeners.get('keyboardDidHide')!());
  layout(400);
  expect([...positions]).toEqual([true]);
  expect(scrollTo).toHaveBeenCalledTimes(1);
});
