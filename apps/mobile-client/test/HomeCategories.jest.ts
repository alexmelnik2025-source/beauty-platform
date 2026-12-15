import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { HomeCategories } from '../src/screens/home/HomeCategories';

jest.mock('react-native', () => ({
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: 'div',
  Text: 'span',
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
jest.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
const mockButtons = new Map<string, () => void>();
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: {
    role: string;
    accessibilityLabel: string;
    onPress: () => void;
    children: ReactNode;
  }) => {
    if (props.role === 'button') mockButtons.set(props.accessibilityLabel, props.onPress);
    return props.children;
  },
}));

it('opens each named specialty and opens an unfiltered search for all categories', () => {
  const t = DICTIONARIES.ru;
  const onSearch = jest.fn();
  renderToStaticMarkup(createElement(HomeCategories, { t, onSearch }));
  for (const [kind, label] of Object.entries(t.specialty)) {
    mockButtons.get(label)!();
    expect(onSearch).toHaveBeenLastCalledWith(kind);
  }
  mockButtons.get(t.catalog.allKinds)!();
  expect(onSearch).toHaveBeenLastCalledWith(undefined);
  expect(onSearch).toHaveBeenCalledTimes(Object.keys(t.specialty).length + 1);
});
