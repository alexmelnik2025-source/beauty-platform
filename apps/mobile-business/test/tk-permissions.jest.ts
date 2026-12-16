import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { DICTIONARIES, fill } from '../src/i18n';
import { CategorySummary } from '../src/screens/PermissionsScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/BookingLinkScreen', () => ({}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(['pl', 'ru', 'uk', 'en'] as const)(
  'shows only positive category counts in %s',
  (locale) => {
    const r = DICTIONARIES[locale].rights;
    const render = (memberCount: number) =>
      renderToStaticMarkup(
        createElement(CategorySummary, {
          category: { id: 'junior', name: 'Junior', version: 1, permissions: {}, memberCount },
          r,
          busy: false,
          onRemove: jest.fn(),
        }),
      );
    expect(render(0)).toContain('Junior');
    expect(render(0)).not.toContain(fill(r.members, { count: '0' }));
    expect(render(2)).toContain(fill(r.members, { count: '2' }));
  },
);
