import {
  act,
  createElement as h,
  useLayoutEffect,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import type { TextInputProps, TextProps, ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { WishesPage, WishesRow } from '../src/screens/VisitWishes';
import { visitCardWords } from '../src/screens/visitCardWords';
import { NO_WISHES, NOTE_MAX, wishesChanged } from '../src/wishes';

type ButtonProps = ComponentProps<typeof import('../src/ui').Button>;
const buttons = new Map<string, ButtonProps>();
const views: ViewProps[] = [];
const texts: TextProps[] = [];
let input: TextInputProps;
let hardwareBack: () => boolean;

vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  Keyboard: { dismiss: vi.fn() },
  BackHandler: {
    addEventListener(event: string, handler: typeof hardwareBack) {
      if (event === 'hardwareBackPress') hardwareBack = handler;
      return { remove: vi.fn() };
    },
  },
  View(props: ViewProps) {
    views.push(props);
    return props.children;
  },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text(props: TextProps) {
    texts.push(props);
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Heading: () => null,
  ErrorText: () => null,
  FieldInput(props: TextInputProps) {
    input = props;
    return null;
  },
  Button(props: ButtonProps) {
    useLayoutEffect(() => {
      buttons.set(props.label, props);
      return () => {
        buttons.delete(props.label);
      };
    }, [props]);
    return null;
  },
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
  views.length = texts.length = 0;
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const words = visitCardWords.en;
const saved = { ...NO_WISHES, note: 'x'.repeat(NOTE_MAX) };
function page(overrides: Partial<ComponentProps<typeof WishesPage>> = {}) {
  const props: ComponentProps<typeof WishesPage> = {
    t,
    locale: 'en',
    questions: { mood: false, note: true, drinks: [] },
    value: saved,
    changed: false,
    failure: null,
    busy: false,
    onSave: vi.fn(),
    onClose: vi.fn(),
    onChange: vi.fn(),
    ...overrides,
  };
  act(() => root.render(h(WishesPage, props)));
  return props;
}

it('stacks a long read-only summary at 320 px and 200% without an edit affordance', () => {
  const summary = saved.note.repeat(10);
  act(() => root.render(h(WishesRow, { locale: 'en', summary })));
  const row = views.find((view) => view.accessible);
  expect(row?.style).toContainEqual(
    expect.objectContaining({ flexDirection: 'column', alignItems: 'stretch' }),
  );
  expect(texts.map((text) => text.children)).toEqual([words.wishes, summary]);
  expect(texts.find((text) => text.children === summary)?.numberOfLines).toBeUndefined();
});

it('can save removal of the last wish from the back prompt and retry the failed deletion', async () => {
  const props = page();
  act(() => input.onChangeText!(''));
  expect(props.onChange).toHaveBeenCalledWith(NO_WISHES);
  const draft = page({ ...props, value: NO_WISHES, changed: wishesChanged(NO_WISHES, saved) });
  views.length = 0;
  act(() => {
    expect(hardwareBack()).toBe(true);
  });
  expect(views.find((view) => view.role === 'alertdialog')?.['aria-label']).toBe(words.unsaved);
  for (const label of [words.discard, words.save]) {
    expect(views).toContainEqual(
      expect.objectContaining({
        style: expect.objectContaining({ width: '100%' }),
        children: expect.objectContaining({ props: expect.objectContaining({ label }) }),
      }),
    );
  }
  act(() => buttons.get(words.save)!.onPress());
  expect(props.onSave).toHaveBeenCalledOnce();
  expect(buttons.has(words.discard)).toBe(false);

  const retry = vi.fn();
  page({ ...draft, failure: { message: 'Offline', retry } });
  expect(input.value).toBe('');
  await act(async () => {
    await buttons.get(t.retry)!.onPress();
  });
  expect(retry).toHaveBeenCalledOnce();
  expect(props.onSave).toHaveBeenCalledOnce();
  expect(props.onClose).not.toHaveBeenCalled();
  page({ ...draft, changed: false });
  expect(buttons.has(t.retry)).toBe(false);
  act(() => {
    hardwareBack();
  });
  expect(props.onClose).toHaveBeenCalledOnce();
});

it('only offers discard when editing closes after a failed save with a long draft', () => {
  const message = 'Changes are no longer allowed';
  const props = page({ changed: true, readOnly: true, failure: { message } });
  expect(input).toMatchObject({ value: saved.note, editable: false });
  act(() => {
    hardwareBack();
  });
  expect(views.find((view) => view.role === 'alertdialog')?.['aria-label']).toBe(message);
  expect(buttons.has(words.save)).toBe(false);
  expect(buttons.has(t.retry)).toBe(false);
  act(() => buttons.get(words.discard)!.onPress());
  expect(props.onClose).toHaveBeenCalledOnce();
  expect(props.onSave).not.toHaveBeenCalled();
});
