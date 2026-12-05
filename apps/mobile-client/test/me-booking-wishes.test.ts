import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { WishesPicker } from '../src/WishesPicker';
import { NO_WISHES } from '../src/wishes';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each([true, false])('reflects pending confirmation (%s) on each wish control', (disabled) => {
  const html = renderToStaticMarkup(
    createElement(WishesPicker, {
      t: DICTIONARIES.pl,
      questions: {
        mood: true,
        drinks: [],
        drinkMenu: [{ id: 'latte', name: 'Latte', photoUrl: null }],
        note: true,
      },
      value: NO_WISHES,
      onChange: vi.fn(),
      disabled,
    }),
  );
  const choices = html.match(/<[^>]+role="button"[^>]*>/g) ?? [];
  expect(choices).toHaveLength(5);
  for (const choice of choices) expect(choice.includes('aria-disabled="true"')).toBe(disabled);
  expect(html.match(/<textarea[^>]*>/)?.[0].includes('readOnly')).toBe(disabled);
});
