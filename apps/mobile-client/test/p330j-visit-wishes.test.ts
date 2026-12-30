import { act, createElement as h, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { visitCardWords } from '../src/screens/visitCardWords';
import { WishesPage, WishesRow } from '../src/screens/VisitWishes';
import { NO_WISHES, type WishQuestions } from '../src/wishes';

const remove = vi.fn();
const buttons = new Map<string, () => void>();
const labels = new Set<string>();
const dimensions = { width: 320, fontScale: 2 };
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  BackHandler: { addEventListener: () => ({ remove }) },
  Keyboard: { dismiss: vi.fn() },
  useWindowDimensions: () => dimensions,
  StyleSheet: { create: (styles: unknown) => styles },
  Text: () => null,
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Heading: () => null,
  ErrorText: () => null,
  Button({ label, disabled, busy, onPress }: ComponentProps<typeof import('../src/ui').Button>) {
    if (!disabled && !busy) buttons.set(label, onPress);
    return null;
  },
  Pressable({ accessibilityLabel }: { accessibilityLabel: string }) {
    labels.add(accessibilityLabel);
    return null;
  },
  FieldInput({ accessibilityLabel }: { accessibilityLabel: string }) {
    labels.add(accessibilityLabel);
    return null;
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  buttons.clear();
  labels.clear();
});

const t = DICTIONARIES.en;
const words = visitCardWords.en;
function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  return {
    render(node: ReactNode) {
      buttons.clear();
      labels.clear();
      act(() => root.render(node));
    },
    unmount() {
      act(() => root.unmount());
    },
  };
}

const page = {
  t,
  locale: 'en',
  questions: { mood: false, note: true, drinks: [] },
  value: { ...NO_WISHES, note: 'Hello' },
  changed: true,
  busy: false,
  failure: null,
  onChange: vi.fn(),
  onClose: vi.fn(),
  onSave: vi.fn(),
} satisfies ComponentProps<typeof WishesPage>;

it('leaves no discard action during a retry and allows another retry after failure', async () => {
  const root = mount();
  const retry = vi.fn();
  const failure = { message: 'Offline', retry };
  try {
    root.render(h(WishesPage, { ...page, failure }));
    act(() => buttons.get(t.visit.back)!());
    expect(buttons.has(words.discard)).toBe(true);
    const repeat = buttons.get(t.retry)!;
    await act(async () => {
      repeat();
      repeat();
    });
    expect(retry).toHaveBeenCalledTimes(1);
    root.render(h(WishesPage, { ...page, busy: true }));
    expect([...buttons.keys()]).toEqual([]);
    root.render(h(WishesPage, { ...page, failure }));
    expect(buttons.has(words.discard)).toBe(false);
    await act(async () => {
      buttons.get(t.retry)!();
    });
    expect(retry).toHaveBeenCalledTimes(2);
    expect(page.onSave).not.toHaveBeenCalled();
    expect(page.onClose).not.toHaveBeenCalled();
  } finally {
    root.unmount();
  }
  expect(remove).toHaveBeenCalledOnce();
});

it('keeps back available without questions and labels remaining fields at large text sizes', () => {
  const root = mount();
  try {
    for (const questions of [
      { mood: false, note: false, drinks: [] },
      {},
      { drinks: ['unknown'] },
    ]) {
      root.render(
        h(WishesPage, {
          ...page,
          questions: questions as WishQuestions,
          value: NO_WISHES,
          changed: false,
        }),
      );
      expect(labels.size).toBe(0);
      expect([...buttons.keys()]).toEqual([t.visit.back]);
    }
    root.render(h(WishesPage, page));
    expect([...labels]).toEqual([t.wishStep.noteQ]);
    const summary = 'Long wish '.repeat(20);
    root.render(h(WishesRow, { locale: 'en', summary, onPress: vi.fn() }));
    expect([...labels]).toEqual([`${words.wishes}: ${summary}`]);
  } finally {
    root.unmount();
  }
});

it('releases the back handler while a late retry is still pending', async () => {
  const root = mount();
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const retry = vi.fn(() => pending);
  root.render(h(WishesPage, { ...page, failure: { message: 'Offline', retry } }));
  const repeat = buttons.get(t.retry)!;
  act(() => {
    repeat();
  });
  root.unmount();
  expect(remove).toHaveBeenCalledOnce();
  await act(async () => {
    finish();
    await pending;
  });
  expect(retry).toHaveBeenCalledOnce();
  expect(page.onChange).not.toHaveBeenCalled();
  expect(page.onClose).not.toHaveBeenCalled();
});
