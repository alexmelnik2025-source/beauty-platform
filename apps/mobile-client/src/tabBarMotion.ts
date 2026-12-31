import { Animated } from 'react-native';

const spring = { useNativeDriver: true, damping: 16, stiffness: 220, mass: 0.7 };
export function settle(
  position: Animated.Value,
  shape: Animated.Value,
  offset: number,
  animate: boolean,
) {
  if (!animate) {
    position.setValue(offset);
    shape.setValue(0);
    return;
  }
  shape.setValue(-1);
  Animated.parallel([
    Animated.spring(position, { ...spring, toValue: offset }),
    Animated.sequence([
      Animated.timing(shape, { toValue: 1, duration: 95, useNativeDriver: true }),
      Animated.spring(shape, { ...spring, toValue: 0 }),
    ]),
  ]).start();
}

export function nearestTab(x: number, widths: readonly number[]) {
  let nearest = 0;
  let distance = Infinity;
  let left = 0;
  widths.forEach((width, index) => {
    const delta = Math.abs(x - left - width / 2);
    // Ignore rounding noise at the midpoint of fractional tab centers.
    const tolerance = Number.EPSILON * Math.max(Math.abs(x), left + width);
    if (delta + tolerance < distance) {
      nearest = index;
      distance = delta;
    }
    left += width;
  });
  return nearest;
}
