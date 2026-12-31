import { createElement, type ComponentProps, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { FavoriteSalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { FavoritesView } from '../src/screens/FavoritesView';
import type { Button } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const actions = new Map<string, () => void>();
vi.mock('../src/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('../src/ui')>();
  return {
    ...ui,
    Button(props: ComponentProps<typeof Button>) {
      if (props.a11yLabel) actions.set(props.a11yLabel, props.onPress);
      return createElement(ui.Button, props);
    },
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const salon = { slug: 'studio', name: 'Studio', bookable: true, city: 'Warszawa' };
function render(
  items: unknown[],
  locale: keyof typeof DICTIONARIES,
  onRemove = vi.fn<(slug: string) => Promise<void>>(),
) {
  actions.clear();
  return renderToStaticMarkup(
    createElement(FavoritesView, {
      items: items as FavoriteSalon[],
      locale,
      t: DICTIONARIES[locale],
      onOpen: vi.fn(),
      onBook: vi.fn(),
      onRemove,
    }),
  );
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'announces empty favorites and labels each action in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    for (const items of [[], [null, { slug: 'studio' }]]) {
      const html = render(items, locale);
      expect(html).toContain('role="status"');
      expect(html).toContain(t.favorites.empty);
      expect(html).not.toContain('role="article"');
    }
    const html = render([salon, { slug: 'paused', name: 'Spa', bookable: false }], locale);
    for (const label of [t.salon.book, t.favorites.open, t.favorites.remove]) {
      expect(html).toContain(`aria-label="${label}: Studio"`);
    }
    expect(html).toContain(`aria-label="${t.favorites.remove}: Spa"`);
    expect(html).not.toContain(`aria-label="${t.salon.book}: Spa"`);
    expect(html).toContain(t.favorites.notBookable);
    expect(html).not.toMatch(/undefined|\[object Object\]/);
  },
);

it('keeps the city and removal action when address fields have unexpected types', () => {
  const html = render([{ ...salon, postalCode: 12345, addressLine: {} }], 'en');
  expect(html).toContain('Warszawa');
  expect(html).toContain(DICTIONARIES.en.favorites.remove);
});

it('blocks double taps during removal and unlocks after a handled network failure', async () => {
  const request = vi
    .fn<(slug: string) => Promise<void>>()
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce(undefined);
  const report = vi.fn();
  // VisitsScreen reports the failure and resolves onRemove.
  const remove = vi.fn(async (slug: string) => {
    await request(slug).catch(report);
  });
  render([salon], 'en', remove);
  const press = actions.get(`${DICTIONARIES.en.favorites.remove}: Studio`)!;
  press();
  press();
  expect(request).toHaveBeenCalledTimes(1);
  await remove.mock.results[0]!.value;
  expect(report).toHaveBeenCalledOnce();
  press();
  await remove.mock.results[1]!.value;
  expect(request.mock.calls).toEqual([['studio'], ['studio']]);
  expect(report).toHaveBeenCalledOnce();
});
