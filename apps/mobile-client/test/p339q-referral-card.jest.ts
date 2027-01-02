import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Text, View, useWindowDimensions, type TextStyle, type ViewStyle } from 'react-native';
import type { ClientLoyaltyCard } from '../src/api';
import { referralWords } from '../src/referralWords';
import { ReferralCard } from '../src/screens/ReferralCard';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: jest.fn(({ children }: { children: ReactNode }) => children),
  Text: jest.fn(() => null),
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Button: jest.fn(() => null),
  colors: {},
}));
// The QR code is SVG, which this test DOM cannot draw.
jest.mock('../src/QrView', () => ({ QrView: () => null }));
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
const w = referralWords.pl;
const card = {
  organization: { id: 'one', name: 'Studio' },
  bookingSlug: 'studio',
  currency: 'PLN',
  referral: { code: ' ANNA7K2M ', friendPercent: 15, rewardGrosze: 2000, friends: [] },
};
const share = jest.fn<() => Promise<void>>();
const writeText = jest.fn<(text: string) => Promise<void>>();
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
beforeEach(() => {
  share.mockReset().mockResolvedValue(undefined);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { share, clipboard: { writeText } },
  });
});
afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
});

async function render(data: unknown = card) {
  jest.mocked(Button).mockClear();
  jest.mocked(Text).mockClear();
  await act(async () =>
    root.render(createElement(ReferralCard, { card: data as ClientLoyaltyCard, locale: 'pl' })),
  );
}
function button(label: string) {
  return jest
    .mocked(Button)
    .mock.calls.map(([props]) => props)
    .findLast((props) => props.label === label)!;
}
function status() {
  return jest
    .mocked(Text)
    .mock.calls.map(([props]) => props)
    .findLast((props) => props.role === 'status');
}

it.each(['leave', 'empty code', 'new link'])(
  'skips late clipboard fallback after %s',
  async (change) => {
    let fail!: (error: Error) => void;
    share.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    await render();
    await act(async () => {
      button(w.share).onPress();
      button(w.share).onPress();
    });
    expect(share).toHaveBeenCalledTimes(1);
    if (change === 'leave') await act(async () => root.render(null));
    else if (change === 'empty code') {
      await render({ ...card, referral: { code: '   ', friends: [null, { status: 'waiting' }] } });
      expect(Button).not.toHaveBeenCalled();
      expect(jest.mocked(Text).mock.calls.map(([p]) => p.children)).toContain(w.friend);
    } else await render({ ...card, bookingSlug: 'new-studio' });
    await act(async () => fail(new Error('Unavailable')));
    expect(writeText).not.toHaveBeenCalled();
    expect(status()).toBeUndefined();
  },
);

it('exposes pending copy, blocks both actions and lets the user retry', async () => {
  let finish!: () => void;
  writeText.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await render();
  await act(async () => {
    button(w.copy).onPress();
    button(w.copy).onPress();
    button(w.share).onPress();
  });
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(share).not.toHaveBeenCalled();
  expect(button(w.copy).busy).toBe(true);
  expect(button(w.share).disabled).toBe(true);
  await act(async () => finish());
  expect(button(w.copy).busy).toBe(false);
  expect(button(w.share).disabled).toBe(false);
  expect(status()?.children).toBe(w.linkCopied);
  await act(async () => button(w.copy).onPress());
  expect(writeText).toHaveBeenCalledTimes(2);
});

it('keeps the code readable and identifies both actions at 320px and 200% text', async () => {
  await render();
  const { width, fontScale } = useWindowDimensions();
  const code = jest.mocked(Text).mock.calls.find(([p]) => p.testID === 'referral-code')![0];
  expect(code).toMatchObject({
    selectable: true,
    accessibilityLabel: w.yourCode + ': A N N A 7 K 2 M',
    style: { maxWidth: '100%', overflowWrap: 'anywhere' },
  });
  expect(code.numberOfLines).toBeUndefined();
  expect(code.allowFontScaling).not.toBe(false);
  const styles = jest.mocked(View).mock.calls.map(([p]) => p.style);
  expect(styles).toContainEqual(
    expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' }),
  );
  expect(styles).toContainEqual(
    expect.objectContaining({ flexBasis: expect.any(Number), flexShrink: 1 }),
  );
  const { fontSize, letterSpacing } = code.style as TextStyle;
  expect(8 * (fontSize! * fontScale * 0.6 + letterSpacing!)).toBeGreaterThan(width - 48);
  for (const style of styles as ViewStyle[]) {
    if (typeof style?.flexBasis === 'number')
      expect(style.flexBasis).toBeLessThanOrEqual(width / fontScale);
  }
  expect(button(w.copy).a11yLabel).toBe(`${w.copy}: ${w.link}, Studio`);
  expect(button(w.share).a11yLabel).toBe(`${w.share}: ${w.title}, Studio`);
});
