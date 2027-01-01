import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewProps, type TextProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { WEB_URL } from '../src/config';
import { DICTIONARIES, fill } from '../src/i18n';
import { BookingLinkScreen, MenuBookingLink } from '../src/screens/BookingLinkScreen';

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

const t = DICTIONARIES.uk;
const b = t.bookingLink;
const base = WEB_URL.replace(/\/+$/, '');
const slug = 'salon-'.repeat(20) + 'warszawa';
const short = base + '/s/' + slug;
const full = base + '/pl/b/' + slug;
const staff = { id: 'a+b', displayName: 'Anna', active: true };

function props(locationId: string, publicSlug: string | null, onlineBookingEnabled: boolean) {
  const salon = {
    orgId: 'p357c',
    locationId,
    role: 'owner' as const,
    city: 'Warsaw',
    currency: 'PLN',
    orgName: 'Studio',
    locationName: 'Studio',
  };
  const api = {
    location: async () => ({ slug: publicSlug, defaultLocale: 'pl', onlineBookingEnabled }),
    staff: async () => [staff],
  } as unknown as BusinessApi;
  return { api, salon, t, onBack: vi.fn() };
}

const text = (value: string) => [...nodes].find((n) => n.children === value);
const button = (label: string) =>
  [...nodes].find((n) => n.accessibilityRole === 'button' && n.accessibilityLabel === label);
async function press(label: string) {
  const action = button(label);
  expect(action?.disabled).not.toBe(true);
  await act(async () => {
    action!.onPress!();
  });
}
function status(message: string) {
  expect(text(message)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
}

it('opens the missing-link notice from the menu without enabling sharing', async () => {
  const missing = props('missing', null, true);
  const onOpen = () => root.render(createElement(BookingLinkScreen, missing));
  await act(async () => root.render(createElement(MenuBookingLink, { ...missing, onOpen })));
  expect(text(fill(t.salon.missing, { list: t.businessMenu.booking }))).toBeDefined();
  expect(button(t.businessMenu.share)?.disabled).toBe(true);
  await press(b.open);
  status(fill(t.salon.missing, { list: b.title }));
  expect(button(b.labels.copy)).toBeUndefined();
  expect(button(t.navigation.more)).toBeUndefined();
  expect(text(b.offline)).toBeUndefined();
});

it('keeps long links intact at 320 px and resets the warning and expanded links on salon change', async () => {
  await act(async () => root.render(createElement(BookingLinkScreen, props('off', slug, false))));
  expect(text(b.offline)).toBeDefined();
  await press(t.navigation.more);
  for (const [url, title] of [
    [short, b.shortTitle],
    [full, b.title],
  ] as const) {
    const link = text(url);
    expect(link).toMatchObject({ selectable: true, accessibilityLabel: title + ': ' + url });
    expect(link?.numberOfLines).toBeUndefined();
  }
  const card = [...nodes].find((n) => n.onLayout)!;
  const width = dimensions.width - 80;
  await act(async () => {
    card.onLayout!({ nativeEvent: { layout: { width } } } as Parameters<
      NonNullable<ViewProps['onLayout']>
    >[0]);
  });
  const qr = [...nodes].find((n) => n.testID === 'salon-qr')!;
  const size = StyleSheet.flatten(qr.style)!;
  expect(size.width).toBeGreaterThan(0);
  expect(size.width).toBeLessThanOrEqual(width);
  expect(size.height).toBe(size.width);
  await act(async () => root.render(createElement(BookingLinkScreen, props('on', 'other', true))));
  expect(text(base + '/s/other')).toBeDefined();
  expect(text(b.offline)).toBeUndefined();
  expect(text(short)).toBeUndefined();
  expect(text(full)).toBeUndefined();
  expect([...nodes].some((n) => n.testID === 'salon-qr')).toBe(false);
});

it('separates specialist share failures from embed copy failures and clears each on recovery', async () => {
  const share = vi
    .fn()
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockRejectedValueOnce({ name: 'AbortError' });
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('denied'))
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });
  await act(async () => root.render(createElement(BookingLinkScreen, props('staff', slug, true))));
  await press(t.navigation.more);
  await press(staff.displayName);
  await press(b.staffQrShare);
  const url = short + '?utm_source=qr&staff=a%2Bb';
  expect(share).toHaveBeenCalledExactlyOnceWith({
    title: staff.displayName,
    url,
    text: fill(b.staffQrMessage, { name: staff.displayName, salon: 'Studio', url }),
  });
  expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
  status(b.failed);
  const copy = b.embedCopy + ': ' + b.embedTitle;
  const embed =
    '<script src="' + base + '/embed.js" data-salon="' + slug + '" data-lang="pl" async></script>';
  await press(copy);
  expect(writeText).toHaveBeenLastCalledWith(embed);
  const embedError = b.embedCopy + ' — ' + t.error.generic;
  status(embedError);
  status(b.failed);
  await press(b.staffQrShare);
  status(b.labels.cancelled);
  expect(text(b.failed)).toBeUndefined();
  status(embedError);
  await press(copy);
  expect(writeText.mock.calls).toEqual([[url], [embed], [embed]]);
  expect(text(embedError)).toBeUndefined();
  status(b.codeCopied);
  status(b.labels.cancelled);
});
