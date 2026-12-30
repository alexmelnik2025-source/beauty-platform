import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { DirectorySalon } from '../src/api';
import { pl } from '../src/locales/pl';
import { en } from '../src/locales/en';
import { uk } from '../src/locales/uk';
import { ru } from '../src/locales/ru';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';

vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Image: 'img',
  View: ({ children, style }: ElementProps) =>
    createElement('div', { style: [style].flat().find((s) => s?.width === 280) }, children),
  Text: ({ children, style, nativeID, numberOfLines }: ElementProps) =>
    createElement(
      'span',
      {
        id: nativeID,
        'data-lines': numberOfLines,
        'data-top': [style].flat().find((s) => s?.marginTop)?.marginTop,
      },
      children,
    ),
}));
type ElementProps = {
  children: ReactNode;
  style: { width?: number; marginTop?: number } | { width?: number; marginTop?: number }[];
  nativeID?: string;
  numberOfLines?: number;
};
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: (p: Record<string, unknown> & { children: ReactNode }) =>
    createElement(
      'button',
      {
        'aria-label': p.accessibilityLabel,
        'aria-describedby': p['aria-describedby'],
        title: p.accessibilityHint,
        disabled: p.disabled,
      },
      p.children,
    ),
}));

const name = 'Studio Warszawa '.repeat(8).trim();
const dictionaries = { pl, en, uk, ru };
for (const [locale, forms] of [
  ['pl', ['opinia', 'opinie', 'opinii']],
  ['en', ['review', 'reviews', 'reviews']],
  ['uk', ['відгук', 'відгуки', 'відгуків']],
  ['ru', ['отзыв', 'отзыва', 'отзывов']],
] as const) {
  const t = dictionaries[locale];
  function render(details?: Partial<DirectorySalon>) {
    return renderToStaticMarkup(
      createElement(HomeSalonCard, {
        salon: { name, slug: 'studio' },
        details: details as DirectorySalon,
        variant: 'ranked',
        locale,
        t,
        saved: false,
        saving: true,
        onOpen: vi.fn(),
        onFavorite: vi.fn(),
      }),
    );
  }
  it(locale + ' keeps the full name clear of the pending favorite at 320px and 200%', () => {
    const html = render();
    expect(html).toContain('width:280px');
    expect(html).toContain('aria-label="' + name + '" title=""');
    expect(html).toContain('aria-label="' + t.favorites.add + ': ' + name + '"');
    expect(html).toContain('disabled=""');
    expect(html).not.toMatch(/<img|★|data-lines|undefined|null/);
    expect(html).toContain('data-top="56">' + name + '</span>');
  });
  it(locale + ' shows and describes reviews once without a rating or address', () => {
    for (const [index, count] of [1, 22, 12].entries()) {
      const html = render({ reviewCount: count, addressLine: ' ', city: '  ' });
      const label = count + ' ' + forms[index];
      expect(html).toContain('title="' + label + '"');
      expect(html).toContain('>' + label + '</span>');
      expect(html).not.toContain('★');
      const id = html.match(/aria-describedby="([^"]+)"/)?.[1];
      expect(html).toContain('id="' + id + '">' + label);
    }
  });
  it(locale + ' keeps reviews in the badge when rated', () => {
    const html = render({ reviewCount: 1, rating: 5 });
    expect(html).toContain('★ ');
    expect(html.split('1 ' + forms[0])).toHaveLength(3);
  });
}
