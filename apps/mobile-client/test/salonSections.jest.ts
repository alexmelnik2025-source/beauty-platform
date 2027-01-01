import { expect, test } from '@jest/globals';
import { visibleTab, type Tab } from '../src/screens/salonSections';

const position = (tab: Tab) =>
  ({ services: 120, shop: 300, team: 470, reviews: 680, about: 750 })[tab];
test('sticky tabs track scrolling in both directions, including short final sections', () => {
  expect(visibleTab(0, false, position)).toBe('services');
  expect(visibleTab(300, false, position)).toBe('shop');
  expect(visibleTab(470, false, position)).toBe('team');
  expect(visibleTab(680, false, position)).toBe('reviews');
  expect(visibleTab(720, true, position)).toBe('about');
  expect(visibleTab(500, false, position)).toBe('team');
});
test('unmeasured sections do not steal the selected tab', () => {
  expect(visibleTab(480, false, (tab) => (tab === 'team' ? 470 : undefined))).toBe('team');
});
