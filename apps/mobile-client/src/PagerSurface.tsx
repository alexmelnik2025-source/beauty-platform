import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { View } from 'react-native';
import { type PagerProps, usePagerDrag } from './usePagerDrag';

// Pre-render into stable containers. Attach a neighbor when previewed, then keep
// visited pages in the document so the browser retains nested scroll positions.
export function PagerSurface(props: PagerProps) {
  const { index, reduced, children } = props;
  const track = useRef<HTMLDivElement>(null);
  const [pages] = useState(() =>
    children.map((_, i) => {
      const page = document.createElement('div');
      Object.assign(page.style, {
        position: 'absolute',
        inset: '0',
        display: 'flex',
        flexDirection: 'column',
        left: i * 100 + '%',
        width: '100%',
      });
      return page;
    }),
  );
  const visited = useRef(new Set([index]));
  const dragging = useRef(false);
  function show(i: number) {
    const page = pages[i];
    if (!page || !track.current) return;
    if (page.parentElement !== track.current) track.current.appendChild(page);
    if (page.style.display !== 'flex') page.style.display = 'flex';
  }
  function hideOthers() {
    pages.forEach((page, i) => {
      if (i === index) return;
      if (visited.current.has(i)) page.style.display = 'none';
      else page.remove();
    });
  }
  function translate(dx: number, animate: boolean) {
    const element = track.current;
    if (!element) return;
    if (dx) {
      dragging.current = true;
      show(index - Math.sign(dx));
    }
    element.style.transition = animate ? 'transform 180ms ease-out' : 'none';
    element.style.transform = `translate3d(calc(${-index * 100}% + ${dx}px), 0, 0)`;
    // Returning to the origin before release leaves no transition to end.
    if (!dx && !animate && dragging.current) hideOthers();
    if (!dx) dragging.current = false;
  }
  const drag = usePagerDrag(props, translate);
  const width = useRef(0);
  useLayoutEffect(() => {
    visited.current.add(index);
    show(index);
    pages.forEach((page, i) => {
      page.inert = i !== index;
    });
    const animate = dragging.current && !reduced;
    translate(0, animate);
    if (!animate) hideOthers();
  }, [index, reduced, props.enabled]);
  useEffect(() => {
    const style = document.documentElement.style;
    const previous = style.overscrollBehaviorX;
    style.overscrollBehaviorX = 'none';
    return () => {
      style.overscrollBehaviorX = previous;
    };
  }, []);

  return (
    <View
      style={{ flex: 1, overflow: 'hidden' }}
      {...drag}
      onLayout={(event) => {
        const nextWidth = event.nativeEvent.layout.width;
        // A release must not apply a new threshold to a gesture begun before resize.
        if (width.current !== nextWidth) drag.onResponderTerminate();
        width.current = nextWidth;
        drag.onLayout(event);
      }}
    >
      <div
        ref={track}
        style={{ width: '100%', height: '100%', position: 'relative', willChange: 'transform' }}
        onTransitionEnd={(e) => {
          if (e.target === track.current && !dragging.current) hideOthers();
        }}
      >
        {children.map((page, i) => createPortal(page, pages[i]!, String(page.key)))}
      </div>
    </View>
  );
}
