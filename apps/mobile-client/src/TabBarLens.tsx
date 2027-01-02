import { colors } from './ui';
import { nearestTab, settle } from './tabBarMotion';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  PanResponder,
  Platform,
  type PointerEvent,
  Pressable,
  Text,
  View,
} from 'react-native';
import { themedStyles } from './theme';

// Line segments in a 22-point viewport keep the outlines scalable on all three platforms.
type Point = readonly [number, number];
const paths: Record<string, Point[][]> = {
  home: [
    [
      [2, 10],
      [11, 2],
      [20, 10],
    ],
    [
      [4, 9],
      [4, 20],
      [9, 20],
      [9, 14],
      [13, 14],
      [13, 20],
      [18, 20],
      [18, 9],
    ],
  ],
  search: [
    [
      [14, 14],
      [20, 20],
    ],
  ],
  visits: [
    [
      [3, 5],
      [19, 5],
      [19, 19],
      [3, 19],
      [3, 5],
    ],
    [
      [3, 9],
      [19, 9],
    ],
    [
      [7, 3],
      [7, 7],
    ],
    [
      [15, 3],
      [15, 7],
    ],
  ],
  market: [
    [
      [4, 8],
      [18, 8],
      [19, 20],
      [3, 20],
      [4, 8],
    ],
    [
      [7, 8],
      [7, 6],
      [8, 3],
      [14, 3],
      [15, 6],
      [15, 8],
    ],
  ],
  profile: [
    [
      [3, 20],
      [4, 16],
      [7, 14],
      [15, 14],
      [18, 16],
      [19, 20],
    ],
  ],
};
export function TabIcon({ id, color }: { id: string; color: string }) {
  return (
    <View style={styles.icon} accessible={false} aria-hidden>
      {(paths[id] ?? []).flatMap((points, path) =>
        points.slice(1).map(([x, y], i) => {
          const [a, b] = points[i]!;
          const length = Math.hypot(x - a, y - b);
          return (
            <View
              key={path + '-' + i}
              style={{
                position: 'absolute',
                height: 1.75,
                borderRadius: 1,
                backgroundColor: color,
                width: length + 1,
                left: (a + x - length - 1) / 2,
                top: (b + y - 1.75) / 2,
                transform: [{ rotate: Math.atan2(y - b, x - a) + 'rad' }],
              }}
            />
          );
        }),
      )}
      {id === 'search' && (
        <View
          style={[styles.circle, { width: 14, height: 14, left: 2, top: 2, borderColor: color }]}
        />
      )}
      {id === 'profile' && (
        <View
          style={[styles.circle, { width: 9, height: 9, left: 6.5, top: 2, borderColor: color }]}
        />
      )}
    </View>
  );
}

