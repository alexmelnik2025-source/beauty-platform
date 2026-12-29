import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NotificationResponse } from 'expo-notifications';
import { ClientApi, type ClientAppointment } from '../src/api';
import { useClientPush } from '../src/push';
import { visitDue } from '../src/visitDue';

const native = vi.hoisted(() => ({
  alert: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  listen: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Alert: { alert: native.alert } }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: native.getItemAsync,
  setItemAsync: native.setItemAsync,
}));
vi.mock('expo-notifications', () => ({
  setNotificationHandler: vi.fn(),
  addNotificationResponseReceivedListener: native.listen,
  getLastNotificationResponse: () => null,
  clearLastNotificationResponse: vi.fn(),
  getPermissionsAsync: async () => ({ granted: false, canAskAgain: true }),
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
function createTestRoot() {
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
}
let root: ReturnType<typeof createTestRoot>;
const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
const open = vi.fn();
let tap: (response: NotificationResponse) => void;

function Client({ person }: { person: string | null }) {
  useClientPush(api, person, 'pl', open, vi.fn());
  return null;
}
async function render(person: string | null) {
  await act(async () => {
    root.render(createElement(Client, { person }));
  });
  await vi.dynamicImportSettled();
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createTestRoot();
  native.listen.mockImplementation((listener) => {
    tap = listener;
    return { remove: vi.fn() };
  });
  native.getItemAsync.mockResolvedValue(null);
  native.setItemAsync.mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('does not lose the only permission prompt when signing out during storage I/O', async () => {
  const write = Promise.withResolvers<void>();
  let stored: string | null = null;
  native.getItemAsync.mockImplementation(async () => stored);
  native.setItemAsync.mockImplementation(async (_, value) => {
    await write.promise;
    stored = value;
  });
  await render('client');
  expect(native.setItemAsync).toHaveBeenCalledOnce();
  await render(null);
  write.resolve();
  await render('client');
  expect(native.alert).toHaveBeenCalledOnce();
});

it('does not repeat a displayed prompt on quick re-login while the flag is still being saved', async () => {
  const write = Promise.withResolvers<void>();
  native.setItemAsync.mockReturnValue(write.promise);
  await render('client');
  await render(null);
  await render('client');
  write.resolve();
  await write.promise;
  expect(native.setItemAsync).toHaveBeenCalledOnce();
  expect(native.alert).toHaveBeenCalledOnce();
});

it('ignores a replay of an earlier tap across midnight but accepts a new notification for that visit', async () => {
  native.getItemAsync.mockResolvedValue('1');
  await render('client');
  function response(identifier: string, appointmentId: string, date: string) {
    return {
      actionIdentifier: 'default',
      notification: {
        date: Date.parse(date),
        request: {
          identifier,
          trigger: { type: 'push' },
          content: {
            title: null,
            subtitle: null,
            body: null,
            categoryIdentifier: null,
            threadIdentifier: 'visits',
            sound: null,
            data: { appointmentId },
          },
        },
      },
    } satisfies NotificationResponse;
  }
  const first = response('a', 'old', '2026-12-31T23:59:59+01:00');
  tap(first);
  tap(response('b', 'current', '2027-01-01T00:00:00+01:00'));
  tap(first);
  tap(response('c', 'old', '2027-01-01T00:01:00+01:00'));
  expect(open.mock.calls).toEqual([['old'], ['current'], ['old']]);
});

it('keeps a numeric total for a partial visit without a discount field', () => {
  const visit = { service: { priceGrosze: 10000 }, reservedBonusGrosze: 500 } as ClientAppointment;
  expect(visitDue(visit, 2000)).toBe(11500);
});
