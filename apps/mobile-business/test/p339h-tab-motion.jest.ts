import { expect, it, jest } from '@jest/globals';
import { Animated } from 'react-native';
import { nearestTab, settle } from '../src/tabBarMotion';

jest.mock('react-native', () => ({
  Animated: {
    Value: jest.fn(() => ({ setValue: jest.fn() })),
    spring: jest.fn(),
    timing: jest.fn(),
  },
}));

it('keeps the earlier tab at the midpoint between unequal tabs on a 320 px bar', () => {
  // The last two centers are 93.15 and 222.85.
  const widths = [60.6, 65.1, 194.3];
  expect(nearestTab(157.99, widths)).toBe(1);
  expect(nearestTab(158, widths)).toBe(1);
  expect(nearestTab(158.01, widths)).toBe(2);
});

it('applies consecutive offsets immediately and clears the shape without animation', () => {
  const position = new Animated.Value(0);
  const shape = new Animated.Value(-1);
  settle(position, shape, 125.7, false);
  settle(position, shape, 0, false);
  expect(jest.mocked(position.setValue).mock.calls).toEqual([[125.7], [0]]);
  expect(jest.mocked(shape.setValue).mock.calls).toEqual([[0], [0]]);
  expect(Animated.spring).not.toHaveBeenCalled();
  expect(Animated.timing).not.toHaveBeenCalled();
});