export function TabBarLens<T extends string>({
  tabs,
  selected,
  onSelect,
  bottomInset = 0,
}: {
  tabs: readonly { id: T; label: string }[];
  selected: T;
  onSelect: (id: T) => void;
  /** Home-indicator inset: the docked bar's background runs under it. */
  bottomInset?: number;
}) {
  const track = useRef<ComponentRef<typeof View>>(null);
  const left = useRef(0);
  const [width, setWidth] = useState(0);
  const [reduce, setReduce] = useState(true);
  const [position] = useState(() => new Animated.Value(0));
  const [shape] = useState(() => new Animated.Value(0));
  const index = tabs.findIndex((tab) => tab.id === selected);
  const [measured, setMeasured] = useState<Partial<Record<T, number>>>({});
  const widths = tabs.map(({ id }) => measured[id] ?? width / tabs.length);
  const lensWidth = widths[index] ?? 0;
  const offset = widths.slice(0, index).reduce((sum, value) => sum + value, 0);
  const previous = useRef(index);
  useEffect(() => {
    let pending = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      pending = false;
      setReduce(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => true)
      .then((value) => {
        if (pending) setReduce(value);
      });
    return () => {
      pending = false;
      sub?.remove();
    };
  }, []);
  useEffect(() => {
    settle(position, shape, offset, !reduce && previous.current !== index);
    previous.current = index;
  }, [index, offset, reduce, position, shape]);
  const dragOffset = (x: number) =>
    Math.max(0, Math.min(width - lensWidth, x - left.current - lensWidth / 2));
  const pointer = useRef<{ id: number; x: number; y: number; dragged: boolean } | null>(null);
  function finishDrag(pageX: number) {
    const target = nearestTab(pageX - left.current, widths);
    if (target === index) settle(position, shape, offset, !reduce);
    onSelect(tabs[target]!.id);
  }
  // Pointer capture keeps a web drag attached when the finger leaves the capsule.
  const webDrag = {
    onPointerDown: (event: PointerEvent) => {
      if (!event.nativeEvent.isPrimary || event.nativeEvent.button !== 0) return;
      const { pointerId, clientX, clientY } = event.nativeEvent;
      pointer.current = { id: pointerId, x: clientX, y: clientY, dragged: false };
    },
    onPointerMove: (event: PointerEvent) => {
      const start = pointer.current;
      const { pointerId, clientX, clientY } = event.nativeEvent;
      if (!width || !start || start.id !== pointerId) return;
      if (!start.dragged) {
        const dx = Math.abs(clientX - start.x);
        const dy = Math.abs(clientY - start.y);
        if (Math.max(dx, dy) <= 6) return;
        if (dy >= dx) {
          pointer.current = null;
          return;
        }
        track.current?.setPointerCapture(pointerId);
        start.dragged = true;
        shape.setValue(reduce ? 0 : -1);
      }
      position.setValue(dragOffset(clientX));
    },
    onPointerUp: (event: PointerEvent) => {
      const start = pointer.current;
      if (!start || start.id !== event.nativeEvent.pointerId) return;
      pointer.current = null;
      if (start.dragged) finishDrag(event.nativeEvent.clientX);
    },
    onPointerCancel: (event: PointerEvent) => {
      const start = pointer.current;
      if (!start || start.id !== event.nativeEvent.pointerId) return;
      pointer.current = null;
      if (start.dragged) settle(position, shape, offset, !reduce);
    },
  };
  const pan = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) =>
      width > 0 && Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: () => {
      position.stopAnimation();
      shape.setValue(reduce ? 0 : -1);
    },
    onPanResponderMove: (_, g) => position.setValue(dragOffset(g.moveX)),
    onPanResponderRelease: (event) => finishDrag(event.nativeEvent.pageX),
    onPanResponderTerminate: () => settle(position, shape, offset, !reduce),
  });
  const scale = (outputRange: number[]) =>
    shape.interpolate({ inputRange: [-1, 0, 1], outputRange, extrapolate: 'clamp' });
  return (
    <View style={{ marginBottom: -bottomInset }}>
      <Animated.View style={[styles.bar, { marginBottom: Math.max(bottomInset - 22, 8) }]}>
        <View
          ref={track}
          accessibilityRole="tablist"
          style={styles.track}
          onLayout={(e) => {
            setWidth(e.nativeEvent.layout.width);
            track.current?.measureInWindow((x) => {
              left.current = x;
            });
          }}
          {...(Platform.OS === 'web' ? webDrag : pan.panHandlers)}
        >
          {width > 0 && index >= 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.lens,
                {
                  width: lensWidth,
                  transform: [
                    { translateX: position },
                    { scaleX: scale([0.85, 1, 1.25]) },
                    { scaleY: scale([0.85, 1, 0.9]) },
                  ],
                },
              ]}
            >
              <View style={styles.highlight} />
            </Animated.View>
          )}
          {tabs.map(({ id, label }) => {
            const active = selected === id;
            const color = active ? colors.tabActive : colors.tabInactive;
            return (
              <Pressable
                key={id}
                onLayout={(event) => {
                  const tabWidth = event.nativeEvent.layout.width;
                  setMeasured((current) =>
                    current[id] === tabWidth ? current : { ...current, [id]: tabWidth },
                  );
                }}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: active }}
                aria-selected={active}
                onPress={() => onSelect(id)}
                style={styles.tab}
              >
                <TabIcon id={id} color={color} />
                <Text style={[styles.label, { color, fontWeight: '600' }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      </Animated.View>
    </View>
  );
}
const styles = themedStyles(() => ({
  bar: {
    marginHorizontal: 12,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 32,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.tabSurface,
    shadowColor: colors.shadow,
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  track: {
    ...(Platform.OS === 'web' ? { touchAction: 'pan-y' } : {}),
    flexDirection: 'row',
    borderRadius: 26,
    overflow: 'hidden',
  },
  lens: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 26,
    backgroundColor: colors.soft,
  },
  highlight: {
    position: 'absolute',
    top: 1,
    left: '19%',
    right: '19%',
    height: 1,
    borderRadius: 1,
    backgroundColor: colors.tabHighlight,
  },
  tab: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 'auto',
    minWidth: 44,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  label: { maxWidth: '100%', fontSize: 11, textAlign: 'center' },
  icon: { width: 22, height: 22 },
  circle: { position: 'absolute', borderRadius: 10, borderWidth: 1.75 },
}));
