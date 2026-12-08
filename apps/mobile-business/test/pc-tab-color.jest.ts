import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactElement, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, type TextProps } from 'react-native';
import { TabBarLens as BusinessTabBar } from '../src/TabBarLens';
import { TabBarLens as ClientTabBar } from '../../mobile-client/src/TabBarLens';

import { colors as businessColors } from '../src/ui';
import { colors as clientColors } from '../../mobile-client/src/ui';

jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native-web');
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    ...native,
    Animated: { ...native.Animated, View: jest.fn(children) },
    Pressable: jest.fn(children),
  };
});

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function linearChannel(channel: number) {
  const srgb = channel / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

it.each([
  {
    app: 'business',
    TabBar: BusinessTabBar,
    backdrop: businessColors.background,
    first: 'shop',
    second: 'calendar',
  },
  {
    app: 'client',
    TabBar: ClientTabBar,
    backdrop: clientColors.background,
    first: 'home',
    second: 'visits',
  },
])(
  '$app uses the selected color for each icon and label and meets AA contrast for inactive tabs',
  ({ TabBar, backdrop, first, second }) => {
    const tabs = [first, second].map((id) => ({ id, label: id }));
    for (const selected of [first, second]) {
      jest.clearAllMocks();
      renderToStaticMarkup(createElement(TabBar<string>, { tabs, selected, onSelect: jest.fn() }));
      const bar = jest.mocked(Animated.View).mock.calls[0]![0];
      const background = StyleSheet.flatten(bar.style)?.backgroundColor;
      const rgba = /^rgba\(255,\s*255,\s*255,\s*([\d.]+)\)$/.exec(String(background));
      expect(rgba).toBeTruthy();
      const alpha = Number(rgba![1]);
      const backgroundChannel = (start: number) => {
        const channel = parseInt(backdrop.slice(start, start + 2), 16);
        return linearChannel(255 * alpha + channel * (1 - alpha));
      };
      const backgroundLuminance =
        0.2126 * backgroundChannel(1) +
        0.7152 * backgroundChannel(3) +
        0.0722 * backgroundChannel(5);
      const presses = jest.mocked(Pressable).mock.calls;
      expect(presses).toHaveLength(tabs.length);
      for (const [tab] of presses) {
        const [icon, label] = tab.children as [
          ReactElement<{ color: string }>,
          ReactElement<TextProps>,
        ];
        const color = StyleSheet.flatten(label.props.style)?.color;
        const active = tab.accessibilityLabel === selected;
        expect(color).toBe(active ? '#2F55D4' : '#6b6b6b');
        expect(icon.props.color).toBe(color);
        if (!active) {
          const gray = parseInt(String(color).slice(1, 3), 16);
          expect(
            (backgroundLuminance + 0.05) / (linearChannel(gray) + 0.05),
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  },
);
