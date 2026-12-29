import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, type ReactNode } from 'react';
import { StyleSheet, type PressableProps } from 'react-native';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type NodeProps = { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void };
let header: NodeProps[];
function collect(node: ReactNode) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<NodeProps>(child)) return;
    header.push(child.props);
    collect(child.props.children);
  });
}
const buttons = new Map<string, PressableProps>();
vi.mock('react-native', async () => {
  const children = ({ children }: NodeProps) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
    FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => {
      header = [];
      collect(ListHeaderComponent);
      return null;
    },
    Modal: children,
    View: children,
    ScrollView: children,
    Text: () => null,
    Pressable: (props: PressableProps) => {
      React.useLayoutEffect(() => {
        const label = props.accessibilityLabel;
        if (!label) return;
        buttons.set(label, props);
        return () => {
          buttons.delete(label);
        };
      }, [props]);
      return null;
    },
  };
});
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const tag = 'VIP'.repeat(20);
function control(label: string) {
  const button = buttons.get(label);
  expect(button?.onPress, label).toBeDefined();
  return button!;
}
async function press(label: string) {
  await act(async () => control(label).onPress!({} as never));
}
it.each(LOCALES)(
  'resets overlapping filters after zero matches and exposes localized controls in %s',
  async (locale) => {
    const t = DICTIONARIES[locale],
      c = t.clients;
    const customers = vi.fn().mockResolvedValue([]);
    const api = {
      customers,
      customerTags: async () => ({ tags: [{ tag, clients: 0 }] }),
      customerSegments: async () => ({}),
    } as unknown as BusinessApi;
    await act(async () =>
      root.render(
        createElement(ClientsScreen, {
          api,
          t,
          locale,
          salon: { orgId: 'org', role: 'owner' } as SalonChoice,
          timeZone: 'Europe/Warsaw',
          onBack: vi.fn(),
        }),
      ),
    );
    const open = async (count: number) => {
      const trigger = header.find((p) => p.accessibilityLabel === c.filters + ' (' + count + ')');
      expect(trigger?.onPress).toBeDefined();
      await act(async () => trigger!.onPress!());
    };
    await open(0);
    expect(control(t.clientCard.cancel).accessibilityRole).toBe('button');
    const label = tag + ' · 0';
    const radio = control(label);
    expect(radio).toMatchObject({ accessibilityRole: 'radio', 'aria-checked': false });
    const style = typeof radio.style === 'function' ? radio.style({ pressed: false }) : radio.style;
    expect(StyleSheet.flatten(style)).toMatchObject({
      maxWidth: '100%',
      minWidth: 44,
      minHeight: 44,
    });
    await press(label);
    await press(c.birthdays);
    expect(control(label).accessibilityState?.checked).toBe(true);
    expect(control(c.birthdays)).toMatchObject({
      accessibilityRole: 'switch',
      'aria-checked': true,
    });
    expect(customers.mock.calls.at(-1)?.slice(4, 6)).toEqual([tag, 7]);
    await press(c.showResults + ' (0)');
    expect(header.some((p) => p.children === c.filtersHint)).toBe(true);
    await open(2);
    await press(c.clearFilters);
    expect(control(c.allTags).accessibilityState?.checked).toBe(true);
    expect(control(c.birthdays).accessibilityState?.checked).toBe(false);
    expect(customers.mock.calls.at(-1)?.slice(4, 6)).toEqual(['', 0]);
    await press(t.clientCard.cancel);
    expect(header.some((p) => p.children === c.emptyHint)).toBe(true);
    expect(buttons.size).toBe(0);
  },
);
