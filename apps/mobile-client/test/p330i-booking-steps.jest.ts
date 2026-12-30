import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccessibilityInfo, Platform, Pressable, Text, View } from 'react-native';
import { StepFooter, StepHeader } from '../src/screens/booking/BookingStepLayout';
import { SoftButton } from '../src/screens/booking/SoftButton';
import { useAnnounceSelection } from '../src/screens/booking/useAnnounceSelection';
import { useLargeText } from '../src/screens/useLargeText';

jest.mock('../src/screens/useLargeText', () => ({ useLargeText: jest.fn() }));
jest.mock('../src/KeyboardSafe', () => ({ useKeyboardFooter: () => ({ inset: 0 }) }));
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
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
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const render = (node: ReactNode) => act(async () => root.render(node));

it.each(['android', 'web'] as const)(
  'moves focus on step changes, never on busy updates (%s)',
  async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    const target = { focus: jest.fn() };
    jest.mocked(Text).mockImplementation((props) => {
      if (props.role === 'heading' && props.ref && typeof props.ref !== 'function')
        Object.assign(props.ref, { current: target });
      return null;
    });
    const props = {
      title: 'Service',
      back: 'Back',
      close: 'Close',
      onBack: jest.fn(),
      onClose: jest.fn(),
      busy: false,
    };
    await render(h(StepHeader, props));
    jest.clearAllMocks();
    await render(h(StepHeader, { ...props, title: 'Time' }));
    await render(h(StepHeader, { ...props, title: 'Time', busy: true }));
    expect(target.focus).toHaveBeenCalledTimes(os === 'web' ? 1 : 0);
    if (os === 'web')
      expect(jest.mocked(Text).mock.calls.map(([p]) => p)).toContainEqual(
        expect.objectContaining({ role: 'heading', tabIndex: -1 }),
      );
    expect(jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mock.calls).toEqual(
      os === 'web' ? [] : [[target, 'focus']],
    );
  },
);

it('ignores blank and repeated announcements but allows reselecting after clearing', async () => {
  function Selection({ value }: { value: string }) {
    useAnnounceSelection(value);
    return null;
  }
  for (const value of ['10:00', ' 10:00 ', '  ', '10:00'])
    await render(h(StrictMode, null, h(Selection, { value })));
  expect(jest.mocked(AccessibilityInfo.announceForAccessibility).mock.calls).toEqual([
    ['10:00'],
    ['10:00'],
  ]);
});

it('gives payment and action separate rows at 200% text', async () => {
  jest.mocked(useLargeText).mockReturnValue(true);
  await render(
    h(StepFooter, {
      price: '1 250 zł',
      paymentHint: 'Pay at salon',
      details: '',
      label: 'Confirm',
      onNext: jest.fn(),
    }),
  );
  const styles = jest
    .mocked(View)
    .mock.calls.map(([p]) => p.style)
    .flat();
  expect(styles).toContainEqual(expect.objectContaining({ width: '100%' }));
  expect(styles).not.toContainEqual(expect.objectContaining({ maxWidth: '39%' }));
});

it('bounds a long busy button by its parent and keeps a readable name', async () => {
  const label = 'Move appointment';
  await render(h(SoftButton, { label, a11yLabel: ' ', busy: true, onPress: jest.fn() }));
  const props = jest.mocked(Pressable).mock.calls[0]![0];
  const style = typeof props.style === 'function' ? props.style({ pressed: false }) : props.style;
  expect([style].flat(2)).toContainEqual(expect.objectContaining({ maxWidth: '100%' }));
  expect(props).toMatchObject({
    accessibilityLabel: label,
    disabled: true,
    accessibilityState: { disabled: true, busy: true },
  });
});
