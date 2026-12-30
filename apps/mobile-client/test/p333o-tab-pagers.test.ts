import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientTabPager } from '../src/ClientTabPager';
import { usePagerDrag, type PagerProps } from '../src/usePagerDrag';
import type { ClientTab } from '../src/TabBar';

const { read, listen } = vi.hoisted(() => ({ read: vi.fn(), listen: vi.fn() }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: 'View',
  AccessibilityInfo: { isReduceMotionEnabled: read, addEventListener: listen },
}));
vi.mock('../src/PagerSurface', () => ({ PagerSurface: 'Pager' }));
let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it('handles repeated quick releases and late content while motion preferences load', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
  let resolve!: (value: boolean) => void;
  read.mockReturnValue(
    new Promise<boolean>((done) => {
      resolve = done;
    }),
  );
  const onSelect = vi.fn();
  let surface!: PagerProps;
  let drag!: ReturnType<typeof usePagerDrag>;
  function Probe({ selected, visits }: { selected: ClientTab; visits: string | null }) {
    surface = ClientTabPager({
      selected,
      swipeEnabled: true,
      onSelect,
      labels: { home: 'Home', market: 'Market', visits: 'Visits', profile: 'Profile' },
      children: { home: null, market: null, visits, profile: null },
    }).props;
    drag = usePagerDrag(surface);
    return null;
  }
  function render(selected: ClientTab, visits: string | null = null) {
    act(() => root.render(createElement(Probe, { selected, visits })));
  }
  function touch(pageX: number) {
    return { target: 1, nativeEvent: { pageX, pageY: 40, touches: [{}] } } as unknown as Parameters<
      typeof drag.onResponderRelease
    >[0];
  }
  function swipe() {
    drag.onStartShouldSetResponderCapture(touch(160));
    expect(drag.onMoveShouldSetResponderCapture(touch(80))).toBe(true);
    drag.onResponderRelease(touch(80));
  }
  render('market');
  expect(surface.reduced).toBe(true);
  drag.onLayout({ nativeEvent: { layout: { width: 320 } } } as Parameters<typeof drag.onLayout>[0]);
  swipe();
  swipe();
  expect(onSelect.mock.calls).toEqual([['visits']]);
  render('visits');
  render('profile');
  act(() => listen.mock.lastCall![1](true));
  await act(async () => resolve(false));
  render('profile', 'Late visit');
  expect(surface.reduced).toBe(true);
  expect(surface.children[2]?.props).toMatchObject({ 'aria-hidden': true, pointerEvents: 'none' });
  expect(surface.children[3]?.props).toMatchObject({
    'aria-hidden': false,
    'aria-label': 'Profile',
    pointerEvents: 'auto',
  });
  render('market');
  swipe();
  expect(onSelect.mock.calls).toEqual([['visits'], ['visits']]);
});
