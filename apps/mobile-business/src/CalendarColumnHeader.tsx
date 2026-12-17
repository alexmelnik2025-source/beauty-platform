import { useRef, useState, type ComponentRef } from 'react';
import { Animated, type PressableProps, type ScrollViewProps, type View } from 'react-native';
import { colors, Pressable } from './ui';
import type { CalendarViewport } from './CalendarGrid';

/** Keep names inside the horizontal scroller. Only translate them along the day scroll axis. */
export function useColumnHeaders(viewport: CalendarViewport) {
  const group = useRef<ComponentRef<typeof View>>(null);
  const lastViewport = useRef<CalendarViewport['current']>(null);
  const top = useRef(0);
  const scroll = useRef(0);
  const [offset] = useState(() => new Animated.Value(0));
  const measure = () => {
    if (lastViewport.current !== viewport.current) {
      scroll.current = 0;
      lastViewport.current = viewport.current;
    }
    const content = viewport.current?.getInnerViewRef();
    if (!content) return;
    group.current?.measureLayout(content, (_, y) => {
      top.current = y;
      offset.setValue(Math.max(0, scroll.current - y));
    });
  };
  const onScroll: ScrollViewProps['onScroll'] = (event) => {
    scroll.current = event.nativeEvent.contentOffset.y;
    offset.setValue(Math.max(0, scroll.current - top.current));
  };
  return { group, offset, measure, onScroll };
}

export function CalendarColumnHeader({
  offset,
  offDuty,
  accessibilityLabel,
  ...props
}: PressableProps & { offset?: Animated.Value; offDuty: string | null }) {
  return (
    <Animated.View
      style={{
        zIndex: 1,
        backgroundColor: offDuty ? colors.soft : colors.card,
        transform: [{ translateY: offset ?? 0 }],
      }}
    >
      <Pressable
        {...props}
        accessibilityLabel={offDuty ? accessibilityLabel + ' · ' + offDuty : accessibilityLabel}
      />
    </Animated.View>
  );
}
