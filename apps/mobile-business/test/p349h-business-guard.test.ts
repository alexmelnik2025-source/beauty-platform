import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type CancellationGuard, type GuardedClients } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { GuardScreen } from '../src/screens/GuardScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  role?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function NativeControl(props: Control) {
  React.useEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: NativeControl,
  Text: NativeControl,
  Pressable: NativeControl,
  ActivityIndicator: () => null,
  FlatList: ({
    ListHeaderComponent,
    ListEmptyComponent,
    data,
    renderItem,
  }: {
    ListHeaderComponent: ReactNode;
    ListEmptyComponent: ReactNode;
    data: GuardedClients['items'];
    renderItem: (row: { item: GuardedClients['items'][number] }) => ReactNode;
  }) =>
    createElement(
      React.Fragment,
      null,
      ListHeaderComponent,
      data.length
        ? data.map((item) =>
            createElement(React.Fragment, { key: item.customerId }, renderItem({ item })),
          )
        : ListEmptyComponent,
    ),
}));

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
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.pl;
const g = t.guard;
const settings: CancellationGuard = {
  enabled: false,
  action: 'approval',
  version: 1,
  maxChanges: 3,
  windowHours: 48,
  maxNoShows: null,
  lateCancelMinutes: null,
};
const clients: GuardedClients = {
  enabled: false,
  action: 'approval',
  currency: 'PLN',
  items: [
    {
      name: 'Anna Test',
      customerId: 'one',
      phone: '',
      email: null,
      reasons: [],
      changes: 0,
      lateCancellations: 0,
      noShows: 0,
      noShowAmountGrosze: 0,
      releasedAt: null,
      rule: 'approval',
    },
  ],
};
const release = fill(g.releaseOne, { name: 'Anna Test' });
const button = (label: string) =>
  [...mounted].find((p) => p.onPress && p.accessibilityLabel === label);
const visible = () =>
  [...mounted]
    .map((p) => p.children)
    .filter((v) => typeof v === 'string')
    .join(' ');
async function press(label: string, twice = false) {
  const control = button(label);
  expect(control).toBeDefined();
  expect(control?.disabled).toBeFalsy();
  await act(async () => {
    control!.onPress!();
    if (twice) control!.onPress!();
  });
}

function setup(role: SalonChoice['role'] = 'staff') {
  const salon: SalonChoice = {
    orgId: 'org',
    orgName: 'Studio',
    locationId: 'loc',
    locationName: 'Studio',
    city: 'Warsaw',
    currency: 'PLN',
    role,
  };
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'guardSettings').mockResolvedValue(settings);
  const list = vi.spyOn(api, 'guardedClients').mockResolvedValue(clients);
  const save = vi.spyOn(api, 'saveGuardSettings').mockRejectedValue(new ApiError(403, 'private'));
  const mount = () =>
    act(async () =>
      root.render(createElement(GuardScreen, { api, salon, t, locale: 'pl', onBack: vi.fn() })),
    );
  return { mount, read, list, save };
}

function expectDenied() {
  expect(visible()).toContain(t.rights.deny);
  expect(visible()).toContain(t.rights.ownerOnly);
  expect(visible()).not.toContain('private');
  expect(visible()).not.toContain('Anna Test');
  for (const label of [release, g.rulesChange, g.turnOn]) expect(button(label)).toBeUndefined();
  expect(button(g.back)).toBeDefined();
  expect(button(t.day.refresh)).toBeDefined();
}

it('keeps a late client list hidden for an unknown role denied settings access', async () => {
  const { mount, read, list } = setup('future-role' as SalonChoice['role']);
  let finish!: (value: GuardedClients) => void;
  list.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  read.mockRejectedValueOnce(new ApiError(403, 'private'));
  await mount();
  expectDenied();
  await act(async () => finish(clients));
  expectDenied();
});

it('restores staff controls only after the retried settings request succeeds', async () => {
  const { mount, read, list } = setup();
  let finish!: (value: CancellationGuard) => void;
  read.mockRejectedValueOnce(new ApiError(403, 'private')).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  list.mockResolvedValue({ ...clients, items: [] });
  await mount();
  expectDenied();
  await press(t.day.refresh, true);
  expect(visible()).toContain(t.loading);
  expect(button(g.rulesChange)).toBeUndefined();
  expect(button(g.turnOn)).toBeUndefined();
  await act(async () => finish(settings));
  expect(button(g.rulesChange)).toBeDefined();
  expect(button(g.turnOn)).toBeDefined();
  expect(visible()).toContain(g.offList);
  expect(visible()).not.toContain(t.rights.deny);
  expect(read).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenCalledTimes(2);
});

it('removes previously visible clients on a denied write and retries reads without replaying the write', async () => {
  const { mount, read, list, save } = setup();
  await mount();
  expect(button(release)).toBeDefined();
  await press(g.turnOn, true);
  expectDenied();
  await press(t.day.refresh);
  expect(read).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledTimes(1);
  expect(button(release)).toBeDefined();
  expect(button(g.turnOn)).toBeDefined();
  expect(visible()).not.toContain(g.turnedOn);
});

it('retries only failed settings and clears the alert without dropping the client list', async () => {
  const { mount, read, list } = setup();
  read.mockRejectedValueOnce(new ApiError(503, 'private'));
  await mount();
  expect([...mounted].some((p) => p.role === 'alert' && p.children === t.error.generic)).toBe(true);
  expect(visible()).not.toContain(t.rights.deny);
  expect(button(release)).toBeDefined();
  await press(t.day.refresh, true);
  expect(read).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenCalledTimes(1);
  expect(button(g.rulesChange)).toBeDefined();
  expect(button(release)).toBeDefined();
  expect(button(t.day.refresh)).toBeUndefined();
  expect(visible()).not.toContain(t.error.generic);
});

it('ignores a late denial after leaving and reopening the same staff salon', async () => {
  const { mount, read } = setup();
  let deny!: (error: ApiError) => void;
  read.mockReturnValueOnce(
    new Promise((_, reject) => {
      deny = reject;
    }),
  );
  await mount();
  const signal = read.mock.calls[0]?.[2];
  await act(async () => root.render(null));
  expect(signal?.aborted).toBe(true);
  await mount();
  await act(async () => deny(new ApiError(403, 'private')));
  expect(button(g.rulesChange)).toBeDefined();
  expect(button(release)).toBeDefined();
  expect(visible()).not.toContain(t.rights.deny);
});

it('discards the first client list when a late settings denial precedes a new grant', async () => {
  const { mount, read, list } = setup();
  let deny!: (error: ApiError) => void;
  read.mockReturnValueOnce(
    new Promise((_, reject) => {
      deny = reject;
    }),
  );
  list.mockResolvedValueOnce(clients).mockResolvedValue({ ...clients, items: [] });
  await mount();
  await act(async () => deny(new ApiError(403, 'private')));
  expectDenied();
  await press(t.day.refresh);
  expect(list).toHaveBeenCalledTimes(2);
  expect(button(release)).toBeUndefined();
  expect(visible()).toContain(g.offList);
  expect(button(g.rulesChange)).toBeDefined();
});
