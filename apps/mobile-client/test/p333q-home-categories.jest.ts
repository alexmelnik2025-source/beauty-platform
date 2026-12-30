import { expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { DICTIONARIES, type Dictionary } from '../src/i18n';
import { HomeCategories } from '../src/screens/home/HomeCategories';

jest.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (s: unknown) => s },
  ScrollView: 'section',
  View: 'div',
  Text: ({ children, numberOfLines }: { children: ReactNode; numberOfLines?: number }) =>
    h('span', { 'data-limit': numberOfLines }, children),
}));
jest.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
const mockActions = new Map<string, () => void>();
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: ({
    children,
    accessibilityLabel,
    role,
    onPress,
  }: {
    children: ReactNode;
    accessibilityLabel: string;
    role: string;
    onPress: () => void;
  }) => {
    mockActions.set(accessibilityLabel, onPress);
    return h('div', { role, 'aria-label': accessibilityLabel }, children);
  },
}));

it('uses the vertical layout with full accessible names at 320px and native 200% text', () => {
  const base = DICTIONARIES.ru;
  const label = base.specialty.barber.repeat(40);
  const t = { ...base, specialty: { ...base.specialty, barber: label } };
  const html = render(h(HomeCategories, { t, onSearch: jest.fn() }));
  expect(html).not.toContain('<section');
  expect(html).toContain(`role="button" aria-label="${label}"`);
  expect(html).toContain(`<span>${label}</span>`);
});

it('skips missing groups and non-text labels', () => {
  const t = { specialty: { barber: 42, nails: 'Nails' } } as unknown as Dictionary;
  const html = render(h(HomeCategories, { t, onSearch: jest.fn() }));
  expect(html.match(/role="button"/g)).toHaveLength(1);
  expect(html).toContain('aria-label="Nails"');
  expect(render(h(HomeCategories, { t: {} as Dictionary, onSearch: jest.fn() }))).not.toContain(
    'role="button"',
  );
});

it('opens a category once on double press and allows a different selection', () => {
  const t = DICTIONARIES.pl;
  const onSearch = jest.fn();
  render(h(HomeCategories, { t, onSearch }));
  const press = mockActions.get(t.specialty.barber)!;
  press();
  press();
  mockActions.get(t.catalog.allKinds)!();
  expect(onSearch.mock.calls).toEqual([['barber'], [undefined]]);
});
