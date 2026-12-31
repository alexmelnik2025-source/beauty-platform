import { useLayoutEffect, useRef } from 'react';
import { View, type GestureResponderEvent } from 'react-native';
import PagerView from 'react-native-pager-view';
import { ownsHorizontalTouch, type PagerProps, usePagerDrag } from './usePagerDrag';

export function PagerSurface(props: PagerProps) {
  const { index, enabled, reduced, onSelect, children } = props;
  const pager = useRef<PagerView>(null);
  const initialPage = useRef(index);
  const position = useRef(index);
  const userDrag = useRef(false);
  const blocked = useRef(false);
  const reducedDrag = usePagerDrag(props);
  const scrollEnabled = enabled && !reduced;

  useLayoutEffect(() => {
    // React can confirm the previous swipe after the next touch has started.
    if (scrollEnabled && position.current === index) return;
    userDrag.current = false;
    if (blocked.current) pager.current?.setScrollEnabled(scrollEnabled);
    blocked.current = false;
    if (position.current === index) return;
    position.current = index;
    if (reduced) pager.current?.setPageWithoutAnimation(index);
    else pager.current?.setPage(index);
  }, [index, reduced, enabled]);

  // Disable the native recognizer at touch-down, before a long press can
  // become a resize or a horizontal drag. Never claim the child's responder.
  function block(value: boolean) {
    if (blocked.current === value) return;
    blocked.current = value;
    if (value) userDrag.current = false;
    pager.current?.setScrollEnabled(scrollEnabled && !value);
  }
  const nativeDrag = {
    // Enabling reduced motion does not trigger a new layout.
    onLayout: reducedDrag.onLayout,
    onStartShouldSetResponderCapture(event: GestureResponderEvent) {
      block(event.nativeEvent.touches.length !== 1 || ownsHorizontalTouch(event));
      return false;
    },
    onTouchEnd(event: GestureResponderEvent) {
      if (!event.nativeEvent.touches.length) block(false);
    },
    onTouchCancel: () => block(false),
  };

  return (
    <View style={{ flex: 1 }} {...(scrollEnabled ? nativeDrag : reducedDrag)}>
      <PagerView
        ref={pager}
        style={{ flex: 1 }}
        initialPage={initialPage.current}
        scrollEnabled={scrollEnabled}
        offscreenPageLimit={1}
        overScrollMode="never"
        onPageScrollStateChanged={({ nativeEvent }) => {
          if (nativeEvent.pageScrollState === 'dragging')
            userDrag.current = scrollEnabled && !blocked.current;
        }}
        onPageSelected={({ nativeEvent: { position: page } }) => {
          if (!children[page]) return;
          // A swipe can settle after scrolling is disabled. Keep the visible
          // page aligned with the panel that accepts touches and focus.
          if (!scrollEnabled) {
            if (page !== index) pager.current?.setPageWithoutAnimation(index);
            return;
          }
          if (!userDrag.current || blocked.current) return;
          // A previous tab press can be acknowledged after the next drag starts.
          if (page === position.current) return;
          userDrag.current = false;
          position.current = page;
          onSelect(page);
        }}
      >
        {children}
      </PagerView>
    </View>
  );
}
