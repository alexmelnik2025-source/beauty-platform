import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SaleCredit } from '../src/screens/OrderSheet';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = { children?: ReactNode; accessibilityLabel?: string; onPress?: () => unknown };
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Pressable: control,
  Modal: control,
  KeyboardAvoidingView: control,
  ScrollView: control,
  View: control,
  Text: () => null,
}));
vi.mock('../src/screens/HistoryScreen', () => ({
  withNetworkTimeout: (request: Promise<unknown>) => request,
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
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const t = DICTIONARIES.en;
const o = t.businessMenu.orders;
const anna = { staffId: 'a', displayName: 'Anna', active: true, productCommissionPercent: 10 };
const salon = { orgId: 'org', locationId: 'loc', role: 'owner' } as SalonChoice;
function find(label: string) {
  return [...controls].find((c) => c.accessibilityLabel === label);
}
async function press(label: string) {
  const button = find(label);
  expect(button, label).toBeDefined();
  await act(async () => {
    await button!.onPress!();
  });
}
function sheet(commissions: () => Promise<unknown>, onSelect: (id: string | null) => void) {
  return createElement(SaleCredit, {
    api: { commissions } as unknown as BusinessApi,
    salon,
    t,
    busy: false,
    credit: { saleStaffId: null },
    onSelect,
  });
}
const edit = o.sale + ' · ' + o.withoutStaff;
it.each([
  {},
  { staff: [null] },
  { staff: [{ ...anna, staffId: undefined }] },
  { staff: [{ ...anna, displayName: ' ' }] },
  { staff: [{ ...anna, productCommissionPercent: undefined }] },
])('allows retry after an incomplete staff response (%#)', async (reply) => {
  const commissions = vi
    .fn()
    .mockResolvedValueOnce(reply)
    .mockResolvedValue({ staff: [anna] });
  const select = vi.fn();
  act(() => root.render(sheet(commissions, select)));
  await press(edit);
  expect(find(o.tabDone)).toBeUndefined();
  await press(t.retry);
  await press('Anna');
  await press(o.tabDone);
  expect(select).toHaveBeenCalledWith('a');
});

it('removes previous staff choices when reloading fails', async () => {
  const select = vi.fn();
  act(() => root.render(sheet(async () => ({ staff: [anna] }), select)));
  await press(edit);
  await press('Anna');
  await act(async () =>
    root.render(
      sheet(async () => {
        throw new Error('offline');
      }, select),
    ),
  );
  expect(find(t.retry)).toBeDefined();
  expect(find('Anna')).toBeUndefined();
  expect(find(o.tabDone)).toBeUndefined();
});
