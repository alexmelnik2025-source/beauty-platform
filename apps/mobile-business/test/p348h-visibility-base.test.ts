import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type Product } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { BaseStatusCard, statusCache } from '../src/screens/BaseStatusCard';
import { ProductVisibility } from '../src/screens/ProductVisibility';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { simpleShopWords } from '../src/screens/simpleShopWords';

type Control = {
  accessibilityLabel?: string;
  accessibilityRole?: string;
  label?: string;
  a11yLabel?: string;
  role?: string;
  children?: ReactNode;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  nativeID?: string;
  'aria-describedby'?: string;
  value?: boolean;
  disabled?: boolean;
  onValueChange?: (value: boolean) => void;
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
  return null;
}
function Container({ children }: Control) {
  return children;
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: Container,
  Switch: ControlStub,
  Text: ControlStub,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Pressable: ControlStub,
  Button: ControlStub,
  Card: Container,
  ErrorText: ControlStub,
}));
vi.mock('../src/screens/ShopStockPanel', () => ({ ShopStockPanel: () => null }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const salon = { orgId: 'org', locationId: 'loc' } as SalonChoice;
const t = DICTIONARIES.en;
const words = simpleShopWords.en;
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
function pendingReply() {
  let finish!: (value: unknown) => void;
  const promise = new Promise((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

const hidden = { inSalonShop: false, inMarketplace: false };
const saved = { id: 'p', ...hidden };
async function showVisibility(updateProduct: ReturnType<typeof vi.fn>) {
  const onReload = vi.fn(async () => {});
  await act(async () =>
    root.render(
      createElement(ProductVisibility, {
        api: { updateProduct } as unknown as BusinessApi,
        salon,
        t,
        locale: 'en',
        more: false,
        catalogReady: true,
        product: {
          id: 'p',
          catalogProductId: 'card',
          inSalonShop: true,
          inMarketplace: true,
        } as Product,
        children: null,
        onReload,
      }),
    ),
  );
  return onReload;
}

it.each([
  null,
  { id: 'p', inSalonShop: false },
  { ...saved, id: 'other' },
  { ...saved, inMarketplace: true },
])(
  'requires confirmation of both listings for the same product before reloading (%#)',
  async (reply) => {
    const update = vi.fn().mockResolvedValueOnce(reply).mockResolvedValueOnce(saved);
    const reload = await showVisibility(update);
    await act(async () => control(words.salon).onValueChange!(false));
    expect(reload).not.toHaveBeenCalled();
    expect(messages()).toContain(t.error.generic);
    for (const label of [words.salon, words.market]) {
      expect(control(label)).toMatchObject({ value: true, disabled: false });
    }
    await act(async () => control(words.salon).onValueChange!(false));
    expect(update.mock.calls).toEqual([
      ['org', 'loc', 'p', hidden],
      ['org', 'loc', 'p', hidden],
    ]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(messages()).toContain(t.salon.saved);
    expect(messages()).not.toContain(t.error.generic);
  },
);

it('locks both switches before the next render and permits a single retry after going offline', async () => {
  const request = pendingReply();
  const update = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValueOnce(saved);
  const reload = await showVisibility(update);
  const toggle = () => {
    control(words.salon).onValueChange!(false);
    control(words.market).onValueChange!(false);
  };
  act(toggle);
  expect(update).toHaveBeenCalledTimes(1);
  for (const label of [words.salon, words.market]) {
    expect(control(label).disabled).toBe(true);
    const caption = [...mounted].find((c) => c.children === label);
    expect(caption).toBeDefined();
    expect(caption?.numberOfLines).toBeUndefined();
    expect(caption?.allowFontScaling).not.toBe(false);
  }
  await act(async () => request.finish(Promise.reject(new OfflineError())));
  expect(messages()).toContain(t.error.network);
  expect(reload).not.toHaveBeenCalled();
  expect(control(words.salon).disabled).toBe(false);
  await act(async () => toggle());
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenLastCalledWith('org', 'loc', 'p', hidden);
  expect(reload).toHaveBeenCalledTimes(1);
});

it('does not refresh the shop for a write confirmed after leaving', async () => {
  const request = pendingReply();
  const update = vi.fn().mockReturnValue(request.promise);
  const reload = await showVisibility(update);
  act(() => control(words.salon).onValueChange!(false));
  expect(update).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  await act(async () => request.finish(saved));
  expect(reload).not.toHaveBeenCalled();
});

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

it('retries an incomplete status and describes a disconnected source without offering sync', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce({ connected: true })
    .mockResolvedValueOnce({ connected: false });
  const { onReady } = await showBase(read);
  expect(onReady.mock.calls).toEqual([[false]]);
  expect(messages()).toContain(t.error.network);
  await press(t.day.refresh + ': ' + base.title);
  expect(read).toHaveBeenCalledTimes(2);
  expect(onReady.mock.calls).toEqual([[false], [false]]);
  expect(messages()).not.toContain(t.error.network);
  expect(control(base.title)).toMatchObject({ accessibilityRole: 'radio', disabled: true });
  const summary = [...mounted].find((c) => c.children === base.off);
  expect(summary?.nativeID).toBeTruthy();
  expect([...mounted].find((c) => c.role === 'heading')?.['aria-describedby']).toBe(
    summary?.nativeID,
  );
  expect(summary?.numberOfLines).toBeUndefined();
  expect([...mounted].some((c) => c.label === base.syncNow)).toBe(false);
});

it('reports unreachable Base and refreshes the status only after a successful retry', async () => {
  const read = vi.fn().mockResolvedValue(connected);
  const sync = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(503, 'Base', 'BASE_UNREACHABLE'))
    .mockResolvedValueOnce({ checked: 2, changed: 1, missing: 0, errorCode: null });
  const { onReady, onSynced } = await showBase(read, sync);
  expect(onReady).toHaveBeenCalledWith(true);
  await press(t.navigation.more + ': ' + base.title);
  await press(base.syncNow);
  expect(messages()).toContain(base.errors.unreachable);
  expect(onSynced).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(1);
  await press(base.syncNow);
  expect(sync.mock.calls).toEqual([
    ['org', 'loc'],
    ['org', 'loc'],
  ]);
  expect(onSynced).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(messages()).not.toContain(base.errors.unreachable);
  expect([...mounted].find((c) => c.role === 'status')?.children).toBeTruthy();
});

it('ignores a Base connection result after leaving', async () => {
  const request = pendingReply();
  const read = vi.fn().mockReturnValue(request.promise);
  const { onReady } = await showBase(read);
  expect(read).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  await act(async () => request.finish(connected));
  expect(onReady).not.toHaveBeenCalled();
});
