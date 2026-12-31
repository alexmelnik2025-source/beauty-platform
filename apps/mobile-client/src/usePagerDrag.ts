import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { Platform, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';

export type PagerProps = {
  index: number;
  enabled: boolean;
  reduced: boolean;
  onSelect: (index: number) => void;
  children: ReactElement[];
};

function ownsHorizontalTouch(event: GestureResponderEvent) {
  for (let node = event.target; node && typeof node !== 'number' && node !== event.currentTarget;) {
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
  return false;
}

// Browsers use a composited transform. With reduced motion, only the release
// matters on either platform, and the selected page stays still until then.
export function usePagerDrag(
  { index, enabled, children, onSelect, reduced }: PagerProps,
  translate?: (dx: number, animate: boolean) => void,
) {
  const width = useRef(0);
  const drag = useRef<{ x: number; y: number; step: number } | null>(null);
  useLayoutEffect(() => {
    drag.current = null;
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
      if (nextWidth !== width.current) cancel();
      width.current = nextWidth;
    },
    onStartShouldSetResponderCapture(e: GestureResponderEvent) {
      drag.current =
        enabled &&
        width.current > 0 &&
        e.nativeEvent.touches.length === 1 &&
        !ownsHorizontalTouch(e)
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
    // After capture, additional touches go directly to the responder.
    onResponderStart(e: GestureResponderEvent) {
      if (e.nativeEvent.touches.length !== 1) cancel();
    },
    onResponderMove(e: GestureResponderEvent) {
      if (e.nativeEvent.touches.length !== 1) return cancel();
      if (drag.current && !reduced) translate?.(distance(e), false);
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
