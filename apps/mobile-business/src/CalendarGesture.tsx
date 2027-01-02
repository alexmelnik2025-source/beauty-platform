import { useEffect, useRef, type ReactNode } from 'react';
import { View, type GestureResponderEvent } from 'react-native';

export interface CalendarGestureProps {
  children: ReactNode;
  label: string;
  testID?: string;
  holdOnly?: boolean;
  onTap: (y: number) => void;
  /** A stationary long press lifts the card without starting edge scrolling. */
  onLift?: (x: number) => void;
  onDrag: (y: number, delta: number, released: boolean, x: number) => void;
  onCancel: () => void;
  onLock: (locked: boolean) => void;
}
export function CalendarGesture(props: CalendarGestureProps) {
  const gesture = useRef<{
    x: number;
    y: number;
    pageX: number;
    pageY: number;
    armed: boolean;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { onLock } = props;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (gesture.current?.armed) onLock(false);
      gesture.current = null;
    },
    [onLock],
  );
  function clear() {
    clearTimeout(timer.current);
    gesture.current = null;
    props.onLock(false);
  }
  function cancel() {
    if (!gesture.current) return;
    clear();
    props.onCancel();
  }
  function finish(event: GestureResponderEvent, released: boolean) {
    const g = gesture.current;
    if (!g) return;
    if (event.nativeEvent.touches?.length > 1) return cancel();
    const dy = event.nativeEvent.pageY - g.pageY;
    const dx = event.nativeEvent.pageX - g.pageX;
    if (g.armed) props.onDrag(g.y, dy, released, g.x + dx);
    else if (Math.abs(dy) > 7 || Math.abs(dx) > 7) {
      return cancel();
    } else if (released && !props.holdOnly) props.onTap(g.y);
    if (released) clear();
  }
  return (
    <View
      style={{ flex: 1 }}
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.label}
      testID={props.testID}
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'activate') props.onTap(0);
      }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(event) => {
        cancel();
        const g = {
          x: event.nativeEvent.locationX,
          y: event.nativeEvent.locationY,
          pageX: event.nativeEvent.pageX,
          pageY: event.nativeEvent.pageY,
          armed: false,
        };
        gesture.current = g;
        timer.current = setTimeout(() => {
          g.armed = true;
          props.onLock(true);
          if (props.onLift) props.onLift(g.x);
          else props.onDrag(g.y, 0, false, g.x);
        }, 500);
      }}
      onResponderStart={({ nativeEvent }) => {
        // The last finger to lift can supply the release coordinates.
        if (nativeEvent.touches.length > 1) cancel();
      }}
      onResponderMove={(event) => finish(event, false)}
      onResponderRelease={(event) => finish(event, true)}
      onResponderTerminationRequest={() => !gesture.current?.armed}
      onResponderTerminate={cancel}
    >
      <View pointerEvents="none" style={{ flex: 1 }}>
        {props.children}
      </View>
    </View>
  );
}
