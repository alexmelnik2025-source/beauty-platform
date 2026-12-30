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

it('settles both rapid selections immediately with reduced motion', () => {
  const position = new Animated.Value(80);
  const shape = new Animated.Value(-1);
  const widths = [64, 112, 80, 64];
  expect(nearestTab(319, widths)).toBe(3);
  settle(position, shape, 256, false);
  settle(position, shape, 0, false);
  expect(jest.mocked(position.setValue).mock.calls).toEqual([[256], [0]]);
  expect(jest.mocked(shape.setValue).mock.calls).toEqual([[0], [0]]);
  expect(Animated.spring).not.toHaveBeenCalled();
  expect(Animated.timing).not.toHaveBeenCalled();
});
