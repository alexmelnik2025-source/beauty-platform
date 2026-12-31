import React, { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProfileIcon } from '../src/screens/profile/ProfileIcon';
import { useSingleTap } from '../src/screens/profile/useSingleTap';

let fontScale = 1;
let wrapper: { children: ReactNode; 'aria-hidden': boolean; style: { padding: number } };
let image: {
  accessible: boolean;
  source: string;
  style: { width: number; height: number; tintColor: string };
};
vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 2, fontScale }),
  View: (props: typeof wrapper) => {
    wrapper = props;
    return props.children;
  },
  Image: (props: typeof image) => {
    image = props;
    return null;
  },
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({ colors: { ink: 'black', tabActive: 'blue' } }));

let root: Root;
beforeEach(() => {
  vi.stubGlobal('React', React);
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
    }) as unknown as Element,
  );
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([1, 2])(
  'keeps decorative icons out of spoken labels at 320px and font scale %i',
  (scale) => {
    fontScale = scale;
    for (const name of [
      'bonuses',
      'favorites',
      'language',
      'summary',
      'download',
      'consents',
    ] as const) {
      act(() => root.render(createElement(ProfileIcon, { name })));
      expect(wrapper['aria-hidden']).toBe(true);
      expect(image.accessible).toBe(false);
      expect(image.source).toMatch(new RegExp('/' + name + '\\.png$'));
      expect(image.style).toMatchObject({
        width: 16,
        height: 16,
        tintColor: name === 'language' ? 'blue' : 'black',
      });
      expect(wrapper.style.padding).toBe(scale === 2 ? 3 : 7);
    }
  },
);

let tap: () => void;
function Button({ action }: { action: () => void }) {
  tap = useSingleTap(action);
  return null;
}

it('keeps the original deadline across rerenders and retries with the current action', () => {
  const first = vi.fn(() => {
    throw new Error('failed');
  });
  const retry = vi.fn();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  act(() => root.render(createElement(Button, { action: first })));
  expect(tap).toThrow('failed');
  act(() => root.render(createElement(Button, { action: retry })));
  for (const time of [100, 210, 449.9]) {
    clock.mockReturnValue(time);
    tap();
  }
  expect(retry).not.toHaveBeenCalled();
  clock.mockReturnValue(450);
  tap();
  expect(retry).toHaveBeenCalledTimes(1);
  expect(first).toHaveBeenCalledTimes(1);
});

it('blocks reentrant presses but accepts a new mount immediately after leaving', () => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const action = vi.fn().mockImplementationOnce(() => tap());
  act(() => root.render(createElement(Button, { action })));
  tap();
  expect(action).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  act(() => root.render(createElement(Button, { action })));
  tap();
  tap();
  expect(action).toHaveBeenCalledTimes(2);
});
