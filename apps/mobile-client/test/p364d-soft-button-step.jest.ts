import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Text, View } from 'react-native';
import { StepFooter, StepHeader } from '../src/screens/booking/BookingStepLayout';
import { SoftButton } from '../src/screens/booking/SoftButton';
jest.mock('../src/KeyboardSafe', () => ({ useKeyboardFooter: () => ({ inset: 0 }) }));
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    ActivityIndicator: () => null,
    View: jest.fn(children),
    ScrollView: children,
    Pressable: jest.fn(children),
    Text: jest.fn(() => null),
    StyleSheet: { create: (s: unknown) => s },
    Platform: { OS: 'android', select: (options: { default: unknown }) => options.default },
    AccessibilityInfo: { announceForAccessibility: jest.fn(), sendAccessibilityEvent: jest.fn() },
  };
});
let root: ReturnType<typeof createRoot>;
function mount(node: ReactNode) {
  let fontSize = 16;
  let resize!: () => void;
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {}, innerWidth: 320 },
    body: { appendChild: jest.fn() },
    createElement: () => ({ style: {}, appendChild: jest.fn(), remove: jest.fn() }),
  });
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: ownerDocument.defaultView,
    document: ownerDocument,
    getComputedStyle: () => ({ fontSize: fontSize + 'px' }),
    ResizeObserver: class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      clientWidth: 320,
      ownerDocument,
    }) as unknown as Element,
  );
  act(() => root.render(node));
  return (size: number) => {
    fontSize = size;
    act(() => resize());
  };
}

afterEach(() => {
  act(() => root.unmount());
  jest.clearAllMocks();
  for (const key of [
    'IS_REACT_ACT_ENVIRONMENT',
    'window',
    'document',
    'getComputedStyle',
    'ResizeObserver',
  ])
    Reflect.deleteProperty(globalThis, key);
});

const buttons = () => jest.mocked(Pressable).mock.calls.map(([p]) => p);
const texts = () => jest.mocked(Text).mock.calls.map(([p]) => p);
const views = () => jest.mocked(View).mock.calls.map(([p]) => p);
const label = 'Продолжить оформление записи '.repeat(15).trim();
const summary = { label, price: '120 zł', details: '60 минут' };

it.each(['soft', 'footer'])('%s blocks disabled taps and the second tap while busy', (kind) => {
  const submit = jest.fn();
  let finish!: () => void;
  function Action({ disabled }: { disabled: boolean }) {
    const [busy, setBusy] = useState(false);
    finish = () => setBusy(false);
    const press = () => {
      submit();
      setBusy(true);
    };
    return kind === 'soft'
      ? h(SoftButton, { label, disabled, busy, onPress: press, a11yLabel: '   ' })
      : h(StepFooter, { ...summary, disabled, busy, onNext: press });
  }
  mount(h(Action, { disabled: true }));
  const current = () => buttons().at(-1)!;
  function tap() {
    const button = current();
    if (!button.disabled) act(() => button.onPress!({} as never));
  }
  expect(current()).toMatchObject({
    accessibilityRole: 'button',
    accessibilityLabel: label,
    disabled: true,
    accessibilityState: { disabled: true, busy: false },
  });
  tap();
  expect(submit).not.toHaveBeenCalled();
  act(() => root.render(h(Action, { disabled: false })));
  tap();
  expect(current()).toMatchObject({
    disabled: true,
    'aria-busy': true,
    accessibilityState: { disabled: true, busy: true },
  });
  tap();
  expect(submit).toHaveBeenCalledTimes(1);
  act(finish);
  tap();
  expect(submit).toHaveBeenCalledTimes(2);
});

it('keeps long navigation and soft labels readable at 320px without limiting font scaling', () => {
  const title = 'Выберите удобное время '.repeat(20);
  const progress = 'Шаг 2 из 4';
  const back = 'Вернуться к выбору услуги';
  const close = 'Закрыть запись';
  mount(
    h(
      View,
      null,
      h(StepHeader, {
        title,
        progress,
        back,
        close,
        busy: true,
        onBack: jest.fn(),
        onClose: jest.fn(),
      }),
      h(SoftButton, { label, a11yLabel: '  Изменить время  ', onPress: jest.fn(), outline: true }),
    ),
  );
  expect(buttons().map((p) => p.accessibilityLabel)).toEqual([back, close, 'Изменить время']);
  for (const p of buttons().slice(0, 2))
    expect(p).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
  expect(views().map((p) => p.style)).toContainEqual(
    expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' }),
  );
  expect(texts().find((p) => p.children === title)).toMatchObject({
    role: 'heading',
    accessible: true,
    'aria-live': 'polite',
  });
  expect(texts().find((p) => p.children === progress)).toMatchObject({ 'aria-live': 'polite' });
  const soft = texts().find((p) => p.children === label)!;
  expect(soft.style).toContainEqual(expect.objectContaining({ maxWidth: '100%' }));
  for (const p of texts()) {
    expect(p.numberOfLines).toBeUndefined();
    expect(p.allowFontScaling).not.toBe(false);
  }
});

it('moves the payment summary to full width when 1rem grows from 16 to 32px at 320px', () => {
  const paymentHint = 'Оплата после визита '.repeat(20);
  const priceLabel = 'Было 150 zł, теперь 120 zł';
  const resize = mount(
    h(StepFooter, {
      ...summary,
      service: label,
      paymentHint,
      priceLabel,
      oldPrice: '150 zł',
      onNext: jest.fn(),
    }),
  );
  const payment = () =>
    views().find(
      (p) =>
        Array.isArray(p.children) &&
        p.children.some((child) => child?.props?.children === paymentHint),
    );
  expect(payment()?.style).toMatchObject({ maxWidth: '39%' });
  jest.clearAllMocks();
  resize(32);
  expect(payment()?.style).toMatchObject({ width: '100%' });
  expect(views()[0]!.style).toMatchObject({ maxHeight: '50%' });
  expect(texts().find((p) => p.accessibilityLabel === priceLabel)).toMatchObject({ role: 'group' });
  expect(texts().find((p) => p.children === paymentHint)!.numberOfLines).toBeUndefined();
  expect(buttons()[0]!.accessibilityLabel).toBe(label);
});
