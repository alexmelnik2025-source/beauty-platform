import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

export function useReducedMotion() {
  const [reduce, setReduce] = useState(true);
  useEffect(() => {
    let pending = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      pending = false;
      setReduce(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(
      (value) => {
        if (pending) setReduce(value);
      },
      () => {
        // Keep the motion-safe default if the device setting is unavailable.
      },
    );
    return () => {
      pending = false;
      sub?.remove();
    };
  }, []);
  return reduce;
}
