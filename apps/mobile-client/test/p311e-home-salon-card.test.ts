import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { DirectorySalon } from '../src/api';
import { pl } from '../src/locales/pl';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320 }),
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: ({
    children,
    accessibilityHint,
  }: {
    children: ReactNode;
    accessibilityHint: string;
  }) => createElement('button', { title: accessibilityHint }, children),
}));

function render(
  details: Record<string, unknown>,
  variant: 'recommended' | 'ranked' = 'recommended',
) {
  return renderToStaticMarkup(
    createElement(HomeSalonCard, {
      salon: { name: 'Studio', slug: 'studio' },
      details: details as DirectorySalon,
      variant,
      locale: 'pl',
      t: pl,
      onOpen: vi.fn(),
    }),
  );
}

it('keeps the card usable when specialties is not a list', () => {
  expect(render({ specialties: 'barber', city: 'Warszawa' })).toContain('title="Warszawa"');
});

it('skips missing or unknown specialties and blank address parts in the hint and card', () => {
  const html = render({
    specialties: [null, 'barber', 'unknown', 'nails'],
    addressLine: '  ',
    city: 'Warszawa',
    distanceKm: 0,
    reviewCount: 22,
  });
  expect(html).toContain('title="0,0 km · Warszawa, Barber, Manicure i pedicure · 22 opinie"');
  expect(html).toContain('Barber, Manicure i pedicure · 22 opinie</button>');
});

it('omits invalid distance and rating without losing valid reviews', () => {
  const html = render({ distanceKm: -1, rating: 7, reviewCount: 2 });
  expect(html).toContain('title="2 opinie"');
  expect(html).not.toContain('★');
  expect(html).not.toContain('km');
});

it('does not show a ranked badge with an invalid review count', () => {
  expect(render({ rating: 4.5, reviewCount: 1.5 }, 'ranked')).not.toContain('★');
});
