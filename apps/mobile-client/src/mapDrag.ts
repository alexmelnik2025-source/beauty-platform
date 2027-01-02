import { useRef, useState, type ComponentRef } from 'react';
import { Keyboard, type GestureResponderEvent, type View, type ViewStyle } from 'react-native';
import { MAP_PAD, moveCamera, type MapCamera, type MapShift } from './map';

// A finger on the web map moves the map, not the page.
export const webDrag = {
  touchAction: 'none',
  userSelect: 'none',
  cursor: 'grab',
} as unknown as ViewStyle;

/** Finger movement in pixels that turns a tap into a map drag. */
const DRAG_START = 6;
/** A finger rolls a little while it taps: a touch this short and this still is a tap, not a drag. */
const TAP_MOVE = 14;
const TAP_MS = 350;

/** The middle of the fingers on the map and how far apart they are (0 for one finger). */
function fingers(event: GestureResponderEvent) {
  const touches = event.nativeEvent.touches;
  const [a, b] = touches;
  if (!a) return null;
  if (!b) return { count: 1, x: a.pageX, y: a.pageY, gap: 0 };
  return {
    count: 2,
    x: (a.pageX + b.pageX) / 2,
    y: (a.pageY + b.pageY) / 2,
    gap: Math.max(1, Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY)),
  };
}

/**
 * Fingers on a map of ours: one moves it, two zoom it, and a short still touch is a tap at a
 * place of the map. Without a camera the map stays still and the page scrolls under a finger.
 */
export function useMapDrag(props: {
  camera: MapCamera | undefined;
  width: number;
  height: number;
  onCamera: (camera: MapCamera) => void;
  onTap: (x: number, y: number) => void;
  /** A finger is on the map: the page around it must not scroll. */
  onHold?: (held: boolean) => void;
}) {
  const { width, height, onHold } = props;
  const [shift, setShift] = useState<MapShift | null>(null);
  const area = useRef<ComponentRef<typeof View>>(null);
  const middle = useRef({ x: 0, y: 0 });
  const gesture = useRef<{
    camera: MapCamera;
    from: NonNullable<ReturnType<typeof fingers>>;
    shift: MapShift | null;
  } | null>(null);
  const touchedAt = useRef<(NonNullable<ReturnType<typeof fingers>> & { time: number }) | null>(
    null,
  );
  const begin = (event: GestureResponderEvent, from: MapCamera) => {
    const now = fingers(event);
    gesture.current = now && { camera: from, from: now, shift: null };
  };
  const settle = () => {
    const current = gesture.current;
    gesture.current = null;
    setShift(null);
    if (!current?.shift) return current?.camera;
    const next = moveCamera(current.camera, current.shift);
    props.onCamera(next);
    return next;
  };
  const move = (event: GestureResponderEvent) => {
    const current = gesture.current;
    const now = fingers(event);
    if (!current || !now) return;
    if (now.count !== current.from.count) {
      const next = settle();
      if (next) begin(event, next);
      return;
    }
    const { from } = current;
    const scale = now.count === 2 ? now.gap / from.gap : 1;
    const { x, y } = middle.current;
    // The ground under the fingers stays under them.
    current.shift = {
      x: now.x - x - scale * (from.x - x),
      y: now.y - y - scale * (from.y - y),
      scale,
    };
    // Draw the next part of the map before its empty edge comes into view.
    if (
      scale === 1 &&
      Math.max(Math.abs(current.shift.x), Math.abs(current.shift.y)) > MAP_PAD / 2
    ) {
      const next = settle();
      if (next) begin(event, next);
      return;
    }
    setShift(current.shift);
  };
  const release = (event: GestureResponderEvent) => {
    const start = touchedAt.current;
    const { pageX, pageY } = event.nativeEvent;
    const tapped =
      start?.count === 1 &&
      gesture.current?.from.count === 1 &&
      Date.now() - start.time <= TAP_MS &&
      Math.hypot(pageX - start.x, pageY - start.y) <= TAP_MOVE;
    if (!tapped) {
      settle();
      return;
    }
    gesture.current = null;
    setShift(null);
    const x = start.x - middle.current.x + width / 2;
    const y = start.y - middle.current.y + height / 2;
    props.onTap(x, y);
  };
  const { camera } = props;
  const handlers = camera && {
    onTouchStart: () => {
      // The chosen salon's card opens under the map, where the keyboard would cover it.
      Keyboard.dismiss();
      onHold?.(true);
    },
    onTouchEnd: (event: GestureResponderEvent) => {
      if (!event.nativeEvent.touches.length) onHold?.(false);
    },
    onTouchCancel: () => onHold?.(false),
    onStartShouldSetResponderCapture: (event: GestureResponderEvent) => {
      const now = fingers(event);
      touchedAt.current = now && { ...now, time: Date.now() };
      area.current?.measureInWindow?.((x, y) => {
        middle.current = { x: x + width / 2, y: y + height / 2 };
      });
      return now?.count === 2;
    },
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponderCapture: (event: GestureResponderEvent) => {
      const now = fingers(event);
      const start = touchedAt.current;
      if (!now || !start) return false;
      return now.count === 2 || Math.hypot(now.x - start.x, now.y - start.y) > DRAG_START;
    },
    onResponderGrant: (event: GestureResponderEvent) => {
      begin(event, camera);
      // A drag that began on a pin counts from where the finger first touched the map.
      const start = touchedAt.current;
      if (gesture.current && start?.count === gesture.current.from.count)
        gesture.current.from = start;
    },
    onResponderMove: move,
    onResponderRelease: release,
    onResponderTerminate: settle,
    onResponderTerminationRequest: () => false,
  };
  return { area, shift, handlers };
}
