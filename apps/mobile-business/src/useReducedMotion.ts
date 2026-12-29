import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

// React Native Web keys listeners by their string representation, so identical
// callbacks from separate hook instances can unsubscribe each other.
const listeners = new Set<(value: boolean) => void>();
let subscription: ReturnType<typeof AccessibilityInfo.addEventListener> | undefined;

export function useReducedMotion() {
  const [reduce, setReduce] = useState(true);
  useEffect(() => {
    let pending = true;
    const onChange = (value: boolean) => {
      pending = false;
      setReduce(value);
    };
    listeners.add(onChange);
    if (listeners.size === 1) {
      subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
        for (const listener of listeners) listener(value);
      });
    }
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
      listeners.delete(onChange);
      if (!listeners.size) {
        subscription?.remove();
        subscription = undefined;
      }
    };
  }, []);
  return reduce;
}
