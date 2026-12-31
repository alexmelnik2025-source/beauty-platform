import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

// React Native Web keys listeners by their string representation, so identical
// callbacks from separate hook instances can unsubscribe each other.
let listeners = new Set<(value: boolean) => void>();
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
      // Queued events must only reach the group that subscribed.
      const group = listeners;
      subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
        if (typeof value !== 'boolean') return;
        for (const listener of group) listener(value);
      });
    }
    void AccessibilityInfo.isReduceMotionEnabled().then(
      (value) => {
        if (pending && typeof value === 'boolean') setReduce(value);
      },
      () => {
        // Keep the motion-safe default if the device setting is unavailable.
      },
    );
    return () => {
      pending = false;
      listeners.delete(onChange);
      if (!listeners.size) {
        listeners = new Set();
        subscription?.remove();
        subscription = undefined;
      }
    };
  }, []);
  return reduce;
}
