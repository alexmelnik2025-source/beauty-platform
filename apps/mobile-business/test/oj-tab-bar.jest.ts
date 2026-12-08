import { describe, expect, it, jest } from '@jest/globals';
import { Animated } from 'react-native';
import * as business from '../src/tabBarMotion';
import * as client from '../../mobile-client/src/tabBarMotion';

jest.mock('react-native', () => ({
  Animated: {
    spring: jest.fn(),
    timing: jest.fn(),
    sequence: jest.fn(),
    parallel: () => ({ start: jest.fn() }),
  },
}));
for (const [app, motion] of [
  ['business', business],
  ['client', client],
] as const) {
  describe(app + ' tab lens', () => {
    it('selects the nearest available tab and clamps the ends', () => {
      expect([-10, 69, 71, 110, 400].map((x) => Math.round(motion.dragSlot(x, 10, 60, 4)))).toEqual(
        [0, 0, 1, 1, 3],
      );
    });
    it('sets the selected offset and neutral shape immediately with reduced motion', () => {
      const position = { setValue: jest.fn() },
        shape = { setValue: jest.fn() };
      motion.settle(
        position as unknown as Animated.Value,
        shape as unknown as Animated.Value,
        120,
        false,
      );
      expect(position.setValue).toHaveBeenCalledWith(120);
      expect(shape.setValue).toHaveBeenCalledWith(0);
      expect(Animated.spring).not.toHaveBeenCalled();
      expect(Animated.timing).not.toHaveBeenCalled();
    });
  });
}
