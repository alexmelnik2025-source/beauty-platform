import { createElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { TabBarLens } from '../src/TabBarLens';

vi.mock('react-native', async () => {
  const children = ({ children }: ViewProps) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    View: vi.fn(children),
    Pressable: vi.fn(children),
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => vi.clearAllMocks());

// At 320 px the track has 278 px. At 200% the English shop tabs can
// still fit on one line, putting the outer glyphs in the rounded corners.
function renderTabs(t: typeof DICTIONARIES.en) {
  const tabs = [
    { id: 'calendar', label: t.navigation.calendar },
    { id: 'clients', label: t.clients.open },
    { id: 'shop', label: t.shop.open },
    { id: 'more', label: t.navigation.more },
  ];
  renderToStaticMarkup(
    createElement(TabBarLens<string>, { tabs, selected: 'calendar', onSelect: vi.fn() }),
  );
  return tabs;
}

it('keeps the first and last labels outside the rounded clipping mask', () => {
  renderTabs(DICTIONARIES.en);
  const track = vi
    .mocked(View)
    .mock.calls.find(([props]) => props.accessibilityRole === 'tablist')![0];
  const style = StyleSheet.flatten(track.style)!;
  expect(style.borderRadius && style.overflow === 'hidden').toBeFalsy();
});

it.each(['en', 'pl', 'uk', 'ru'] as const)(
  'separates enlarged %s labels while keeping full tab names and touch targets',
  (locale) => {
    const tabs = renderTabs(DICTIONARIES[locale]);
    const buttons = vi.mocked(Pressable).mock.calls.map(([props]) => props);
    expect(buttons.map((button) => button.accessibilityLabel)).toEqual(
      tabs.map((tab) => tab.label),
    );
    for (const button of buttons) {
      const style = StyleSheet.flatten(
        typeof button.style === 'function' ? button.style({ pressed: false }) : button.style,
      )!;
      expect(style.minWidth).toBeGreaterThanOrEqual(44);
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
      expect(style.paddingHorizontal ?? 0).toBeGreaterThan(0);
    }
  },
);
