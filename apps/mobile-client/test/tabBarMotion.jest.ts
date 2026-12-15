import { expect, it, jest } from '@jest/globals';
import { Animated } from 'react-native';
import { nearestTab, settle } from '../src/tabBarMotion';

jest.mock('react-native', () => ({
  Animated: { Value: jest.fn(() => ({ setValue: jest.fn() })) },
}));

it('defaults to index zero without tabs', () => {
  expect(nearestTab(50, [])).toBe(0);
});

it.each([
  [-10, 0],
  [20, 0],
  [30, 0],
  [31, 1],
  [90, 2],
  [150, 2],
])('selects the nearest center at x=%i', (x, expected) => {
  // Centers are 10, 50 and 90. At 30 the first two are equally close.
  expect(nearestTab(x, [20, 60, 20])).toBe(expected);
});

it('immediately sets the offset and resets the shape when motion is disabled', () => {
  const position = new Animated.Value(0);
  const shape = new Animated.Value(-1);
  settle(position, shape, 73, false);
  expect(position.setValue).toHaveBeenCalledWith(73);
  expect(shape.setValue).toHaveBeenCalledWith(0);
});
