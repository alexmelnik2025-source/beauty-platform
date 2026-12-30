import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, type ReactNode } from 'react';
import { StyleSheet, type PressableProps } from 'react-native';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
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
const shareCsv = vi.hoisted(() => vi.fn());
vi.mock('../src/share', () => ({ shareCsv }));
const t = DICTIONARIES.en;
const c = t.clients;
async function mount(overrides: object) {
  const api = {
    customers: async () => [],
    customerTags: async () => ({ tags: [] }),
    customerSegments: async () => ({}),
    ...overrides,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ClientsScreen, {
        api,
        t,
        locale: 'en',
        salon: { orgId: 'org', role: 'owner' } as SalonChoice,
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
      }),
    ),
  );
}
async function openFilters() {
  const trigger = header.find((p) => p.accessibilityLabel === c.filters + ' (0)');
  await act(async () => trigger!.onPress!());
}
it('does not share a late client export after leaving the screen, even on a double tap', async () => {
  let finish!: (file: object) => void;
  const clientsCsv = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await mount({ clientsCsv });
  await openFilters();
  const press = buttons.get(c.csv)!.onPress!;
  await act(async () => {
    press({} as never);
    press({} as never);
  });
  expect(clientsCsv).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => finish({ fileName: 'clients.csv', csv: 'name' }));
  expect(shareCsv).not.toHaveBeenCalled();
});
it.each([{ id: '1' }, { id: '2', name: 'Ada', tags: 'VIP' }, { id: '3', name: {} }])(
  'rejects unusable rows before rendering a card for $id',
  async (row) => {
    await mount({ customers: async () => [row] });
    expect(header.some((p) => p.children === t.error.network)).toBe(true);
  },
);
it('omits invalid segment counts but keeps zero and accessible filter states at 320px and 200%', async () => {
  await mount({ customerSegments: async () => ({ birthdays: -1, once: 0, noShows: 1.5 }) });
  expect(header.some((p) => p.children === c.emptyHint)).toBe(true);
  await openFilters();
  for (const label of [c.birthdays, c.once + ' · 0', c.missed]) {
    const chip = buttons.get(label);
    expect(chip).toMatchObject({
      accessibilityRole: 'switch',
      accessibilityState: { checked: false },
    });
    const style = chip!.style;
    expect(
      StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style),
    ).toMatchObject({ maxWidth: '100%', minHeight: 44 });
  }
});
