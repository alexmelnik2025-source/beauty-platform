import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { Platform, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';

export type PagerProps = {
  index: number;
  enabled: boolean;
  reduced: boolean;
  onSelect: (index: number) => void;
  children: ReactElement[];
};

export const weekStripId = 'calendar-week-strip';
export const gridId = 'calendar-staff-grid';

export function ownsHorizontalTouch(event: GestureResponderEvent) {
  // Leave the leading edge to the iOS back gesture in both motion modes.
  if (Platform.OS === 'ios' && event.nativeEvent.pageX <= 20) return true;
  for (let node = event.target; node && typeof node !== 'number' && node !== event.currentTarget;) {
    if (node.id === weekStripId || node.id === gridId) return true;
    if (/TextInput|INPUT|TEXTAREA/i.test(node.tagName)) return true;
    if (Platform.OS === 'web') {
      if (/auto|scroll/.test(getComputedStyle(node as unknown as Element).overflowX)) return true;
    } else if (
      /HorizontalScrollView/.test(node.tagName) ||
      (/ScrollView/.test(node.tagName) && node.scrollWidth > node.clientWidth + 1)
    )
      return true;
    const parent = node.parentElement;
    if (!parent) break;
    node = parent as typeof node;
  }
  // A modal can bubble through the React tree from outside the web page.
  return (
    Platform.OS === 'web' &&
    !(event.currentTarget as unknown as Element).contains(event.target as unknown as Node)
  );
}

// Browsers use a composited transform. With reduced motion, only the release
// matters on either platform, and the selected page stays still until then.
export function usePagerDrag(
  { index, enabled, children, onSelect, reduced }: PagerProps,
  translate?: (dx: number, animate: boolean, fullWidth?: boolean) => void,
) {
  const width = useRef(0);
  const drag = useRef<{ x: number; y: number; step: number } | null>(null);
  useLayoutEffect(() => {
    // A changed tab list remounts the surface before the old gesture releases.
    return () => {
      drag.current = null;
    };
  }, [index, enabled, reduced]);
  function distance(e: GestureResponderEvent) {
    const g = drag.current;
    if (!g) return 0;
    return -g.step * Math.min(width.current, Math.max(0, (g.x - e.nativeEvent.pageX) * g.step));
  }
  function cancel() {
    if (!drag.current) return;
    drag.current = null;
    translate?.(0, !reduced);
  }
  return {
    onLayout: (e: LayoutChangeEvent) => {
      const nextWidth = e.nativeEvent.layout.width;
      if (drag.current && width.current !== nextWidth) {
        drag.current = null;
        translate?.(0, false);
      }
      width.current = nextWidth;
    },
    onStartShouldSetResponderCapture(e: GestureResponderEvent) {
      if (e.nativeEvent.touches.length !== 1) {
        cancel();
        return false;
      }
      drag.current =
        enabled && width.current > 0 && !ownsHorizontalTouch(e)
          ? { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, step: 0 }
          : null;
      return false;
    },
    onMoveShouldSetResponderCapture(e: GestureResponderEvent) {
      const g = drag.current;
      if (!g) return false;
      const dx = e.nativeEvent.pageX - g.x;
      const dy = e.nativeEvent.pageY - g.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return false;
      g.step = dx < 0 ? 1 : -1;
      if (
        e.nativeEvent.touches.length !== 1 ||
        Math.abs(dx) < Math.abs(dy) * 1.4 ||
        !children[index + g.step]
      ) {
        drag.current = null;
        return false;
      }
      return true;
    },
    // Once captured, a second touch can start and end without a move.
    onResponderStart(e: GestureResponderEvent) {
      if (e.nativeEvent.touches.length !== 1) cancel();
    },
    onResponderMove(e: GestureResponderEvent) {
      if (e.nativeEvent.touches.length !== 1) return cancel();
      if (drag.current && !reduced) {
        const dx = distance(e);
        translate?.(dx, false, Math.abs(dx) === width.current);
      }
    },
    onResponderRelease(e: GestureResponderEvent) {
      const g = drag.current;
      if (g && Math.abs(distance(e)) >= Math.min(width.current * 0.22, 72)) {
        drag.current = null;
        onSelect(index + g.step);
      } else cancel();
    },
    onResponderTerminate: cancel,
  };
}
