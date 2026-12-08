import { dragSlot, settle } from './tabBarMotion';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  PanResponder,
  Platform,
  type PointerEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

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
function Icon({ id, color }: { id: string; color: string }) {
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
}: {
  tabs: readonly { id: T; label: string }[];
  selected: T;
  onSelect: (id: T) => void;
}) {
  const track = useRef<ComponentRef<typeof View>>(null);
  const left = useRef(0);
  const [width, setWidth] = useState(0);
  const [reduce, setReduce] = useState(true);
  const [position] = useState(() => new Animated.Value(0));
  const [shape] = useState(() => new Animated.Value(0));
  const index = tabs.findIndex((tab) => tab.id === selected);
  const step = width / tabs.length;
  const previous = useRef({ index, step });
  useEffect(() => {
    let pending = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      pending = false;
      setReduce(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (pending) setReduce(value);
    });
    return () => {
      pending = false;
      sub?.remove();
    };
  }, []);
  useEffect(() => {
    settle(
      position,
      shape,
      index * step,
      !reduce && previous.current.step === step && previous.current.index !== index,
    );
    previous.current = { index, step };
  }, [index, step, reduce]);
  const slot = (x: number) => dragSlot(x, left.current, step, tabs.length);
  const pointerStart = useRef<number | null>(null);
  const dragged = useRef(false);
  function finishDrag(pageX: number) {
    const target = Math.round(slot(pageX));
    if (target === index) settle(position, shape, index * step, !reduce);
    onSelect(tabs[target]!.id);
  }
  // Pointer capture keeps a web drag attached when the finger leaves the capsule.
  const webDrag = {
    onPointerDown: (event: PointerEvent) => {
      pointerStart.current = event.nativeEvent.clientX;
      dragged.current = false;
    },
    onPointerMove: (event: PointerEvent) => {
      const x = event.nativeEvent.clientX;
      if (!step || pointerStart.current === null) return;
      if (!dragged.current) {
        if (Math.abs(x - pointerStart.current) <= 6) return;
        track.current?.setPointerCapture(event.nativeEvent.pointerId);
        dragged.current = true;
        shape.setValue(reduce ? 0 : -1);
      }
      position.setValue(slot(x) * step);
    },
    onPointerUp: (event: PointerEvent) => {
      pointerStart.current = null;
      if (dragged.current) finishDrag(event.nativeEvent.clientX);
    },
    onPointerCancel: () => {
      pointerStart.current = null;
      if (dragged.current) settle(position, shape, index * step, !reduce);
      dragged.current = false;
    },
  };
  const pan = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) =>
      step > 0 && Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: () => {
      position.stopAnimation();
      shape.setValue(reduce ? 0 : -1);
    },
    onPanResponderMove: (_, g) => position.setValue(slot(g.moveX) * step),
    onPanResponderRelease: (event) => finishDrag(event.nativeEvent.pageX),
    onPanResponderTerminate: () => settle(position, shape, index * step, !reduce),
  });
  const scale = (outputRange: number[]) =>
    shape.interpolate({ inputRange: [-1, 0, 1], outputRange, extrapolate: 'clamp' });
  return (
    <Animated.View style={[styles.bar, { transform: [{ scaleY: scale([0.97, 1, 1.02]) }] }]}>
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
        {step > 0 && index >= 0 && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.lens,
              {
                width: step,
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
          const color = active ? '#2F55D4' : '#777';
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
              aria-selected={active}
              onPress={() => onSelect(id)}
              style={styles.tab}
            >
              <Icon id={id} color={color} />
              <Text style={[styles.label, { color, fontWeight: active ? '600' : '400' }]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Animated.View>
  );
}
const styles = StyleSheet.create({
  bar: {
    marginHorizontal: 8,
    marginTop: 4,
    marginBottom: 6,
    padding: 4,
    borderRadius: 32,
    borderWidth: 1,
    borderColor: '#e2e2e2',
    backgroundColor: 'rgba(255,255,255,0.92)',
    boxShadow: '0px 3px 12px rgba(0,0,0,0.13)',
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
    backgroundColor: 'rgba(120,120,120,0.14)',
  },
  highlight: {
    position: 'absolute',
    top: 1,
    left: '19%',
    right: '19%',
    height: 1,
    borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.85)',
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  label: { fontSize: 11, textAlign: 'center' },
  icon: { width: 22, height: 22 },
  circle: { position: 'absolute', borderRadius: 10, borderWidth: 1.75 },
});
