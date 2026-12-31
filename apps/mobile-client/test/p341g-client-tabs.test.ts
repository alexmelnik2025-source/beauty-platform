import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Text, StyleSheet, type TextProps } from 'react-native';
import { TabBar } from '../src/TabBar';
import { ClientTabPager } from '../src/ClientTabPager';
import { DICTIONARIES, type Dictionary } from '../src/i18n';
import { HomeIcon } from '../src/screens/home/HomeIcon';
import { ProfileIcon } from '../src/screens/profile/ProfileIcon';
import type { PagerProps } from '../src/usePagerDrag';

const { read, listen, pager } = vi.hoisted(() => ({
  read: vi.fn(),
  listen: vi.fn(),
  pager: vi.fn<(_: PagerProps) => null>(() => null),
}));
vi.mock('../src/PagerSurface', () => ({ PagerSurface: pager }));
vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    Text: vi.fn((props: TextProps) => h(native.Text, props)),
    AccessibilityInfo: { isReduceMotionEnabled: read, addEventListener: listen },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  };
});
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));

const labels = { home: 'Home', market: 'Market', visits: 'Visits', profile: 'Profile' };
const props = {
  selected: 'visits',
  swipeEnabled: true,
  onSelect: vi.fn(),
  children: labels,
} as const;

it('keeps visible, spoken and panel names aligned with incomplete translations', () => {
  const t = {
    ...DICTIONARIES.en,
    navigation: { home: 'Home', market: ' ' },
    appTitle: '',
    visits: undefined,
  } as unknown as Dictionary;
  const expected = ['Home', 'Market', 'Wizyty', 'Profil'];
  const html = renderToStaticMarkup(h(TabBar, { ...props, t }));
  for (const name of expected) {
    expect(html).toContain('aria-label="' + name + '"');
    expect(html).toContain('>' + name + '<');
  }
  renderToStaticMarkup(
    h(ClientTabPager, { ...props, labels: { ...labels, market: ' ', visits: '', profile: ' ' } }),
  );
  expect(
    pager.mock.lastCall![0].children.map(
      (panel) => (panel.props as { 'aria-label': string })['aria-label'],
    ),
  ).toEqual(expected);
});

it('allows long Turkish names to scale and wrap without a line limit', () => {
  vi.mocked(Text).mockClear();
  const t = DICTIONARIES.tr;
  renderToStaticMarkup(h(TabBar, { ...props, t }));
  const captions = vi.mocked(Text).mock.calls.map(([caption]) => caption);
  expect(captions.map(({ children }) => children)).toEqual([
    t.navigation.home,
    t.navigation.market,
    t.appTitle,
    t.visits.profile,
  ]);
  for (const caption of captions) {
    expect(caption.allowFontScaling).not.toBe(false);
    expect(caption.numberOfLines).toBeUndefined();
    const style = StyleSheet.flatten(caption.style);
    expect(style?.maxWidth).toBe('100%');
    expect(style?.height).toBeUndefined();
  }
});

it('keeps decorative icons hidden at 320 px with double text size', () => {
  for (const icon of [h(HomeIcon, { name: 'search' }), h(ProfileIcon, { name: 'language' })]) {
    const html = renderToStaticMarkup(icon);
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('aria-label=');
  }
});

it('only enables pager animation on an explicit false from the system', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
  const remove = vi.fn();
  listen.mockReturnValue({ remove });
  read.mockResolvedValue(undefined);
  const reduced = () => pager.mock.lastCall![0].reduced;
  try {
    await act(async () => root.render(h(ClientTabPager, { ...props, labels })));
    expect(reduced()).toBe(true);
    act(() => listen.mock.lastCall![1](false));
    expect(reduced()).toBe(false);
    act(() => listen.mock.lastCall![1](null));
    expect(reduced()).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(remove).toHaveBeenCalledOnce();
});
