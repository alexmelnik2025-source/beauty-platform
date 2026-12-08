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

export function dragSlot(pageX: number, left: number, step: number, count: number) {
  return Math.min(count - 1, Math.max(0, (pageX - left) / step - 0.5));
}
