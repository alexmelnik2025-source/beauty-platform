import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useWindowDimensions } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { choiceLabel, favoriteLabel, filterLabel } from '../src/screens/clientAccessibility';
import { useSingleTap } from '../src/screens/profile/useSingleTap';
import { visibleTab, type Tab } from '../src/screens/salonSections';
import { useLargeText } from '../src/screens/useLargeText.native';

jest.mock('react-native', () => ({ useWindowDimensions: jest.fn() }));

afterEach(() => {
  jest.restoreAllMocks();
});

it('uses the native font scale independently of pixel density up to 200% and back', () => {
  function Probe() {
    return String(useLargeText());
  }
  for (const fontScale of [1.49, 1.5, 2, 1]) {
    jest
      .mocked(useWindowDimensions)
      .mockReturnValue({ width: 360, height: 800, scale: 3, fontScale });
    expect(renderToStaticMarkup(createElement(Probe))).toBe(fontScale >= 1.5 ? 'true' : 'false');
  }
});

it('keeps double taps local to each profile action even within the same clock tick', () => {
  const open = jest.fn();
  const clear = jest.fn();
  let tapOpen!: () => void;
  let tapClear!: () => void;
  function Profile() {
    tapOpen = useSingleTap(open);
    tapClear = useSingleTap(clear);
    return null;
  }
  renderToStaticMarkup(createElement(Profile));
  const clock = jest.spyOn(performance, 'now').mockReturnValue(10);
  tapOpen();
  tapOpen();
  clock.mockReturnValue(150);
  tapClear();
  tapClear();
  clock.mockReturnValue(360);
  tapOpen();
  tapClear();
  expect(open).toHaveBeenCalledTimes(2);
  expect(clear).toHaveBeenCalledTimes(1);
});

it('tracks instant jumps without intermediate scroll events after text reflows', () => {
  const positions = { services: 100, shop: 220, team: 340, reviews: 590, about: 880 };
  const offset = (tab: Tab) => positions[tab];
  expect(visibleTab(590, false, offset)).toBe('reviews');
  Object.assign(positions, { shop: 330, team: 560, reviews: 1130, about: 1600 });
  expect(visibleTab(590, false, offset)).toBe('team');
  expect(visibleTab(1480, true, offset)).toBe('about');
  expect(visibleTab(1128, false, offset)).toBe('reviews');
  expect(visibleTab(1127.5, false, offset)).toBe('team');
  expect(visibleTab(100, false, offset)).toBe('services');
});

it('preserves meaningful spacing and punctuation in spoken labels', () => {
  const t = DICTIONARIES.pl;
  expect(favoriteLabel(t, false, '  Studio & Spa\n')).toBe(t.favorites.add + ': Studio & Spa');
  expect(choiceLabel(' Ola ', ' 45 min ', '\u00a0', ' 120\u00a0zł ')).toBe(
    'Ola, 45 min, 120\u00a0zł',
  );
  expect(filterLabel(t.book.speaksFilter, -1)).toBe(t.book.speaksFilter);
  expect(filterLabel(t.book.speaksFilter, 1)).toBe(t.book.speaksFilter + ' (1)');
});
