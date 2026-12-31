import { act, createElement as h, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { TextInputProps, TextProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { visitCardWords } from '../src/screens/visitCardWords';
import { WishesPage, WishesRow } from '../src/screens/VisitWishes';
import { NO_WISHES, NOTE_MAX } from '../src/wishes';

type Control = {
  accessibilityLabel: string;
  accessibilityRole: string;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
};
const controls = new Map<string, Control>();
const texts: TextProps[] = [];
const inputs: TextInputProps[] = [];
const dimensions = { width: 320, fontScale: 1 };

vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { default: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => dimensions,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  Keyboard: { dismiss: vi.fn() },
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  ActivityIndicator: () => null,
  Pressable(props: Control) {
    controls.set(props.accessibilityLabel, props);
    return props.children;
  },
  Text(props: TextProps) {
    texts.push(props);
    return null;
  },
  TextInput(props: TextInputProps) {
    inputs.push(props);
    return null;
  },
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  dimensions.fontScale = 1;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function render(node: ReactNode) {
  controls.clear();
  texts.length = inputs.length = 0;
  act(() => root.render(node));
}

const t = DICTIONARIES.en;
const words = visitCardWords.en;
const note = 'a'.repeat(NOTE_MAX - 1) + 'z';
function page(overrides: Partial<ComponentProps<typeof WishesPage>> = {}) {
  const props: ComponentProps<typeof WishesPage> = {
    t,
    locale: 'en',
    questions: { mood: false, note: true, drinks: [] },
    value: NO_WISHES,
    changed: false,
    busy: false,
    failure: null,
    onSave: vi.fn(),
    onClose: vi.fn(),
    onChange: vi.fn(),
    ...overrides,
  };
  render(h(WishesPage, props));
  return props;
}

it('offers to add empty wishes and closes an unchanged page without saving', () => {
  const onPress = vi.fn();
  render(h(WishesRow, { locale: 'en', summary: '', onPress }));
  const add = controls.get(`${words.wishes}: ${words.add}`)!;
  expect(add.accessibilityRole).toBe('button');
  act(() => add.onPress());
  expect(onPress).toHaveBeenCalledOnce();

  const props = page();
  expect(inputs[0]).toMatchObject({ value: '', accessibilityLabel: t.wishStep.noteQ });
  expect(controls.get(words.save)?.disabled).toBe(true);
  act(() => controls.get(t.visit.back)!.onPress());
  expect(props.onClose).toHaveBeenCalledOnce();
  expect(props.onSave).not.toHaveBeenCalled();
});

it('keeps the entire summary in the label and removes the line limit at 200% text', () => {
  const row = { locale: 'en', summary: note, onPress: vi.fn() } as const;
  render(h(WishesRow, row));
  expect(texts.find((text) => text.children === note)?.numberOfLines).toBe(1);
  expect(controls.has(`${words.wishes}: ${note}`)).toBe(true);
  dimensions.fontScale = 2;
  render(h(WishesRow, row));
  const summary = texts.find((text) => text.children === note);
  expect(summary).toBeDefined();
  expect(summary?.numberOfLines).toBeUndefined();
  expect(controls.has(`${words.wishes}: ${note}`)).toBe(true);
});

it('preserves a full-length draft through a failed save and accepts only one pending retry', async () => {
  const props = page();
  expect(inputs[0]).toMatchObject({ maxLength: NOTE_MAX, multiline: true });
  act(() => inputs[0]!.onChangeText!(note));
  const value = { ...NO_WISHES, note };
  expect(props.onChange).toHaveBeenCalledWith(value);
  const draft = page({ ...props, value, changed: true });
  expect(controls.get(words.save)?.disabled).toBeFalsy();
  act(() => controls.get(words.save)!.onPress());
  expect(props.onSave).toHaveBeenCalledOnce();

  page({ ...draft, busy: true });
  expect(controls.get(words.save)?.disabled).toBe(true);
  expect(controls.get(t.visit.back)?.disabled).toBe(true);
  expect(inputs[0]?.editable).toBe(false);

  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const retry = vi.fn(() => pending);
  const failure = { message: 'Offline', retry };
  page({ ...draft, failure });
  expect(texts).toContainEqual(
    expect.objectContaining({ role: 'alert', children: failure.message }),
  );
  expect(inputs[0]).toMatchObject({ value: note, editable: true });
  const repeat = controls.get(t.retry)!;
  expect(repeat.disabled).toBeFalsy();
  act(() => {
    repeat.onPress();
    repeat.onPress();
  });
  expect(retry).toHaveBeenCalledOnce();
  page({ ...draft, busy: true, failure });
  expect(controls.get(t.retry)?.disabled).toBe(true);
  await act(async () => {
    finish();
    await pending;
  });
  page({ ...draft, changed: false });
  expect(controls.has(t.retry)).toBe(false);
  expect(texts.some((text) => text.role === 'alert')).toBe(false);
  expect(inputs[0]?.value).toBe(note);
  expect(controls.get(words.save)?.disabled).toBe(true);
});
