import { createElement as h, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { pl as t } from '../src/locales/pl';
import { FavoritesView } from '../src/screens/FavoritesView';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const { StyleSheet } = await vi.importActual<{
  StyleSheet: { getSheet(): { textContent: string } };
}>('react-native-web');

it('wraps the full address and paused notice on the last card in a 320px column', () => {
  const street = 'Długa'.repeat(40);
  const items = Array.from({ length: 100 }, (_, i) => ({
    slug: 'studio-' + i,
    name: 'Studio ' + i,
    bookable: i !== 99,
    timezone: '',
    todayHours: [],
    addressLine: i === 99 ? street : '',
    postalCode: '00-001',
    state: null,
    city: 'Warszawa',
    addedAt: '2026-12-01',
  }));
  const html = renderToStaticMarkup(
    h(
      'div',
      { style: { width: 320 } },
      h(FavoritesView, {
        items,
        t,
        locale: 'pl',
        onBook: vi.fn(),
        onOpen: vi.fn(),
        onRemove: vi.fn(),
      }),
    ),
  );
  const cards = html.split('role="article"').slice(1);
  expect(cards).toHaveLength(items.length);
  const last = cards.at(-1)!;
  const css = StyleSheet.getSheet().textContent;
  for (const text of [street + ', 00-001 Warszawa', t.favorites.notBookable]) {
    expect(last).toContain('>' + text + '<');
    const tag = last
      .slice(0, last.indexOf('>' + text + '<'))
      .split('<')
      .at(-1)!;
    const classes = tag.match(/class="([^"]+)"/)![1]!.split(' ');
    expect(classes.some((name) => css.includes('.' + name + '{overflow-wrap:anywhere;'))).toBe(
      true,
    );
  }
  expect(last).toContain(t.favorites.remove + ': Studio 99');
});
