import { createElement, useEffect, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, StaffList } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { BookingLinkScreen, MenuBookingLink, MyLinkScreen } from '../src/screens/BookingLinkScreen';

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

it.each([
  [undefined, 'pl'],
  ['  ', 'pl'],
  ['sq', 'sq'],
  ['tr', 'tr'],
])('builds working menu, booking and embed links for locale %s', (defaultLocale, expected) => {
  const loaded = { ...location, defaultLocale };
  vi.mocked(useState).mockReturnValueOnce([loaded, vi.fn()]);
  const menu = render(createElement(MenuBookingLink, { ...props, onOpen: vi.fn() }));
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]).mockReturnValueOnce([loaded, vi.fn()]);
  const page = render(createElement(BookingLinkScreen, props));
  expect(menu).toContain('/' + expected + '/b/studio');
  expect(page).toContain('/' + expected + '/b/studio');
  expect(page).toContain('data-lang=&quot;' + expected + '&quot;');
  expect(page).toContain('/s/studio');
});

it.each(LOCALES)(
  'does not offer a personal QR or sharing without a specialist id in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    vi.mocked(useState).mockReturnValueOnce([{ ...location, defaultLocale: locale }, vi.fn()]);
    const staff = { active: true, displayName: 'Anna' } as StaffList[number];
    const html = render(createElement(MyLinkScreen, { ...props, t, staff }));
    expect(html).not.toContain('staff=undefined');
    expect(html).not.toContain('my-qr');
    expect(html).toContain(fill(t.salon.missing, { list: t.bookingLink.title }));
  },
);

it('does not select a specialist with an empty id when opening More', () => {
  vi.mocked(useState)
    .mockReturnValueOnce([true, vi.fn()])
    .mockReturnValueOnce([{ ...location, defaultLocale: 'en' }, vi.fn()])
    .mockReturnValueOnce([
      [
        { active: true, id: '', displayName: 'Anna' },
        { active: true, id: 'two', displayName: 'Ola' },
      ],
      vi.fn(),
    ]);
  const page = render(createElement(BookingLinkScreen, props));
  expect(page).toContain('Ola');
  expect(page).not.toContain('staff-qr');
  expect(page).not.toContain('Anna');
});

it('allows retry after an object instead of a staff list, without caching it', async () => {
  const staff = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce([]);
  const api = { staff } as unknown as BusinessApi;
  const salon = { ...props.salon };
  const failed = vi.fn();
  const loaded = vi.fn();
  function open() {
    vi.mocked(useEffect).mockClear();
    vi.mocked(useState)
      .mockReturnValueOnce([true, vi.fn()])
      .mockReturnValueOnce([{ ...location, defaultLocale: 'pl' }, vi.fn()])
      .mockReturnValueOnce([[], loaded])
      .mockReturnValueOnce(['', vi.fn()])
      .mockReturnValueOnce([null, vi.fn()])
      .mockReturnValueOnce([null, vi.fn()])
      .mockReturnValueOnce([null, failed]);
    render(createElement(BookingLinkScreen, { ...props, api, salon }));
    return vi.mocked(useEffect).mock.calls[1]![0]();
  }
  const close = open();
  await vi.waitFor(() =>
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ cause: expect.any(Error) })),
  );
  close?.();
  const finish = open();
  await vi.waitFor(() => expect(loaded).toHaveBeenCalledWith([]));
  expect(staff).toHaveBeenCalledTimes(2);
  finish?.();
});
