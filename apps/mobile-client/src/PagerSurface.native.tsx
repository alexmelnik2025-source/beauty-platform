import { useLayoutEffect, useRef } from 'react';
import { View } from 'react-native';
import PagerView from 'react-native-pager-view';
import { type PagerProps, usePagerDrag } from './usePagerDrag';

export function PagerSurface(props: PagerProps) {
  const { index, enabled, reduced, onSelect, children } = props;
  const pager = useRef<PagerView>(null);
  const initialPage = useRef(index);
  const position = useRef(index);
  const userDrag = useRef(false);
  const reducedDrag = usePagerDrag(props);
  useLayoutEffect(() => {
    userDrag.current = false;
    if (position.current === index) return;
    position.current = index;
    if (reduced) pager.current?.setPageWithoutAnimation(index);
    else pager.current?.setPage(index);
  }, [index, reduced, enabled]);

  return (
    <View style={{ flex: 1 }} {...(reduced && enabled ? reducedDrag : {})}>
      <PagerView
        ref={pager}
        style={{ flex: 1 }}
        initialPage={initialPage.current}
        scrollEnabled={enabled && !reduced}
        offscreenPageLimit={1}
        overScrollMode="never"
        onPageScrollStateChanged={(event) => {
          if (event.nativeEvent.pageScrollState === 'dragging') userDrag.current = true;
        }}
        onPageSelected={(event) => {
          const page = event.nativeEvent.position;
          if (!Number.isInteger(page) || !children[page]) return;
          // A swipe can settle after native scrolling has been disabled.
          // Only the controlled panel accepts touches and accessibility focus.
          if (!enabled || reduced) {
            if (page !== index) pager.current?.setPageWithoutAnimation(index);
            return;
          }
          if (!userDrag.current) return;
          userDrag.current = false;
          position.current = page;
          if (page !== index) onSelect(page);
        }}
      >
        {children}
      </PagerView>
    </View>
  );
}
