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
  const preview = useRef<number | null>(null);
  const fullWidth = useRef(false);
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
  function translate(dx: number, animate: boolean, atFullWidth = false) {
    const element = track.current;
    if (!element) return;
    fullWidth.current = atFullWidth;
    const next = dx ? index - Math.sign(dx) : null;
    if (next !== preview.current) {
      preview.current = next;
      if (next !== null) show(next);
    }
    // A resize can interrupt an animated return after the preview was cleared.
    if (!dx && !animate) hideOthers();
    element.style.transition = animate ? 'transform 180ms ease-out' : 'none';
    element.style.transform = `translate3d(calc(${-index * 100}% + ${dx}px), 0, 0)`;
  }
  const drag = usePagerDrag(props, translate);
  useLayoutEffect(() => {
    visited.current.add(index);
    show(index);
    pages.forEach((page, i) => {
      page.inert = i !== index;
    });
    // A tab press can interrupt a swipe and skip unmounted pages.
    // A full-width drag is already at its destination, so no transition will end.
    const animate = preview.current === index && !reduced && !fullWidth.current;
    translate(0, animate);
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
    <View style={{ flex: 1, overflow: 'hidden' }} {...drag}>
      <div
        ref={track}
        style={{ width: '100%', height: '100%', position: 'relative', willChange: 'transform' }}
        onTransitionEnd={(e) => {
          if (e.target === track.current && preview.current === null) hideOthers();
        }}
      >
        {children.map((page, i) => createPortal(page, pages[i]!, String(page.key)))}
      </div>
    </View>
  );
}
