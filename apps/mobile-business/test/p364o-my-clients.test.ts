import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MyClientsScreen } from '../src/screens/MyClientsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  role?: string;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  style?: { height?: number; maxHeight?: number; flex?: number; minWidth?: number };
  accessibilityLabel?: string;
  accessibilityRole?: string;

  onChangeText?: (value: string) => void;
  onPress?: () => void;
};
let controls: Control[];
function collect(node: ReactNode) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<Control>(child)) return;
    controls.push(child.props);
    collect(child.props.children);
  });
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/FormScrollView', () => ({
  FormScrollView: ({ children }: Control) => {
    controls = [];
    collect(children);
    return null;
  },
}));
vi.mock('../src/screens/ClientScreen', () => ({ ClientScreen: () => null }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
const read = vi.spyOn(api, 'myClients');
const empty = { items: [], total: 0 };
const t = DICTIONARIES.en;

beforeEach(() => {
  read.mockReset();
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

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function render() {
  await act(async () =>
    root.render(
      createElement(MyClientsScreen, {
        api,
        locale: 'en',
        t,
        salon: {
          orgId: 'org',
          locationId: 'salon',
          role: 'staff',
          orgName: 'Org',
          locationName: 'Salon',
          city: 'Warsaw',
          currency: 'PLN',
        },
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
      }),
    ),
  );
  await tick(0);
}
const rows = () => controls.filter((c) => c.accessibilityRole === 'button');
const status = () => controls.find((c) => c.role === 'status')?.children;

const button = (label: string) => controls.find((c) => c.label === label);
async function press(label: string) {
  await act(async () => button(label)!.onPress!());
}
async function search(value: string) {
  act(() =>
    controls.find((c) => c.accessibilityLabel === t.mySpace.clientName)!.onChangeText!(value),
  );
  await tick(300);
}
function batch(offset: number) {
  return Array.from({ length: 30 }, (_, i) => ({
    id: String(offset + i),
    name: 'Anna ' + (offset + i),
    visits: 1,
    lastVisitAt: '2026-12-27T12:00:00Z',
  }));
}

it('recovers to an empty list and distinguishes a failed search from a confirmed miss', async () => {
  read
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(empty)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(empty);
  await render();
  expect(status()).toBeUndefined();
  await press(t.retry);
  expect(status()).toBe(t.mySpace.noClients);
  await search('Maria');
  expect(status()).toBeUndefined();
  await press(t.retry);
  expect(read.mock.calls.map(([, , request]) => request)).toEqual(
    ['', '', 'Maria', 'Maria'].map((search) => ({ search, limit: 30, offset: 0 })),
  );
  expect(status()).toBe(t.mySpace.nobody);
  expect(button(t.retry)).toBeUndefined();
  expect(button(t.mySpace.more)).toBeUndefined();
});

it('retries page three of a large filtered list without losing order or restarting the search', async () => {
  const total = 10000;
  const items = [...batch(0), ...batch(30), ...batch(60)];
  read
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce({ items: items.slice(0, 30), total })
    .mockResolvedValueOnce({ items: items.slice(30, 60), total })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: items.slice(60), total });
  await render();
  await search('Anna');
  await press(t.mySpace.more);
  await press(t.mySpace.more);
  expect(rows()).toHaveLength(60);
  expect(button(t.mySpace.more)).toBeUndefined();
  await press(t.retry);
  expect(read.mock.calls.slice(1).map(([, , request]) => request)).toEqual(
    [0, 30, 60, 60].map((offset) => ({ search: 'Anna', limit: 30, offset })),
  );
  expect(controls.find((c) => c.role === 'heading')?.children).toEqual([
    t.mySpace.found,
    ' · ',
    total,
  ]);
  expect(rows().map((row) => row.accessibilityLabel)).toEqual(
    items.map(({ name }) => expect.stringMatching(new RegExp('^' + name + ','))),
  );
  expect(button(t.retry)).toBeUndefined();
  expect(button(t.mySpace.more)).toBeDefined();
});

it('keeps a long name on the second page expandable at 320 px when the next page is empty', async () => {
  const name = 'Aleksandra' + 'Kowalska'.repeat(40);
  const items = batch(30);
  items[0]!.name = name;
  read
    .mockResolvedValueOnce({ items: batch(0), total: 90 })
    .mockResolvedValueOnce({ items, total: 90 })
    .mockResolvedValueOnce({ items: [], total: 90 });
  await render();
  await press(t.mySpace.more);
  await press(t.mySpace.more);
  expect(rows()).toHaveLength(60);
  expect(button(t.mySpace.more)).toBeUndefined();
  expect(status()).toBeUndefined();
  const row = rows()[30]!;
  expect(row.accessibilityLabel).toContain(name + ',');
  const person = React.Children.toArray(row.children)[0] as React.ReactElement<Control>;
  expect(person.props.style).toMatchObject({ flex: 1, minWidth: 0 });
  const text = React.Children.toArray(person.props.children)[0] as React.ReactElement<Control>;
  expect(text.props.children).toBe(name);
  expect(text.props.numberOfLines).toBeUndefined();
  expect(text.props.allowFontScaling).not.toBe(false);
  for (const style of [row.style, person.props.style, text.props.style].flat()) {
    expect(style?.height).toBeUndefined();
    expect(style?.maxHeight).toBeUndefined();
  }
});
