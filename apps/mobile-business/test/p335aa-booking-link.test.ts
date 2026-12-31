import { createElement, useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { BookingLinkScreen } from '../src/screens/BookingLinkScreen';
import * as ui from '../src/ui';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
}));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: vi.fn(react.useEffect), useState: vi.fn(react.useState) };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.en;
const props = {
  api: {} as BusinessApi,
  t,
  salon: {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    city: 'Warsaw',
    currency: 'PLN',
    orgName: 'Studio',
    locationName: 'Studio',
  },
  onBack: vi.fn(),
};
const location = { slug: 'studio', onlineBookingEnabled: true };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each([{}, { slug: null }, { slug: '   ' }])('offers no copy, share or QR for %j', (data) => {
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]).mockReturnValueOnce([data, vi.fn()]);
  const html = render(createElement(BookingLinkScreen, props));
  expect(html).toContain(fill(t.salon.missing, { list: t.bookingLink.title }));
  expect(html).not.toContain('salon-qr');
  expect(html).not.toContain(t.bookingLink.labels.copy);
  expect(html).not.toContain(t.businessMenu.share);
});

it.each(LOCALES)('keeps named, usable actions on the narrow screen in %s', (locale) => {
  const chips = vi.spyOn(ui, 'Pressable');
  const words = DICTIONARIES[locale];
  const team = [
    null,
    { active: true, id: 'missing' },
    { active: true, id: 'blank', displayName: '  ' },
    { active: true, id: 'x'.repeat(5000), displayName: 'TooLong' },
    { active: true, id: 'anna', displayName: 'Anna' },
  ];
  vi.mocked(useState)
    .mockReturnValueOnce([true, vi.fn()])
    .mockReturnValueOnce([location, vi.fn()])
    .mockReturnValueOnce([team, vi.fn()]);
  const html = render(createElement(BookingLinkScreen, { ...props, t: words }));
  expect(html).toContain('aria-label="Anna"');
  expect(html).toContain(`aria-label="${words.businessMenu.share}: Studio"`);
  expect(html).toContain(`aria-label="${words.bookingLink.labels.copy}"`);
  expect(html).not.toContain('TooLong');
  expect(
    chips.mock.calls.filter(([p]) => 'aria-pressed' in p).map(([p]) => p.accessibilityLabel),
  ).toEqual(['Anna']);
});

it('ignores a location arriving after leaving the screen', async () => {
  let finish!: (value: typeof location) => void;
  const request = new Promise<typeof location>((resolve) => {
    finish = resolve;
  });
  const api = { location: vi.fn(() => request) } as unknown as BusinessApi;
  const loaded = vi.fn();
  vi.mocked(useState).mockReturnValueOnce([null, vi.fn()]).mockReturnValueOnce([null, loaded]);
  render(createElement(BookingLinkScreen, { ...props, api }));
  const close = vi.mocked(useEffect).mock.calls[0]![0]();
  expect(api.location).toHaveBeenCalledOnce();
  close?.();
  finish(location);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(loaded).not.toHaveBeenCalled();
});

it('clears stale copy feedback, blocks double taps and retries after both tools fail', async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('denied'))
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValue(undefined);
  const share = vi.fn().mockRejectedValue(new Error('unavailable'));
  vi.stubGlobal('navigator', { clipboard: { writeText }, share });
  const buttons = vi.spyOn(ui, 'Button');
  const feedback = vi.fn();
  // Expanded, location, team, selection, staff feedback, both errors, both retries, full link.
  for (const value of [false, location, [], '', null, null, null, 0, 0, null])
    vi.mocked(useState).mockReturnValueOnce([value, vi.fn()]);
  vi.mocked(useState).mockReturnValueOnce(['copied', feedback]);
  render(createElement(BookingLinkScreen, props));
  const press = (label: string) =>
    buttons.mock.calls.find(([p]) => p.label === label)![0].onPress();
  press(t.bookingLink.labels.copy);
  press(t.bookingLink.labels.copy);
  expect(writeText).toHaveBeenCalledOnce();
  expect(feedback).toHaveBeenCalledWith(null);
  await vi.waitFor(() => expect(feedback).toHaveBeenLastCalledWith('failed'));
  feedback.mockClear();
  press(t.businessMenu.share);
  press(t.businessMenu.share);
  await vi.waitFor(() => expect(feedback).toHaveBeenLastCalledWith('failed'));
  expect(share).toHaveBeenCalledOnce();
  press(t.businessMenu.share);
  await vi.waitFor(() => expect(feedback).toHaveBeenLastCalledWith('copied'));
  expect(writeText).toHaveBeenCalledTimes(3);
  for (const [url] of writeText.mock.calls) expect(url).toMatch(/\/s\/studio$/);
});
