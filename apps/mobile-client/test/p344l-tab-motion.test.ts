import { Animated } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { settle } from '../src/tabBarMotion';

vi.mock('react-native', () => vi.importActual('react-native-web'));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('stops an active tab transition when reduced motion takes over', () => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(Date.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  const position = new Animated.Value(0);
  const shape = new Animated.Value(0);
  const positions: number[] = [];
  const shapes: number[] = [];
  position.addListener(({ value }) => positions.push(value));
  shape.addListener(({ value }) => shapes.push(value));

  settle(position, shape, 120, true);
  vi.advanceTimersByTime(32);
  expect(positions.at(-1)).toBeGreaterThan(0);
  expect(shapes.at(-1)).toBeGreaterThan(-1);

  positions.length = shapes.length = 0;
  settle(position, shape, 62.5, false);
  expect(positions).toEqual([62.5]);
  expect(shapes).toEqual([0]);
  vi.advanceTimersByTime(1000);
  expect(positions).toEqual([62.5]);
  expect(shapes).toEqual([0]);
});
