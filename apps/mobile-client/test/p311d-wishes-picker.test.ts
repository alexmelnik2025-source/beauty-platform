import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { WishesPicker } from '../src/WishesPicker';
import { NO_WISHES, type WishQuestions } from '../src/wishes';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function labels(drinks: unknown, drinkMenu?: unknown) {
  const html = renderToStaticMarkup(
    createElement(WishesPicker, {
      t: DICTIONARIES.en,
      booking: true,
      questions: { mood: false, note: false, drinks, drinkMenu } as WishQuestions,
      value: NO_WISHES,
      onChange: vi.fn(),
    }),
  );
  return Array.from(
    html.matchAll(/<[^>]+role="button"[^>]*>/g),
    ([tag]) => tag.match(/aria-label="([^"]*)"/)?.[1],
  );
}

const drink = DICTIONARIES.en.wishStep.drink;
const latte = { id: 'latte', name: 'Latte', photoUrl: null };

it('keeps the usable drink when the menu includes a null entry', () => {
  expect(labels([], [null, latte])).toEqual(['Latte', drink.none]);
});

it('offers only named menu items with a unique, nonempty id', () => {
  expect(labels(['tea'], [{ name: 'Missing id' }, { id: 'a', name: ' ' }, latte, latte])).toEqual([
    'Latte',
    drink.none,
  ]);
});

it('does not render unknown drink codes or repeat the opt-out choice', () => {
  expect(labels(['tea', 'unknown', 'none', null])).toEqual([drink.tea, drink.none]);
});

it('ignores a non-array menu when the standard drinks are available', () => {
  expect(labels(['tea'], {})).toEqual([drink.tea, drink.none]);
});

it('ignores a non-array list of standard drinks', () => {
  expect(labels({ length: 1 })).toEqual([]);
});
