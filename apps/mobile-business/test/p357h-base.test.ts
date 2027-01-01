import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BaseStatusCard, statusCache } from '../src/screens/BaseStatusCard';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  accessibilityLabel?: string;
  accessibilityRole?: string;
  label?: string;
  a11yLabel?: string;
  role?: string;
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
};

const mounted = new Set<Control>();
function ControlStub(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.accessibilityRole === 'button' ? props.children : null;
}
function Container({ children }: Control) {
  return children;
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: Container,
  Text: ControlStub,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Pressable: ControlStub,
  Button: ControlStub,
  ErrorText: ControlStub,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const salon = { orgId: 'org', locationId: 'loc' } as SalonChoice;
const t = DICTIONARIES.pl;
const base = t.shop.base;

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
  statusCache.clear(salon);
  vi.unstubAllGlobals();
});

const messages = () => [...mounted].map((c) => c.children);
function control(label: string) {
  const match = [...mounted].find(
    (c) => (c.a11yLabel ?? c.accessibilityLabel ?? c.label) === label,
  );
  if (!match) throw new Error('Missing control ' + label);
  return match;
}
async function press(label: string) {
  const button = control(label);
  expect(button.disabled).not.toBe(true);
  await act(async () => {
    button.onPress!();
  });
}
const connected = { connected: true, tokenReadable: true, inventoryId: 'inv', importedProducts: 0 };
async function showBase(baseStatus: ReturnType<typeof vi.fn>, syncBase = vi.fn()) {
  const onReady = vi.fn();
  const onSynced = vi.fn();
  await act(async () =>
    root.render(
      createElement(BaseStatusCard, {
        api: { baseStatus, syncBase } as unknown as BusinessApi,
        salon,
        t,
        selected: true,
        connectedLabel: 'Base',
        onReady,
        onSynced,
        onSelect: vi.fn(),
      }),
    ),
  );
  return { onReady, onSynced };
}

const more = t.navigation.more + ': ' + base.title;

it('withdraws sync controls when Base is disconnected during a refresh and rechecks on remount', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(connected)
    .mockResolvedValueOnce({ connected: false })
    .mockResolvedValueOnce(connected);
  const sync = vi.fn().mockResolvedValue({ checked: 1, changed: 1, missing: 0, errorCode: null });
  const { onReady } = await showBase(read, sync);
  await press(more);
  await press(base.syncNow);
  expect(onReady.mock.calls).toEqual([[true], [false]]);
  expect(messages()).toContain(base.off);
  expect(control(base.title).disabled).toBe(true);
  expect([...mounted].some((c) => c.label === base.syncNow || c.role === 'status')).toBe(false);

  act(() => root.render(null));
  const next = await showBase(read, sync);
  expect(read).toHaveBeenCalledTimes(3);
  expect(next.onReady).toHaveBeenCalledWith(true);
  expect(control(base.title).disabled).toBe(false);
  expect(messages()).not.toContain(base.off);
});

it('shows a single warning when sync and refreshed status report the same timeout', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(connected)
    .mockResolvedValueOnce({ ...connected, lastErrorCode: 'TIMEOUT' });
  const sync = vi
    .fn()
    .mockResolvedValue({ checked: 0, changed: 0, missing: 0, errorCode: 'BASE_TIMEOUT' });
  await showBase(read, sync);
  await press(more);
  await press(base.syncNow);
  expect(read).toHaveBeenCalledTimes(2);
  expect(messages().filter((message) => message === base.errors.unreachable)).toHaveLength(1);
  expect([...mounted].find((c) => c.role === 'alert')?.children).toBe(base.errors.unreachable);
  expect([...mounted].some((c) => c.role === 'status')).toBe(false);
  await press(more);
  expect(messages()).toContain(base.errors.unreachable);
});
