import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ClientApi, type FavoriteSalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { FavoritesView, removeEntry } from '../src/screens/FavoritesView';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const salon: FavoriteSalon = {
  slug: 'studio',
  name: 'Studio',
  bookable: true,
  timezone: 'Europe/Warsaw',
  todayHours: [],
  addressLine: '',
  postalCode: '',
  state: null,
  city: 'Warszawa',
  addedAt: '2026-12-28T10:00:00Z',
};

function render(items: unknown, locale: keyof typeof DICTIONARIES = 'pl') {
  return renderToStaticMarkup(
    createElement(FavoritesView, {
      items: items as FavoriteSalon[],
      locale,
      t: DICTIONARIES[locale],
      onOpen: vi.fn(),
      onBook: vi.fn(),
      onRemove: vi.fn(),
    }),
  );
}

it('keeps valid favorites after incomplete rows and deduplicates only usable cards', () => {
  const html = render([null, { ...salon, name: ' ' }, { ...salon, slug: '' }, salon, salon]);
  expect(html.match(/role="article"/g)).toHaveLength(1);
  expect(html).toContain(`aria-label="${DICTIONARIES.pl.salon.book}: Studio"`);
});

it('handles a missing items list', () => {
  expect(render(undefined)).toContain(DICTIONARIES.pl.favorites.empty);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'distinguishes unknown hours from a day off in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    expect(render([salon], locale)).toContain(t.salon.closedNow);
    for (const patch of [
      { todayHours: undefined },
      { todayHours: [{ start: '09:00' }] },
      { timezone: undefined },
    ]) {
      const html = render([{ ...salon, ...patch }], locale);
      expect(html).not.toContain('role="status"');
      expect(html).toContain(`aria-label="${t.salon.book}: Studio"`);
    }
  },
);

it('keeps booking available when the device cannot resolve the salon time zone', () => {
  const html = render([{ ...salon, timezone: 'Unknown/City' }]);
  expect(html).not.toContain('role="status"');
  expect(html).toContain(DICTIONARIES.pl.salon.book);
});

it('does not confirm deletion after 404 when a favorite cannot be identified', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ locale: 'en' }))
    .mockResolvedValueOnce(Response.json({}, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ items: [{ name: 'Studio' }] }));
  const api = new ClientApi('', { get: async () => 'test', set: vi.fn() }, request);
  await api.restore();
  await expect(removeEntry(api, 'favorites', 'studio')).rejects.toMatchObject({ status: 404 });
});
