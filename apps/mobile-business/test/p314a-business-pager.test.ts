import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessTabPager } from '../src/BusinessTabPager';
import { PagerSurface } from '../src/PagerSurface.native';

vi.mock('react-native', () => ({ View: 'View', Platform: { OS: 'ios' } }));
vi.mock('react-native-pager-view', () => ({ default: 'PagerView' }));

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function probe<T>(render: () => T) {
  let result!: T;
  renderToStaticMarkup(
    createElement(function Probe() {
      result = render();
      return null;
    }),
  );
  return result;
}

it('keeps one accessible page when the selected tab disappears during a swipe', () => {
  const surface = probe(() =>
    BusinessTabPager({
      tabs: [
        { id: 'calendar', label: 'Calendar' },
        { id: 'more', label: 'More' },
      ],
      selected: 'clients',
      enabled: true,
      onSelect: vi.fn(),
      children: { calendar: null, clients: null, shop: null, more: null },
    }),
  ).props;
  expect(surface.index).toBe(0);
  expect(
    surface.children.map(
      (page: { props: { 'aria-hidden': boolean } }) => page.props['aria-hidden'],
    ),
  ).toEqual([false, true]);
});

it('does not consume a new swipe on a delayed confirmation of the current tab', () => {
  const onSelect = vi.fn();
  const surface = probe(() =>
    PagerSurface({
      index: 1,
      enabled: true,
      reduced: false,
      onSelect,
      children: ['calendar', 'clients', 'shop'].map((key) => createElement('div', { key })),
    }),
  ).props;
  surface.onLayout({ nativeEvent: { layout: { width: 320 } } });
  const pager = surface.children.props;
  pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
  for (const position of [1, 2, 2]) pager.onPageSelected({ nativeEvent: { position } });
  expect(onSelect.mock.calls).toEqual([[2]]);
});
