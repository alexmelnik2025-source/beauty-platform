import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import type { BusinessApi, CustomerList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: string;
  accessibilityValue?: { text: string };
  nativeID?: string;
  'aria-describedby'?: string;
  label?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  onSubmitEditing?: () => void;
  style?: StyleProp<ViewStyle>;
};
function controls(node: ReactNode): Control[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

type List = {
  data?: CustomerList;
  ListHeaderComponent: ReactNode;
  ListFooterComponent?: ReactNode;
  renderItem: (row: { item: CustomerList[number] }) => ReactNode;
};
let list: List;
let row: Omit<Control, 'style'> & { style: (state: { pressed: boolean }) => StyleProp<ViewStyle> };
const dimensions = { width: 320, height: 568, fontScale: 2, scale: 1 };
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => dimensions,
  FlatList: (props: List) => {
    list = props;
    // Mount just the last row, even when the list holds thousands of clients.
    const item = props.data?.at(-1);
    return item ? props.renderItem({ item }) : null;
  },
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Pressable: (props: typeof row) => {
    row = props;
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.pl;
const c = t.clients;
async function mount(customers: BusinessApi['customers']) {
  const api = {
    customers,
    customerTags: async () => ({ tags: [] }),
    customerSegments: async () => ({}),
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ClientsScreen, {
        api,
        t,
        locale: 'pl',
        salon: { orgId: 'org', role: 'owner' } as SalonChoice,
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
      }),
    ),
  );
}
const header = () => controls(list.ListHeaderComponent);
const input = () => header().find((p) => p.accessibilityLabel === c.search)!;
const more = () => controls(list.ListFooterComponent).find((p) => p.label === c.more);
const messages = () => header().map((p) => p.children);
const client = (i: number): CustomerList[number] => ({
  id: String(i),
  name: 'Aleksandra Kowalska ' + i,
  phone: '+48600100200',
  email: 'aleksandra.kowalska@example.com',
  note: null,
  birthday: null,
  tags: [],
  anonymizedAt: null,
  locale: 'pl',
  version: 1,
  createdAt: '',
});

it('announces an empty salon only after a failed first load is successfully retried with Enter', async () => {
  const customers = vi
    .fn<BusinessApi['customers']>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([]);
  await mount(customers);
  expect(messages()).toContain(t.error.network);
  expect(messages()).not.toContain(c.none);
  await act(async () => input().onSubmitEditing!());
  expect(customers.mock.calls.map((args) => [args[1], args[11]])).toEqual([
    ['', 0],
    ['', 0],
  ]);
  expect(messages()).not.toContain(t.error.network);
  const announcement = header().find((p) => p.accessibilityLiveRegion === 'polite');
  expect(controls(announcement?.children).map((p) => p.children)).toEqual([c.none, c.emptyHint]);
  expect(header().find((p) => p.accessibilityLabel === t.clientCard.add)?.onPress).toBeTypeOf(
    'function',
  );
  expect(more()).toBeUndefined();
});

it('retries a deep page and restarts at zero after clearing a search with no matches', async () => {
  const clients = Array.from({ length: 2003 }, (_, i) => client(i));
  let fail = true;
  const customers = vi.fn<BusinessApi['customers']>(
    async (
      _org,
      term,
      limit,
      _days,
      _tag,
      _birthday,
      _consent,
      _new,
      _due,
      _missed,
      _once,
      start = 0,
    ) => {
      if (term) return [];
      if (start === 2000 && fail) {
        fail = false;
        throw new Error('offline');
      }
      return clients.slice(start, start + limit!);
    },
  );
  await mount(customers);
  for (let page = 1; page <= 40; page++) await act(async () => more()!.onPress!());
  expect(messages()).toContain(t.error.network);
  expect(list.data).toHaveLength(2000);
  await act(async () => more()!.onPress!());
  expect(customers.mock.calls.slice(-2).map((args) => args[11])).toEqual([2000, 2000]);
  expect(messages()).not.toContain(t.error.network);
  expect(list.data?.map((item) => item.id)).toEqual(clients.map((item) => item.id));
  expect(more()).toBeUndefined();

  await act(async () => input().onChangeText!('Missing'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(list.data).toEqual([]);
  expect(messages()).toContain(c.searchHint);
  expect(messages()).not.toContain(c.emptyHint);
  await act(async () => input().onChangeText!(''));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(customers.mock.calls.slice(-2).map((args) => [args[1], args[11]])).toEqual([
    ['Missing', 0],
    ['', 0],
  ]);
  expect(list.data).toEqual(clients.slice(0, 50));
  expect(messages()).not.toContain(c.searchHint);
  expect(more()).toBeDefined();
});

it('stacks the full contact details below the avatar at 320px and 200% text', async () => {
  const item = client(1);
  await mount(async () => [item]);
  expect(StyleSheet.flatten(row.style({ pressed: false }))).toMatchObject({
    flexDirection: 'column',
  });
  const details = controls(row.children).find((p) =>
    controls(p.children).some((child) => child.children === item.name),
  );
  expect(StyleSheet.flatten(details?.style)).toMatchObject({ alignSelf: 'stretch', flex: 0 });
  const contacts = item.phone + ' · ' + item.email;
  expect(row.accessibilityLabel).toBe(c.card + ': ' + item.name);
  expect(row.accessibilityValue?.text).toBe(contacts);
  expect(row['aria-describedby']).toBeTruthy();
  expect(controls(details?.children)).toContainEqual(
    expect.objectContaining({ children: contacts, nativeID: row['aria-describedby'] }),
  );
});
