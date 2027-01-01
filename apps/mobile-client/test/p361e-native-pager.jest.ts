import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PagerSurface } from '../src/PagerSurface.native';

jest.mock('react-native', () => ({ View: 'div', Platform: { OS: 'android' } }));
jest.mock('react-native-pager-view', () => 'PagerView');

it('accepts each rapid swipe once before the parent updates the controlled index', () => {
  const onSelect = jest.fn();
  let surface!: ReturnType<typeof PagerSurface>;
  renderToStaticMarkup(
    createElement(function Probe() {
      surface = PagerSurface({
        index: 0,
        enabled: true,
        reduced: false,
        onSelect,
        children: [0, 1, 2].map((key) => createElement('div', { key })),
      });
      return null;
    }),
  );

  const pager = surface.props.children.props;
  const state = (pageScrollState: string) =>
    pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState } });
  const select = (position: number) => pager.onPageSelected({ nativeEvent: { position } });

  state('dragging');
  state('settling');
  select(1);
  // Start the next swipe before the pager goes idle.
  state('dragging');
  select(2);
  state('settling');
  select(1);
  state('idle');
  select(2);
  expect(onSelect.mock.calls).toEqual([[1], [2]]);

  state('dragging');
  select(1);
  expect(onSelect.mock.calls).toEqual([[1], [2], [1]]);
});
