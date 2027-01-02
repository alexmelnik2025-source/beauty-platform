import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Text, View, useWindowDimensions, type TextStyle } from 'react-native';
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

it('ignores repeated taps and copy while sharing, then allows a retry after cancellation', async () => {
  let cancel!: (error: Error) => void;
  share.mockReturnValueOnce(
    new Promise((_, reject) => {
      cancel = reject;
    }),
  );
  await render();
  await act(async () => {
    button(w.share).onPress();
    button(w.share).onPress();
    button(w.copy).onPress();
  });
  expect(share).toHaveBeenCalledTimes(1);
  await act(async () => cancel(new DOMException('Closed', 'AbortError')));
  expect(writeText).not.toHaveBeenCalled();
  expect(status()).toBeUndefined();
  await act(async () => button(w.copy).onPress());
  expect(writeText).toHaveBeenCalledWith('http://localhost:3000/pl/b/studio?ref=ANNA7K2M');
  expect(status()?.children).toBe(w.linkCopied);
});

it('copies the invitation on share failure and announces a clipboard error with the code', async () => {
  share.mockRejectedValue(new Error('Unavailable'));
  await render();
  await act(async () => button(w.share).onPress());
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(writeText.mock.calls[0]![0]).toMatch(/Studio.*ANNA7K2M.*https?:.*studio/);
  expect(status()).toMatchObject({ children: w.textCopied, 'aria-live': 'polite' });
  writeText.mockRejectedValueOnce(new Error('Denied'));
  await act(async () => button(w.share).onPress());
  expect(status()?.children).toBe(w.failed.replace('{code}', 'ANNA7K2M'));
});

it('does not report a late clipboard result for a replacement code', async () => {
  let finish!: () => void;
  writeText.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await render();
  await act(async () => button(w.copy).onPress());
  await render({ ...card, referral: { ...card.referral, code: 'NEW23456' } });
  await act(async () => finish());
  expect(status()).toBeUndefined();
});

it('omits empty referrals and cards without a salon name', async () => {
  for (const data of [
    {},
    { ...card, referral: {} },
    { ...card, organization: {} },
    { ...card, organization: null },
  ]) {
    await render(data);
    expect(Button).not.toHaveBeenCalled();
    expect(Text).not.toHaveBeenCalled();
  }
});

it('keeps copy and valid friend rows without a booking link or complete rewards', async () => {
  await render({
    ...card,
    bookingSlug: ' ',
    referral: { code: ' ANNA7K2M ', friends: [null, {}, { status: 'waiting' }] },
  });
  expect(Button).toHaveBeenCalledTimes(1);
  expect(button(w.copy).a11yLabel).toBe(`${w.copy}: ${w.yourCode}, Studio`);
  expect(jest.mocked(Text).mock.calls.map(([props]) => props.children)).toContain(w.friend);
});

it('does not offer an incomplete code but keeps existing visits', async () => {
  await render({ ...card, referral: { code: 'ANNA7K2', friends: [{ status: 'waiting' }] } });
  expect(Button).not.toHaveBeenCalled();
  expect(jest.mocked(Text).mock.calls.map(([props]) => props.children)).toContain(w.friend);
});

it('ignores a late result after leaving and reopening the card', async () => {
  let finish!: () => void;
  writeText.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await render();
  await act(async () => button(w.copy).onPress());
  await act(async () => root.render(null));
  await render();
  await act(async () => finish());
  expect(status()).toBeUndefined();
});

it('allows wrapping at 320 px with 200% text and labels both actions with the salon', async () => {
  const { width, fontScale } = useWindowDimensions();
  const firstName = 'Alexandra'.repeat(6);
  await render({
    ...card,
    referral: { ...card.referral, friends: [{ status: 'waiting', firstName }] },
  });
  expect(button(w.share).a11yLabel).toBe(`${w.share}: ${w.title}, Studio`);
  expect(button(w.copy).a11yLabel).toContain('Studio');
  const texts = jest.mocked(Text).mock.calls.map(([props]) => props);
  const code = texts.find((p) => p.testID === 'referral-code')!;
  expect(code.style).toMatchObject({ maxWidth: '100%', overflowWrap: 'anywhere' });
  const name = texts.find((p) => p.children === firstName)!;
  // Even half an em per letter exceeds the available width at this scale.
  expect((firstName.length * (name.style as TextStyle).fontSize! * fontScale) / 2).toBeGreaterThan(
    width,
  );
  expect(name.style).toMatchObject({ overflowWrap: 'anywhere' });
  for (const text of texts) {
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
  }
  const rows = jest
    .mocked(View)
    .mock.calls.map(([props]) => props.style)
    .filter(
      (style) =>
        style &&
        typeof style === 'object' &&
        'flexDirection' in style &&
        style.flexDirection === 'row',
    );
  // The link with its QR code, the two buttons and a friend.
  expect(rows).toHaveLength(3);
  for (const row of rows) expect(row).toMatchObject({ flexWrap: 'wrap' });
});
