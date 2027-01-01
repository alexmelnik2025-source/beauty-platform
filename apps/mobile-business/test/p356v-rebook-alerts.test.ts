import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { RebookOfferSection } from '../src/screens/RebookOfferSection';
import { StaffAlertSettingsSection } from '../src/screens/StaffAlertSettingsSection';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';

type Control = {
  style?: { flex?: number; minWidth?: number };
  allowFontScaling?: boolean;
  nativeID?: string;
  'aria-describedby'?: string;
  accessibilityRole?: string;
  accessibilityState?: object;
  role?: string;
  accessibilityLiveRegion?: string;
  numberOfLines?: number;
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => Promise<void>;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Pressable: control,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: control,
  Text: control,
  ActivityIndicator: () => null,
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

const t = DICTIONARIES.ru;
const words = alertSettingsWords.ru;
const offer = t.visit.rebookOffer;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner' as const,
  currency: 'PLN',
  city: '',
  locationName: 'Salon',
  orgName: 'Org',
};
const controlFor = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
const textFor = (value: string) => [...controls].find((c) => c.children === value);
async function press(label: string) {
  const button = controlFor(label);
  expect(button?.onPress).toBeDefined();
  await act(async () => {
    await button!.onPress!();
  });
}

function expectScalable(value: string) {
  const label = textFor(value);
  expect(label).toBeDefined();
  expect(label?.numberOfLines).toBeUndefined();
  expect(label?.allowFontScaling).not.toBe(false);
}

function setup(enabled: boolean) {
  let settings = {
    version: 0,
    noShowRebookOffer: enabled,
    awaitingApprovalHours: 1,
    tillDifferenceGrosze: 0,
  };
  const getStaffAlertSettings = vi.fn(async () => settings);
  const saveStaffAlertSettings = vi.fn(
    async (_org: string, _loc: string, patch: { noShowRebookOffer: boolean }) => {
      settings = { ...settings, ...patch, version: settings.version + 1 };
      return settings;
    },
  );
  const rebookOffer = vi.fn(
    async (): Promise<{ enabled: boolean; available: boolean; sentAt: string | null }> => ({
      enabled: settings.noShowRebookOffer,
      available: true,
      sentAt: null,
    }),
  );
  const sendRebookOffer = vi.fn();
  const api = {
    getStaffAlertSettings,
    saveStaffAlertSettings,
    rebookOffer,
    sendRebookOffer,
  } as unknown as BusinessApi;
  return {
    getStaffAlertSettings,
    saveStaffAlertSettings,
    rebookOffer,
    sendRebookOffer,
    async alerts() {
      await act(async () =>
        root.render(createElement(StaffAlertSettingsSection, { api, salon, t, locale: 'ru' })),
      );
      await press(words.title);
    },
    async visit(id: string) {
      await act(async () =>
        root.render(
          createElement(RebookOfferSection, {
            api,
            t,
            orgId: salon.orgId,
            locationId: salon.locationId,
            id,
          }),
        ),
      );
    },
  };
}

it('enables offers after a failed save and retry, then disables them for the next visit', async () => {
  const flow = setup(false);
  await flow.visit('first');
  expect(controlFor(offer.send)).toBeUndefined();
  expect(textFor(offer.hint)).toBeUndefined();
  await flow.alerts();
  const toggle = words.noShowRebookOffer;
  expect(controlFor(toggle)?.accessibilityState).toMatchObject({ checked: false });
  expect(controlFor(toggle)?.['aria-describedby']).toBe('rebook-offer-hint');
  expect(textFor(words.noShowRebookOfferHint)?.nativeID).toBe('rebook-offer-hint');
  expect(textFor(toggle)?.style).toMatchObject({ flex: 1, minWidth: 0 });
  expectScalable(toggle);
  expectScalable(words.noShowRebookOfferHint);
  await press(toggle);
  flow.saveStaffAlertSettings.mockRejectedValueOnce(new Error('offline'));
  await press(words.save);
  expect(textFor(words.saved)).toBeUndefined();
  expect(controlFor(toggle)?.accessibilityState).toMatchObject({ checked: true });
  expectScalable(t.retry);
  await press(t.retry);
  expect(flow.saveStaffAlertSettings.mock.calls).toEqual([
    ['org', 'loc', { version: 0, noShowRebookOffer: true }],
    ['org', 'loc', { version: 0, noShowRebookOffer: true }],
  ]);
  expect(textFor(words.saved)?.role).toBe('status');
  await flow.visit('first');
  expectScalable(offer.send);
  expectScalable(offer.hint);
  await flow.alerts();
  expect(controlFor(toggle)?.accessibilityState).toMatchObject({ checked: true });
  await press(toggle);
  await press(words.save);
  expect(flow.saveStaffAlertSettings).toHaveBeenLastCalledWith('org', 'loc', {
    version: 1,
    noShowRebookOffer: false,
  });
  await flow.visit('next');
  expect(flow.rebookOffer).toHaveBeenLastCalledWith('org', 'loc', 'next');
  expect(controlFor(offer.send)).toBeUndefined();
  expect(flow.sendRebookOffer).not.toHaveBeenCalled();
});

it('recovers empty settings and rechecks an empty send receipt after the feature is switched off', async () => {
  const flow = setup(true);
  flow.getStaffAlertSettings.mockResolvedValueOnce(null as never);
  await flow.alerts();
  expect(controlFor(words.noShowRebookOffer)).toBeUndefined();
  expect(controlFor(words.save)).toBeUndefined();
  await press(t.retry);
  expect(controlFor(words.noShowRebookOffer)?.accessibilityState).toMatchObject({ checked: true });
  await flow.visit('missed');
  flow.sendRebookOffer.mockResolvedValueOnce({ sentAt: '' });
  flow.rebookOffer.mockResolvedValueOnce({ enabled: true, available: true, sentAt: '' });
  await press(offer.send);
  expect(textFor(offer.sent)).toBeUndefined();
  expect(controlFor(offer.send)).toBeUndefined();
  flow.rebookOffer.mockResolvedValueOnce({
    enabled: false,
    available: true,
    sentAt: '2026-12-31T12:00:00Z',
  });
  await press(t.retry + ' · ' + offer.send);
  expect(flow.rebookOffer).toHaveBeenCalledTimes(3);
  expect(flow.sendRebookOffer.mock.calls).toEqual([['org', 'loc', 'missed']]);
  expect(textFor(offer.sent)?.role).toBe('status');
  expectScalable(offer.sent);
  expect(controlFor(offer.send)).toBeUndefined();
});
