import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Locale, type MyClientList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MyClientsScreen } from '../src/screens/MyClientsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  role?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  onChangeText?: (text: string) => void;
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
const anna = { id: 'a', name: 'Anna', visits: 2, lastVisitAt: '2026-12-27T23:30:00Z' };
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
async function render(locationId = 'first', locale: Locale = 'en') {
  await act(async () =>
    root.render(
      createElement(MyClientsScreen, {
        api,
        locale,
        t: DICTIONARIES[locale],
        salon: {
          orgId: 'org',
          locationId,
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
function search(value: string) {
  act(() =>
    controls.find((c) => c.accessibilityLabel === t.mySpace.clientName)!.onChangeText!(value),
  );
}
function status() {
  return controls.find((c) => c.role === 'status')?.children;
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'announces an empty client list in %s',
  async (locale) => {
    read.mockResolvedValue(empty);
    await render('first', locale);
    expect(status()).toBe(DICTIONARIES[locale].mySpace.noClients);
  },
);

it('ignores blank searches and trims the debounced search without losing internal spaces', async () => {
  read.mockResolvedValueOnce(page).mockResolvedValueOnce(empty);
  await render();
  search('   ');
  await tick(300);
  expect(read).toHaveBeenCalledTimes(1);
  search('  Anna K  ');
  await tick(299);
  expect(read).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(read.mock.calls[1]?.[2]).toEqual({ search: 'Anna K', limit: 30, offset: 0 });
  expect(status()).toBe(t.mySpace.nobody);
});

it('discards a late reply from the previous location even for the same search', async () => {
  let finish!: (value: MyClientList) => void;
  read
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(empty);
  await render();
  await render('second');
  await act(async () => finish(page));
  expect(read.mock.calls[1]?.slice(0, 2)).toEqual(['org', 'second']);
  expect(read.mock.calls[0]?.[3]?.aborted).toBe(true);
  expect(status()).toBe(t.mySpace.noClients);
  expect(controls.some((c) => c.children === anna.name)).toBe(false);
});

it('retries a failed search once on double tap and exposes the recovered client as a button', async () => {
  read
    .mockResolvedValueOnce(empty)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(page);
  await render();
  search(' Anna ');
  await tick(300);
  const retry = controls.find((c) => c.label === t.retry)!.onPress!;
  await act(async () => {
    retry();
    retry();
  });
  expect(read).toHaveBeenCalledTimes(3);
  expect(read.mock.calls[2]?.[2]).toEqual({ search: 'Anna', limit: 30, offset: 0 });
  expect(controls.some((c) => c.label === t.retry)).toBe(false);
  expect(controls.find((c) => c.accessibilityRole === 'button')?.accessibilityLabel).toMatch(
    /^Anna, 2 .*28/,
  );
});

it('offers retry for a page missing its total', async () => {
  read.mockResolvedValue({ items: [anna] } as MyClientList);
  await render();
  expect(controls.some((c) => c.label === t.retry)).toBe(true);
});

it('keeps the first page and retries the same offset after an incomplete row', async () => {
  const bob = { ...anna, id: 'b', name: 'Bob' };
  read
    .mockResolvedValueOnce({ ...page, total: 2 })
    .mockResolvedValueOnce({ items: [{ ...bob, lastVisitAt: '' }], total: 2 })
    .mockResolvedValueOnce({ items: [bob], total: 2 });
  await render();
  await act(async () => controls.find((c) => c.label === t.mySpace.more)!.onPress!());
  expect(controls.some((c) => c.children === anna.name)).toBe(true);
  expect(controls.some((c) => c.children === bob.name)).toBe(false);
  await act(async () => controls.find((c) => c.label === t.retry)!.onPress!());
  expect(read.mock.calls[2]?.[2].offset).toBe(1);
  expect(controls.filter((c) => c.accessibilityRole === 'button')).toHaveLength(2);
  expect(controls.some((c) => c.children === bob.name)).toBe(true);
});
