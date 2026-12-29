import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientTabPager } from '../src/ClientTabPager';

const { listen, readMotion, pager } = vi.hoisted(() => ({
  listen: vi.fn(),
  readMotion: vi.fn(),
  pager: vi.fn(),
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => children,
  AccessibilityInfo: { addEventListener: listen, isReduceMotionEnabled: readMotion },
}));
vi.mock('../src/PagerSurface', () => ({ PagerSurface: pager }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1 as const,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
  const onSelect = vi.fn();
  const labels = { home: 'Home', market: 'Market', visits: 'Visits', profile: 'Profile' };
  await act(async () =>
    root.render(
      createElement(ClientTabPager, {
        selected: 'market',
        onSelect,
        swipeEnabled: true,
        labels,
        children: labels,
      }),
    ),
  );
  return { root, onSelect };
}

it('keeps motion reduced after a failed system query and accepts later changes', async () => {
  readMotion.mockRejectedValueOnce(new Error('Accessibility manager unavailable'));
  const { root } = await mount();
  try {
    expect(pager.mock.lastCall![0].reduced).toBe(true);
    await act(async () => listen.mock.lastCall![1](false));
    expect(pager.mock.lastCall![0].reduced).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it('never sends a missing tab to the bottom bar for an out-of-range page', async () => {
  readMotion.mockResolvedValueOnce(false);
  const { root, onSelect } = await mount();
  try {
    const select = pager.mock.lastCall![0].onSelect;
    select(-1);
    select(4);
    select(2);
    expect(onSelect.mock.calls).toEqual([['visits']]);
  } finally {
    await act(async () => root.unmount());
  }
});
