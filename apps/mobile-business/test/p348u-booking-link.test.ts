import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewProps, type TextProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { WEB_URL } from '../src/config';
import { DICTIONARIES, fill } from '../src/i18n';
import { BookingLinkScreen } from '../src/screens/BookingLinkScreen';

const dimensions = { width: 320, height: 568, fontScale: 2, scale: 1 };
type NodeProps = ViewProps & TextProps & { disabled?: boolean; onPress?: () => void };
const nodes = new Set<NodeProps>();

// Keep React effects, the real buttons and their current native accessibility props.
function Probe(props: NodeProps) {
  useLayoutEffect(() => {
    nodes.add(props);
    return () => {
      nodes.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => dimensions,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: Probe,
  View: Probe,
  Text: Probe,
  Pressable: Probe,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const b = t.bookingLink;
const name = 'Studio '.repeat(24) + 'Warszawa';
const location = { name, slug: 'warsaw', onlineBookingEnabled: true, defaultLocale: 'uk' };
const short = WEB_URL.replace(/\/+$/, '') + '/s/warsaw';
const full = WEB_URL.replace(/\/+$/, '') + '/uk/b/warsaw';
const send = t.businessMenu.share + ': ' + name;
const sendFull = b.share + ': ' + name;

async function open(locationId: string, read: () => Promise<unknown>) {
  const salon = {
    orgId: 'p348u',
    locationId,
    role: 'owner' as const,
    city: 'Warsaw',
    currency: 'PLN',
    orgName: 'Studio',
    locationName: 'Fallback',
  };
  const api = { location: read, staff: async () => [] } as unknown as BusinessApi;
  await act(async () =>
    root.render(createElement(BookingLinkScreen, { api, salon, t, onBack: vi.fn() })),
  );
}

const button = (label: string) =>
  [...nodes].find((n) => n.accessibilityRole === 'button' && n.accessibilityLabel === label);
const text = (value: string) => [...nodes].find((n) => n.children === value);
const press = async (label: string) => {
  await act(async () => {
    button(label)!.onPress!();
  });
};
function expectStatus(message: string) {
  expect(text(message)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
}

it('keeps the missing-link notice when a previous visit finishes late', async () => {
  let finish!: (value: typeof location) => void;
  const pending = new Promise<typeof location>((resolve) => {
    finish = resolve;
  });
  const read = vi.fn(() => pending);
  await open('return', read);
  expect(text(t.loading)).toBeDefined();
  expect(read).toHaveBeenCalledOnce();
  await act(async () => root.render(null));
  await open('return', async () => ({ onlineBookingEnabled: true }));
  const missing = fill(t.salon.missing, { list: b.title });
  expectStatus(missing);
  await act(async () => {
    finish(location);
  });
  expectStatus(missing);
  expect(
    [...nodes].filter((n) => n.accessibilityRole === 'button').map((n) => n.accessibilityLabel),
  ).toEqual([b.back]);
  expect(text(short)).toBeUndefined();
});

it('recovers from denied copy and failed sharing without mixing short and full link feedback', async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('denied'));
  let fail!: (cause: Error) => void;
  const pending = new Promise<void>((_, reject) => {
    fail = reject;
  });
  const share = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText }, share });
  await open('retry', async () => location);
  await press(b.labels.copy);
  expectStatus(b.labels.manual);
  expect(text(short)?.selectable).toBe(true);
  await press(b.labels.copy);
  expect(text(b.labels.manual)).toBeUndefined();
  expectStatus(b.copied);
  await press(t.navigation.more);
  await act(async () => {
    button(sendFull)!.onPress!();
    button(sendFull)!.onPress!();
    button(b.labels.copy)!.onPress!();
  });
  expect(share).toHaveBeenCalledExactlyOnceWith({
    title: name,
    text: fill(b.message, { name, url: full }),
    url: full,
  });
  expect(writeText.mock.calls).toEqual([[short], [short]]);
  for (const label of [send, sendFull, b.labels.copy]) expect(button(label)?.disabled).toBe(true);
  await act(async () => {
    fail(new Error('unavailable'));
  });
  expect(writeText).toHaveBeenLastCalledWith(full);
  expectStatus(b.failed);
  expectStatus(b.copied);
  await press(sendFull);
  expect(share).toHaveBeenCalledTimes(2);
  expect(text(b.failed)).toBeUndefined();
  expectStatus(b.labels.shared);
  expectStatus(b.copied);
});

it('keeps the full salon name scalable and the QR square within a narrow card', async () => {
  await open('narrow', async () => location);
  await press(t.navigation.more);
  for (const label of [send, sendFull]) expect(button(label)).toBeDefined();
  expect(text(short)?.accessibilityLabel).toBe(b.shortTitle + ': ' + short);
  expect(text(full)?.accessibilityLabel).toBe(b.title + ': ' + full);
  const caption = text(name)!;
  expect(caption.numberOfLines).toBeUndefined();
  expect(caption.allowFontScaling).not.toBe(false);
  expect(caption.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(dimensions.fontScale);
  const style = StyleSheet.flatten(caption.style)!;
  expect(style.maxWidth).toBe('100%');
  expect(style.height).toBeUndefined();
  expect(style.maxHeight).toBeUndefined();
  const width = dimensions.width - 80;
  const card = [...nodes].find((n) => n.onLayout)!;
  await act(async () => {
    card.onLayout!({ nativeEvent: { layout: { width } } } as Parameters<
      NonNullable<ViewProps['onLayout']>
    >[0]);
  });
  const qr = [...nodes].find((n) => n.testID === 'salon-qr')!;
  expect(qr).toMatchObject({ role: 'img', accessibilityLabel: b.qrAlt });
  const size = StyleSheet.flatten(qr.style)!;
  expect(size.width).toBeGreaterThan(0);
  expect(size.width).toBeLessThanOrEqual(width);
  expect(size.height).toBe(size.width);
});
