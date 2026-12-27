import { useRef } from 'react';

// Navigation may leave a button mounted. Suppress only the second tap, without
// locking the action until unmount or requiring a network completion signal.
export function useSingleTap(action: () => void) {
  const lastTap = useRef(-Infinity);
  return () => {
    const now = performance.now();
    if (now - lastTap.current < 350) return;
    lastTap.current = now;
    action();
  };
}
