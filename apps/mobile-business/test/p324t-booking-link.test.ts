import { createElement, useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { BookingLinkScreen } from '../src/screens/BookingLinkScreen';
import * as ui from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: vi.fn(react.useEffect), useState: vi.fn(react.useState) };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const props = {
  api: {} as BusinessApi,
  t: DICTIONARIES.en,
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
const location = { slug: 'studio', name: 'Studio', onlineBookingEnabled: true };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(LOCALES)('labels links even with incomplete salon data in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const loaded = { slug: 'studio', defaultLocale: 42, onlineBookingEnabled: true };
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]).mockReturnValueOnce([loaded, vi.fn()]);
  const page = render(createElement(BookingLinkScreen, { ...props, t }));
  expect(page).toContain('/pl/b/studio');
  expect(page).toContain(`aria-label="${t.businessMenu.share}: Studio"`);
  expect(page).toContain(`aria-label="${t.bookingLink.share}: Studio"`);
  expect(page).not.toContain('undefined');
});

it('copies the short URL and prevents concurrent sends', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const share = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText }, share });
  const buttons = vi.spyOn(ui, 'Button');
  vi.mocked(useState)
    .mockReturnValueOnce([false, vi.fn()])
    .mockReturnValueOnce([{ ...location, name: '  ' }, vi.fn()]);
  render(createElement(BookingLinkScreen, props));
  const press = (label: string) =>
    buttons.mock.calls.find(([button]) => button.label === label)![0].onPress();
  press(props.t.bookingLink.labels.copy);
  press(props.t.businessMenu.share);
  expect(share).not.toHaveBeenCalled();
  expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\/s\/studio$/));
  await new Promise((resolve) => setTimeout(resolve, 0));
  press(props.t.businessMenu.share);
  press(props.t.businessMenu.share);
  expect(share).toHaveBeenCalledTimes(1);
  expect(share).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'Studio', url: writeText.mock.calls[0]![0] }),
  );
});

it('retries a network failure and an empty response without caching either', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null);
  read.mockResolvedValueOnce(location);
  const api = { location: read } as unknown as BusinessApi;
  const salon = { ...props.salon };
  const failed = vi.fn();
  const loaded = vi.fn();
  function open() {
    vi.mocked(useEffect).mockClear();
    vi.mocked(useState)
      .mockReturnValueOnce([null, vi.fn()])
      .mockReturnValueOnce([null, loaded])
      .mockReturnValueOnce([[], vi.fn()])
      .mockReturnValueOnce(['', vi.fn()])
      .mockReturnValueOnce([null, vi.fn()])
      .mockReturnValueOnce([null, failed]);
    render(createElement(BookingLinkScreen, { ...props, salon, api }));
    return vi.mocked(useEffect).mock.calls[0]![0]();
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    failed.mockClear();
    const close = open();
    await vi.waitFor(() =>
      expect(failed).toHaveBeenCalledWith(expect.objectContaining({ cause: expect.any(Error) })),
    );
    close?.();
  }
  const finish = open();
  await vi.waitFor(() => expect(loaded).toHaveBeenCalledWith(location));
  expect(read).toHaveBeenCalledTimes(3);
  finish?.();
});
