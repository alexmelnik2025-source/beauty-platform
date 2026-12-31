import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type MyClientList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MyClientsScreen } from '../src/screens/MyClientsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  role?: string;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  style?: { flex?: number; minWidth?: number };
  accessibilityLabel?: string;
  accessibilityRole?: string;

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
const anna = {
  id: 'a',
  name: 'Anna Maria Kowalska Nowak Wiśniewska',
  visits: 2,
  lastVisitAt: '2026-12-27T23:30:00Z',
};
const page = { items: [anna], total: 1 };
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
async function render(account = api) {
  await act(async () =>
    root.render(
      createElement(MyClientsScreen, {
        api: account,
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

async function doubleTap(label: string) {
  const press = controls.find((c) => c.label === label)!.onPress!;
  await act(async () => {
    press();
    press();
  });
}

it('keeps a contactless client readable and labelled at 320 px and double text size', async () => {
  read.mockResolvedValue(page);
  await render();
  expect(read.mock.calls[0]?.slice(0, 3)).toEqual([
    'org',
    'salon',
    { search: '', limit: 30, offset: 0 },
  ]);
  const name = controls.find((c) => c.children === anna.name)!;
  expect(name.numberOfLines).toBeUndefined();
  expect(name.allowFontScaling).not.toBe(false);
  expect(controls.some((c) => c.style?.flex === 1 && c.style.minWidth === 0)).toBe(true);
  expect(rows().map((c) => c.accessibilityLabel)).toEqual([
    expect.stringMatching(/^Anna Maria Kowalska Nowak Wiśniewska, 2 visits, .*28/),
  ]);
});

it('clears the previous specialist’s rows and ignores late pagination in the same salon', async () => {
  let finish!: (value: MyClientList) => void;
  read.mockResolvedValueOnce({ ...page, total: 2 }).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await render();
  await doubleTap(t.mySpace.more);
  expect(read).toHaveBeenCalledTimes(2);
  const next = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const mine = vi.spyOn(next, 'myClients').mockResolvedValue(empty);
  await render(next);
  expect(rows()).toHaveLength(0);
  expect(read.mock.calls[1]?.[3]?.aborted).toBe(true);
  expect(mine).toHaveBeenCalledTimes(1);
  await act(async () => finish({ items: [{ ...anna, id: 'b', name: 'Bob' }], total: 2 }));
  expect(status()).toBe(t.mySpace.noClients);
  expect(rows()).toHaveLength(0);
});

it('cancels a retry on exit and ignores its late success after reopening', async () => {
  let finish!: (value: MyClientList) => void;
  read
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue(empty);
  await render();
  await doubleTap(t.retry);
  expect(read).toHaveBeenCalledTimes(2);
  act(() => root.render(null));
  expect(read.mock.calls[1]?.[3]?.aborted).toBe(true);
  await render();
  await act(async () => finish(page));
  expect(status()).toBe(t.mySpace.noClients);
  expect(rows()).toHaveLength(0);
});

it('retries a missing items array and renders each client only once within a page', async () => {
  read
    .mockResolvedValueOnce({ total: 1 } as MyClientList)
    .mockResolvedValueOnce({ items: [anna, anna], total: 3 })
    .mockResolvedValueOnce({ items: [{ ...anna, id: 'b' }], total: 3 });
  await render();
  expect(status()).toBeUndefined();
  await doubleTap(t.retry);
  expect(rows()).toHaveLength(1);
  await doubleTap(t.mySpace.more);
  expect(read.mock.calls[2]?.[2].offset).toBe(2);
  expect(rows()).toHaveLength(2);
});
