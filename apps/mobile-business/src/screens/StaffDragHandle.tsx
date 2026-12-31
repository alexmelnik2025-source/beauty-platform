import { useEffect, useRef } from 'react';
import { Text, View, Vibration, Platform, type GestureResponderEvent } from 'react-native';
import { colors } from '../ui';

export function StaffDragHandle({
  onDrag,
  onEnd,
  onTap,
  active,
}: {
  onDrag: (dy: number) => void;
  onEnd: (cancelled: boolean) => void;
  onTap: () => void;
  active: boolean;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = useRef({ x: 0, y: 0, lastDy: 0 });
  const dragging = useRef(false);
  // A list refresh can remove the handle while the parent still has scrolling disabled.
  useEffect(() => () => finish(true), []);
  function movedBeyondTap({ nativeEvent }: GestureResponderEvent) {
    return (
      Math.abs(nativeEvent.pageY - start.current.y) > 8 ||
      Math.abs(nativeEvent.pageX - start.current.x) > 8
    );
  }
  function finish(cancelled: boolean) {
    clearTimeout(timer.current);
    if (dragging.current) onEnd(cancelled);
    else if (timer.current !== undefined && !cancelled) onTap();
    timer.current = undefined;
    dragging.current = false;
  }
  return (
    <View
      style={{
        width: 48,
        flexShrink: 0,
        minHeight: 44,
        alignSelf: 'stretch',
        alignItems: 'center',
        justifyContent: 'center',
        ...(Platform.OS === 'web' ? { touchAction: 'none' } : {}),
      }}
      // The named staff row exposes the localized move actions to screen readers.
      accessible={false}
      aria-hidden
      importantForAccessibility="no-hide-descendants"
      onStartShouldSetResponder={(event) => event.nativeEvent.touches.length === 1}
      onResponderStart={(event) => {
        if (event.nativeEvent.touches?.length > 1) finish(true);
      }}
      onResponderGrant={(event) => {
        finish(true);
        start.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, lastDy: 0 };
        timer.current = setTimeout(() => {
          dragging.current = true;
          Vibration.vibrate(12);
          onDrag(0);
        }, 450);
      }}
      onResponderMove={(event) => {
        if (event.nativeEvent.touches?.length > 1) return finish(true);
        const dy = event.nativeEvent.pageY - start.current.y;
        if (dragging.current) {
          start.current.lastDy = dy;
          onDrag(dy);
        } else if (movedBeyondTap(event)) finish(true);
      }}
      onResponderTerminationRequest={() => !dragging.current}
      onResponderTerminate={() => finish(true)}
      onResponderRelease={(event) => {
        // The finger can cross a row boundary after the last move event.
        if (dragging.current && event) {
          const dy = event.nativeEvent.pageY - start.current.y;
          if (Number.isFinite(dy) && dy !== start.current.lastDy) onDrag(dy);
        }
        finish(!dragging.current && !!event && movedBeyondTap(event));
      }}
    >
      <Text selectable={false} style={{ fontSize: 22, color: active ? colors.ink : colors.muted }}>
        ≡
      </Text>
    </View>
  );
}
