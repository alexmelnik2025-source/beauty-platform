import { createElement, useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type AuditLog } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { HistoryScreen, SalonReadCache } from '../src/screens/HistoryScreen';

let more: (() => void) | undefined;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  FlatList: ({
    ListFooterComponent,
  }: {
    ListFooterComponent?: { props: { onPress?: () => void } };
  }) => {
    more = ListFooterComponent?.props.onPress;
    return null;
  },
}));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: vi.fn(react.useEffect) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => vi.restoreAllMocks());

const entry = {
  id: 'one',
  at: '2026-12-27T23:30:00Z',
  action: 'staff.override_set',
  entityType: 'staff',
  entityId: null,
  entityName: null,
  actor: null,
  fields: null,
  date: '2026-12-28',
};
const first = { items: [entry], next: 'one' };

function setup() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const fetch = vi.spyOn(api, 'auditLog');
  const salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'loc',
    locationName: 'Salon',
    role: 'owner' as const,
    city: 'Warsaw',
    currency: 'PLN',
  };
  const read = vi.spyOn(SalonReadCache.prototype, 'read');
  function mount() {
    // Start the lifetime and initial load, without registering a native back handler.
    vi.mocked(useEffect)
      .mockImplementationOnce((effect) => {
        effect();
      })
      .mockImplementationOnce((effect) => {
        effect();
      });
    renderToStaticMarkup(
      createElement(HistoryScreen, {
        api,
        salon,
        t: DICTIONARIES.ru,
        locale: 'ru',
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
      }),
    );
    return read.mock.results.at(-1)!.value;
  }
  return { fetch, mount, read, salon };
}

it.each([
  { items: [entry], next: 42 },
  { items: [{ ...entry, at: '2026-02-30T00:00:00Z' }], next: null },
  { items: [{ ...entry, at: 'invalid' }], next: null },
  { items: [{ ...entry, at: null }], next: null },
  { items: [{ ...entry, date: '2026-02-30' }], next: null },
  { items: [{ ...entry, date: 'broken' }], next: null },
  {
    items: [
      { ...entry, id: undefined },
      { ...entry, id: undefined },
    ],
    next: null,
  },
  { items: 'broken', next: null },
])('rejects unusable history before caching and allows retry %#', async (page) => {
  const { fetch, mount } = setup();
  fetch.mockResolvedValueOnce(page as AuditLog).mockResolvedValueOnce(first);
  await expect(mount()).rejects.toBeInstanceOf(ApiError);
  await expect(mount()).resolves.toEqual(first);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps the previous page and cursor after a broken older page, then accepts a retry', async () => {
  const { fetch, mount, read, salon } = setup();
  const older = { ...entry, id: 'two', date: null };
  fetch
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ items: [{ ...older, at: '' }], next: null })
    .mockResolvedValueOnce({ items: [entry, older], next: null });
  await mount();
  const cache = read.mock.contexts[0] as SalonReadCache<AuditLog>;
  mount();
  more!();
  more!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(cache.peek(salon)).toEqual(first);
  more!();
  await vi.waitFor(() => expect(cache.peek(salon)).toEqual({ items: [entry, older], next: null }));
  expect(fetch.mock.calls.map((call) => call[1])).toEqual([undefined, 'one', 'one']);
});
