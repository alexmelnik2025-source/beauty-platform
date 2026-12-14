import {
  createContext,
  useCallback,
  type ComponentRef,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from 'react-native';
import type { ClientTab } from './TabBar';

const tabs = ['home', 'market', 'visits', 'profile'] as const;
export type Direction = -1 | 1;
export type SectionSwipe = {
  blocked: boolean;
  canStep: (direction: Direction) => boolean;
  preview: (progress: number) => void;
  select: (direction: Direction) => void;
};

// The Market list exposes its route's back action through a Button. Its product,
// basket and checkout replace that action with their own local back buttons.
export const MarketRootContext = createContext<{
  back: () => void;
  mounted: RefObject<boolean>;
} | null>(null);

export function useMarketRootButton(action: () => void) {
  const market = useContext(MarketRootContext);
  const marker = market?.back === action ? market.mounted : null;
  useLayoutEffect(() => {
    if (!marker) return;
    marker.current = true;
    return () => {
      marker.current = false;
    };
  }, [marker]);
}

function ownsHorizontalTouch(event: GestureResponderEvent) {
  // Both Fabric host elements and DOM elements expose scroll dimensions.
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

type Drag = {
  x: number;
  y: number;
  direction?: Direction;
  section?: SectionSwipe;
  distance: number;
};

export function ClientTabPager({
  selected,
  labels,
  onSelect,
  canSwipe,
  section,
  children,
}: {
  selected: ClientTab;
  labels: Record<ClientTab, string>;
  onSelect: (tab: ClientTab) => void;
  canSwipe: () => boolean;
  section: RefObject<SectionSwipe | null>;
  children: Record<ClientTab, ReactNode>;
}) {
  const [width, setWidth] = useState(0);
  const [reduced, setReduced] = useState(true);
  const [offset] = useState(() => new Animated.Value(0));
  const [neighbor, setNeighbor] = useState<ClientTab | null>(null);
  const [mounted, setMounted] = useState<readonly ClientTab[]>([selected]);
  const drag = useRef<Drag | null>(null);
  const track = useRef<ComponentRef<typeof View>>(null);
  const animation = useRef<Animation | null>(null);
  const [settling, setSettling] = useState(false);
  const previous = useRef(selected);
  const index = tabs.indexOf(selected);
  const released = useRef(0);

  useEffect(() => {
    let pending = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      pending = false;
      setReduced(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (pending) setReduced(value);
    });
    return () => {
      pending = false;
      sub?.remove();
    };
  }, []);

  // Keep browser history navigation from taking over a horizontal page gesture.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const style = document.documentElement.style;
    const old = style.overscrollBehaviorX;
    style.overscrollBehaviorX = 'none';
    return () => {
      style.overscrollBehaviorX = old;
    };
  }, []);

  const settle = useCallback(
    (from: number) => {
      const done = () => {
        setSettling(false);
        setNeighbor(null);
      };
      const element = Platform.OS === 'web' ? (track.current as unknown as HTMLElement) : null;
      if (element?.animate) {
        offset.setValue(0);
        const slide = element.animate(
          [{ transform: 'translateX(' + from + 'px)' }, { transform: 'translateX(0px)' }],
          { duration: 180, easing: 'ease-out' },
        );
        animation.current = slide;
        slide.onfinish = done;
      } else {
        offset.setValue(from);
        Animated.timing(offset, { toValue: 0, duration: 180, useNativeDriver: true }).start(
          ({ finished }) => {
            if (finished) done();
          },
        );
      }
    },
    [offset],
  );

  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = selected;
    drag.current?.section?.preview(0);
    drag.current = null;
    animation.current?.cancel();
    offset.stopAnimation();
    if (from === selected || !width || reduced) {
      offset.setValue(0);
      setNeighbor(null);
      setSettling(false);
    } else {
      setNeighbor(from);
      setSettling(true);
      settle(Math.sign(index - tabs.indexOf(from)) * width + released.current);
    }
    released.current = 0;
    setMounted((list) => (list.includes(selected) ? list : [...list, selected]));
    return () => {
      animation.current?.cancel();
      offset.stopAnimation();
    };
  }, [index, offset, reduced, selected, settle, width]);

  function start(event: GestureResponderEvent) {
    if (drag.current?.direction) finish(false);
    drag.current = null;
    if (
      !width ||
      !canSwipe() ||
      section.current?.blocked ||
      event.nativeEvent.touches.length !== 1 ||
      ownsHorizontalTouch(event)
    )
      return false;
    const { pageX, pageY } = event.nativeEvent;
    drag.current = { x: pageX, y: pageY, distance: 0 };
    return false;
  }

  function capture(event: GestureResponderEvent) {
    const g = drag.current;
    if (!g) return false;
    const dx = event.nativeEvent.pageX - g.x;
    const dy = event.nativeEvent.pageY - g.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return false;
    if (event.nativeEvent.touches.length !== 1 || Math.abs(dx) < Math.abs(dy) * 1.4) {
      drag.current = null;
      return false;
    }
    const direction = dx < 0 ? 1 : -1;
    const inner = section.current;
    const next = tabs[index + direction];
    const inside = inner?.canStep(direction);
    if (!inside && !next) return false;
    g.direction = direction;
    animation.current?.cancel();
    offset.stopAnimation();
    offset.setValue(0);
    setSettling(false);
    if (inside && inner) g.section = inner;
    setNeighbor(g.section ? null : next!);
    return true;
  }
  function move(event: GestureResponderEvent) {
    const g = drag.current;
    if (!g?.direction) return;
    if (event.nativeEvent.touches.length > 1) return finish(false);
    const distance = Math.min(width, Math.max(0, (g.x - event.nativeEvent.pageX) * g.direction));
    g.distance = -g.direction * distance;
    if (reduced) return;
    if (g.section) g.section.preview(-g.distance / width);
    else offset.setValue(g.distance);
  }

  function finish(commit: boolean) {
    const g = drag.current;
    drag.current = null;
    if (!g?.direction) return;
    const step = commit && Math.abs(g.distance) >= Math.min(width * 0.22, 72);
    if (g.section) {
      g.section.preview(0);
      if (step) g.section.select(g.direction);
    } else if (step) {
      released.current = reduced ? 0 : g.distance;
      onSelect(tabs[index + g.direction]!);
    } else if (reduced) setNeighbor(null);
    else settle(g.distance);
  }

  return (
    <View
      style={styles.viewport}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponderCapture={start}
      onMoveShouldSetResponderCapture={capture}
      onResponderGrant={move}
      onResponderMove={move}
      onResponderRelease={(event) => {
        move(event);
        finish(true);
      }}
      onResponderTerminate={() => finish(false)}
    >
      <Animated.View
        ref={track}
        style={[StyleSheet.absoluteFill, { transform: [{ translateX: offset }] }]}
      >
        {tabs.map((tab, i) => {
          const active = tab === selected;
          const beside = tab === neighbor;
          const interactive = active && !settling;
          if (!active && !beside && !mounted.includes(tab)) return null;
          return (
            <View
              key={tab}
              role="tabpanel"
              aria-label={labels[tab]}
              accessibilityElementsHidden={!interactive}
              importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
              aria-hidden={!interactive}
              pointerEvents={interactive ? 'auto' : 'none'}
              style={[
                StyleSheet.absoluteFill,
                !active && !beside && styles.hidden,
                { transform: [{ translateX: active ? 0 : Math.sign(i - index) * width }] },
              ]}
            >
              {children[tab]}
            </View>
          );
        })}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1, overflow: 'hidden' },
  hidden: { display: 'none' },
});
