import { Children, cloneElement, isValidElement, useRef, useState, type ComponentRef } from 'react';
import {
  Animated,
  Platform,
  Text,
  StyleSheet,
  type TextProps,
  type PressableProps,
  type ScrollViewProps,
  type View,
} from 'react-native';
import { colors, Pressable } from './ui';
import type { CalendarViewport } from './CalendarGrid';

/** Keep names inside the horizontal scroller. Only translate them along the day scroll axis. */
export function useColumnHeaders(viewport: CalendarViewport) {
  const group = useRef<ComponentRef<typeof View>>(null);
  const lastViewport = useRef<CalendarViewport['current']>(null);
  const measurement = useRef(0);
  const top = useRef(0);
  const scroll = useRef(0);
  const height = useRef(0);
  const [offset] = useState(() => new Animated.Value(0));
  const syncViewport = () => {
    if (lastViewport.current !== viewport.current) {
      top.current = 0;
      scroll.current = 0;
      lastViewport.current = viewport.current;
    }
  };
  const measure = () => {
    syncViewport();
    const content = viewport.current?.getInnerViewRef();
    if (!content) return;
    const header = group.current;
    const request = ++measurement.current;
    header?.measureLayout(content, (_, y) => {
      if (
        request !== measurement.current ||
        header !== group.current ||
        content !== viewport.current?.getInnerViewRef()
      )
        return;
      top.current = y;
      offset.setValue(Math.max(0, scroll.current - y));
    });
  };
  const onScroll: ScrollViewProps['onScroll'] = (event) => {
    syncViewport();
    scroll.current = event.nativeEvent.contentOffset.y;
    offset.setValue(Math.max(0, scroll.current - top.current));
  };
  return { group, offset, measure, onScroll, viewport, height, top, scroll };
}

export function CalendarColumnHeader({
  offset,
  offDuty,
  accessibilityLabel,
  ...props
}: PressableProps & { offset?: Animated.Value; offDuty: string | null }) {
  // The expanded grid puts initials first. Let them widen instead of wrapping
  // and squeezing the name and hours out of the fixed-height header.
  const children =
    typeof props.children !== 'function'
      ? Children.map(props.children, (child, index) => {
          if (!isValidElement<TextProps>(child) || child.type !== Text) return child;
          if (!props['aria-expanded'] || index !== 0) {
            return cloneElement(child, { style: [child.props.style, { maxWidth: '100%' }] });
          }
          const style = StyleSheet.flatten(child.props.style);
          const width = style?.width;
          if (typeof width !== 'number') return child;
          return cloneElement(child, {
            numberOfLines: 1,
            style: {
              ...style,
              minWidth: width,
              width: 'auto',
              maxWidth: '100%',
              // Browser text autosizing also doubles a pixel line height.
              ...(Platform.OS === 'web' && {
                lineHeight: undefined,
                height: width,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }),
            },
          });
        })
      : props.children;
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
        accessibilityLabel={[accessibilityLabel, offDuty].filter(Boolean).join(' · ') || undefined}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
