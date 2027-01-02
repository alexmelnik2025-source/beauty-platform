import { useEffect, useRef, type RefObject } from 'react';
import type { CalendarGestureProps } from './CalendarGesture';

function suppressClick(event: TouchEvent) {
  if (event.cancelable) event.preventDefault();
}

export function listenToCalendarGesture(
  node: HTMLDivElement,
  handlers: RefObject<CalendarGestureProps>,
) {
  const ownerWindow = node.ownerDocument?.defaultView;
  let gesture: {
    y: number;
    origin: number;
    x: number;
    left: number;
    armed: boolean;
    moved: boolean;
    repeatClick: boolean;
  } | null = null;
  let pointerId: number | undefined;
  let timer: ReturnType<typeof setTimeout>;
  function start({ clientX, clientY }: MouseEvent | Touch, mouse: boolean) {
    // Switching windows can leave the gesture without an up or cancel event.
    ownerWindow?.addEventListener('blur', cancel);
    const bounds = node.getBoundingClientRect();
    gesture = {
      left: bounds.left,
      y: clientY - bounds.top,
      origin: clientY,
      x: clientX,
      armed: mouse,
      moved: false,
      repeatClick: false,
    };
    if (!mouse)
      timer = setTimeout(() => {
        if (gesture) {
          gesture.armed = true;
          handlers.current.onLock(true);
          if (handlers.current.onLift) handlers.current.onLift(gesture.x - gesture.left);
          else handlers.current.onDrag(gesture.y, 0, false, gesture.x - gesture.left);
        }
      }, 500);
  }
  function clear() {
    ownerWindow?.removeEventListener('blur', cancel);
    node.ownerDocument?.removeEventListener('touchstart', checkMultiTouch, true);
    clearTimeout(timer);
    gesture = null;
    pointerId = undefined;
    handlers.current.onLock(false);
  }
  function move({ clientX, clientY }: MouseEvent | Touch, released: boolean) {
    if (!gesture) return;
    const delta = clientY - gesture.origin;
    if (Math.abs(delta) > 4 || Math.abs(clientX - gesture.x) > 4) gesture.moved = true;
    if (!gesture.armed && gesture.moved) {
      clear();
      return;
    }
    const mouse = pointerId !== undefined;
    if (gesture.armed && (gesture.moved || !mouse))
      handlers.current.onDrag(
        gesture.y,
        gesture.moved ? delta : 0,
        released,
        clientX - gesture.left,
      );
    else if (released && (mouse ? !gesture.repeatClick : !handlers.current.holdOnly))
      handlers.current.onTap(gesture.y);
    if (released) clear();
  }
  function cancel() {
    if (gesture) {
      clear();
      handlers.current.onCancel();
    }
  }
  const down = (e: PointerEvent) => {
    if (gesture || e.pointerType === 'touch' || e.button !== 0) return;
    pointerId = e.pointerId;
    node.setPointerCapture(e.pointerId);
    start(e, true);
  };
  // Only mousedown carries the browser click count. Keep a second press draggable.
  function mouseDown(e: MouseEvent) {
    if (gesture && pointerId !== undefined && e.button === 0) gesture.repeatClick = e.detail > 1;
  }
  const drag = (e: PointerEvent) => {
    if (pointerId === e.pointerId) move(e, false);
  };
  const up = (e: PointerEvent) => {
    if (pointerId === e.pointerId) move(e, true);
  };
  function checkMultiTouch(e: TouchEvent) {
    if (e.touches.length > 1) cancel();
  }
  function cancelTouch() {
    if (pointerId === undefined) cancel();
  }
  const touch = (e: TouchEvent) => {
    if (pointerId !== undefined) return;
    if (e.touches.length !== 1) return cancel();
    // A second finger can land outside this slot, even in a different column.
    node.ownerDocument?.addEventListener('touchstart', checkMultiTouch, {
      capture: true,
      passive: true,
    });
    start(e.touches[0]!, false);
  };
  const slide = (e: TouchEvent) => {
    if (pointerId !== undefined) return;
    if (gesture?.armed && e.cancelable) e.preventDefault();
    if (e.touches[0]) move(e.touches[0], false);
  };
  const lift = (e: TouchEvent) => {
    // Suppress the compatibility click when a hold reveals the slot menu under the finger.
    if (pointerId !== undefined) return;
    if (gesture?.armed) suppressClick(e);
    if (e.changedTouches[0]) move(e.changedTouches[0], true);
  };
  node.addEventListener('pointerdown', down);
  node.addEventListener('mousedown', mouseDown);
  // Scrolling can move the grid under a stationary pointer.
  node.addEventListener('wheel', cancel, { passive: true });
  node.addEventListener('pointermove', drag);
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', cancelMouse);
  node.addEventListener('lostpointercapture', cancelMouse);
  function cancelMouse(e: PointerEvent) {
    if (pointerId === e.pointerId) cancel();
  }
  node.addEventListener('touchstart', touch, { passive: true });
  node.addEventListener('touchmove', slide, { passive: false });
  node.addEventListener('touchend', lift, { passive: false });
  node.addEventListener('touchcancel', cancelTouch);
  return () => {
    ownerWindow?.removeEventListener('blur', cancel);
    node.ownerDocument?.removeEventListener('touchstart', checkMultiTouch, true);
    clearTimeout(timer);
    if (gesture?.armed) {
      // Switching staff can unmount the held slot. It still receives touchend,
      // but the browser would send the click to the new control under the finger.
      if (pointerId === undefined)
        node.addEventListener('touchend', suppressClick, { once: true, passive: false });
      handlers.current.onLock(false);
    }
    node.removeEventListener('pointerdown', down);
    node.removeEventListener('mousedown', mouseDown);
    node.removeEventListener('wheel', cancel);
    node.removeEventListener('pointermove', drag);
    node.removeEventListener('pointerup', up);
    node.removeEventListener('pointercancel', cancelMouse);
    node.removeEventListener('lostpointercapture', cancelMouse);
    node.removeEventListener('touchstart', touch);
    node.removeEventListener('touchmove', slide);
    node.removeEventListener('touchend', lift);
    node.removeEventListener('touchcancel', cancelTouch);
  };
}

export function CalendarGesture(props: CalendarGestureProps) {
  const element = useRef<HTMLDivElement>(null);
  const handlers = useRef(props);
  handlers.current = props;
  useEffect(() => listenToCalendarGesture(element.current!, handlers), []);
  return (
    <div
      ref={element}
      role="button"
      tabIndex={0}
      aria-label={props.label}
      data-testid={props.testID}
      onClick={(e) => {
        if (e.detail === 0) props.onTap(0);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!e.repeat) props.onTap(0);
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        height: '100%',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {props.children}
    </div>
  );
}
