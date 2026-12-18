import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { LocationPill } from '../src/screens/home/LocationPill';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View: 'div',
  Text: 'span',
  PanResponder: { create: () => ({}) },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ height: 740 }),
}));
jest.mock('../src/screens/home/icons/location-arrow.png', () => 1);
jest.mock('../src/screens/home/homePosition', () => ({}));
jest.mock('../src/ui', () => ({
  colors: { ink: '#111111' },
  Pressable: ({ children }: { children: ReactNode }) => children,
}));

it('shows a decorative ink navigation arrow beside the full place name', () => {
  const html = renderToStaticMarkup(
    createElement(LocationPill, {
      api: {} as Parameters<typeof LocationPill>[0]['api'],
      locale: 'pl',
      t: DICTIONARIES.pl,
      name: 'Warszawa, Raków',
      gps: null,
      manual: true,
      onSelect: jest.fn(),
      onRefresh: jest.fn(),
      onOpenChange: jest.fn(),
    }),
  );
  expect(html).toContain('Warszawa, Raków');
  expect(html).not.toContain('📍');
  expect(html).toMatch(/<svg aria-hidden="true"[^>]*fill="#111111"><path/);
});
