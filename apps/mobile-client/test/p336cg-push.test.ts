import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { useClientPush } from '../src/push';

const expo = vi.hoisted(() => ({
  setNotificationHandler: vi.fn(),
  addNotificationResponseReceivedListener: vi.fn(),
  getLastNotificationResponse: vi.fn(),
  clearLastNotificationResponse: vi.fn(),
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  getExpoPushTokenAsync: vi.fn(),
}));
const alert = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Alert: { alert } }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}));
vi.mock('expo-notifications', () => expo);

const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
const register = vi.spyOn(api, 'registerPushDevice');
const bonus = vi.fn();
const remove = vi.fn();
let tap: (response: unknown) => void;

function Client({ person }: { person: string | null }) {
  useClientPush(api, person, 'pl', vi.fn(), vi.fn(), bonus);
  return null;
}
async function render(person: string | null) {
  await act(async () => root.render(createElement(Client, { person })));
  await act(async () => vi.dynamicImportSettled());
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  register.mockResolvedValue(undefined);
  expo.addNotificationResponseReceivedListener.mockImplementation((listener) => {
    tap = listener;
    return { remove };
  });
  expo.getPermissionsAsync.mockResolvedValue({ granted: true });
  expo.getExpoPushTokenAsync.mockResolvedValue({ data: 'device' });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('respects Later across a new session and still opens a birthday gift once', async () => {
  expo.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  alert.mockImplementation((_, __, buttons) => buttons[0].onPress());
  await render('a');
  await render(null);
  await render('a');
  expect(alert).toHaveBeenCalledOnce();
  expect(expo.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(expo.getExpoPushTokenAsync).not.toHaveBeenCalled();
  const gift = {
    notification: {
      request: {
        identifier: 'gift',
        content: { data: { type: 'birthday_gift', organizationId: ' salon ' } },
      },
    },
  };
  tap(gift);
  tap(gift);
  expect(bonus).toHaveBeenCalledExactlyOnceWith('salon');
});

it('keeps registration and the listener working after an incomplete saved response', async () => {
  expo.getLastNotificationResponse.mockReturnValue({ notification: {} });
  await render('a');
  expect(register).toHaveBeenCalledExactlyOnceWith('device', 'ios', 'pl');
  tap({ notification: { request: { identifier: 'one' } } });
  tap({
    notification: { request: { identifier: 'one', content: { data: { type: 'birthday_gift' } } } },
  });
  expect(bonus).toHaveBeenCalledExactlyOnceWith('');
});

it.each([{}, { data: '  ' }, { data: 42 }])(
  'skips invalid token %j and retries on sign-in',
  async (response) => {
    expo.getExpoPushTokenAsync.mockResolvedValueOnce(response);
    await render('a');
    expect(register).not.toHaveBeenCalled();
    await render(null);
    await render('a');
    expect(register).toHaveBeenCalledExactlyOnceWith('device', 'ios', 'pl');
  },
);

it('ignores a late token and old taps after logout, then recovers after a failed write', async () => {
  const pending = Promise.withResolvers<{ data: string }>();
  expo.getExpoPushTokenAsync.mockReturnValueOnce(pending.promise);
  await render('a');
  expect(expo.getExpoPushTokenAsync).toHaveBeenCalledOnce();
  const oldTap = tap;
  await render(null);
  expect(remove).toHaveBeenCalledOnce();
  oldTap({
    notification: { request: { identifier: 'old', content: { data: { type: 'birthday_gift' } } } },
  });
  expect(bonus).not.toHaveBeenCalled();
  register.mockRejectedValueOnce(new Error('offline'));
  await render('b');
  await act(async () => pending.resolve({ data: 'stale' }));
  await render(null);
  await render('b');
  expect(register.mock.calls).toEqual([
    ['device', 'ios', 'pl'],
    ['device', 'ios', 'pl'],
  ]);
});
