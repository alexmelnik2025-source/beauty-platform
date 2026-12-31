import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type OpenVisits } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenVisitsScreen } from '../src/screens/OpenVisitsScreen';
import { SettleStrip, SettleWindow } from '../src/screens/SettleWindow';
import { useOpenVisits } from '../src/screens/useOpenVisits';

type Control = {
  children?: ReactNode;
  role?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: string;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  onPress?: () => Promise<void>;
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Keyboard: { dismiss: jest.fn() },
  ScrollView: MockControl,
  View: MockControl,
  Text: MockControl,
  Pressable: MockControl,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));

const t = DICTIONARIES.ru;
const button = (label: string) =>
  [...mounted].find((c) => c.accessibilityRole === 'button' && c.accessibilityLabel === label);
const text = (value: string) => [...mounted].find((c) => c.children === value);
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('announces zero visits only after retry confirms an incomplete first response', async () => {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'salon',
    locationName: 'Salon',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner',
  } as const;
  const retry = Promise.withResolvers<OpenVisits>();
  const read = jest
    .spyOn(api, 'openVisits')
    .mockResolvedValueOnce({ total: 0, visits: [] } as unknown as OpenVisits)
    .mockReturnValueOnce(retry.promise);
  function Screen() {
    return h(OpenVisitsScreen, {
      state: useOpenVisits(api, salon),
      t,
      locale: 'ru',
      showStaff: true,
      offset: { current: 0 },
      onVisit: jest.fn(),
      onBack: jest.fn(),
    });
  }
  const w = t.notifications.openVisits;
  const label = `${t.retry}: ${w.title}`;
  await act(async () => root.render(h(Screen)));
  expect(text(w.loadError)).toBeDefined();
  expect(text(w.empty)).toBeUndefined();
  const press = button(label)!.onPress!;
  act(() => {
    void press();
    void press();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(text(w.empty)).toBeUndefined();
  expect([...mounted]).toContainEqual(
    expect.objectContaining({
      accessibilityRole: 'progressbar',
      accessibilityLabel: t.loading,
    }),
  );
  await act(async () => retry.resolve({ total: 0, days: [], visits: [] }));
  expect(button(label)).toBeUndefined();
  expect(text(w.loadError)).toBeUndefined();
  const status = text(w.empty);
  expect(status).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  expect(status?.numberOfLines).toBeUndefined();
  expect(status?.allowFontScaling).not.toBe(false);
});

const settle = {
  date: '2026-12-31',
  staffId: 'staff',
  required: true,
  missing: 0,
  missingGrosze: 2500,
};

it('allows retry after a failed final review without showing a stale amount or closing the window', async () => {
  const failure = new Error('Review failed');
  const onSettle = jest
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce(undefined);
  const onClose = jest.fn();
  act(() =>
    root.render(
      h(SettleWindow, {
        settle,
        today: settle.date,
        currency: 'PLN',
        locale: 'ru',
        t,
        onSettle,
        onClose,
        onSignOut: jest.fn(),
      }),
    ),
  );
  expect(text(t.reminder.review)).toBeDefined();
  expect(text(t.reminder.sum)).toBeUndefined();
  expect(text(t.accounting.missing)).toBeUndefined();
  await expect(button(t.accounting.finish)!.onPress!()).rejects.toBe(failure);
  expect(button(t.reminder.later)).toBeUndefined();
  expect(button(t.visit.close)).toBeUndefined();
  await button(t.accounting.finish)!.onPress!();
  expect(onSettle).toHaveBeenCalledTimes(2);
  expect(onClose).not.toHaveBeenCalled();
});

it('keeps the new strip locked when an earlier opening finishes after leaving', async () => {
  const old = Promise.withResolvers<void>();
  const current = Promise.withResolvers<void>();
  const onSettle = jest
    .fn<() => Promise<void>>()
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(current.promise)
    .mockResolvedValueOnce(undefined);
  const show = () =>
    act(() =>
      root.render(
        h(SettleStrip, {
          settle: { ...settle, required: false, missing: 1 },
          t,
          onSettle,
        }),
      ),
    );
  const press = () => button(t.reminder.settle)!.onPress!();
  show();
  const first = press();
  act(() => root.render(null));
  show();
  const second = press();
  old.resolve();
  await first;
  await press();
  expect(onSettle).toHaveBeenCalledTimes(2);
  current.reject(new Error('Opening failed'));
  await expect(second).rejects.toThrow('Opening failed');
  await press();
  expect(onSettle).toHaveBeenCalledTimes(3);
});
