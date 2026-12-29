import { afterEach, expect, it, vi } from 'vitest';
import { BusinessNetwork, OfflineError, readTimeout, screenRead } from '../src/network';

const { platform, secure } = vi.hoisted(() => ({
  platform: { OS: 'web' },
  secure: { getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() },
}));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-secure-store', () => secure);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.resetModules();
});

it('ignores a late disconnect after timeout while another read is retrying', async () => {
  const network = new BusinessNetwork();
  const stalled = Promise.withResolvers<void>();
  const controller = screenRead(vi.fn());
  const first = network.send(() => stalled.promise, true, controller.signal, '/first');
  expect(readTimeout(controller.signal)).toBeInstanceOf(OfflineError);
  const resumed = Promise.withResolvers<string>();
  const read = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError())
    .mockReturnValue(resumed.promise);
  const second = network.send(read, true, undefined, '/second');
  await Promise.resolve();
  network.reconnect();
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(2);
  stalled.reject(new TypeError());
  await expect(first).rejects.toBeInstanceOf(OfflineError);
  resumed.resolve('ok');
  await expect(second).resolves.toBe('ok');
  expect(network.snapshot()).toBeNull();
});

it('does not restart a disconnected read if navigation cancels it just after reconnect', async () => {
  const network = new BusinessNetwork();
  const controller = new AbortController();
  const read = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue('stale');
  const result = network.send(read, true, controller.signal);
  await Promise.resolve();
  network.reconnect();
  controller.abort();
  await expect(result).rejects.toBe(controller.signal.reason);
  expect(read).toHaveBeenCalledTimes(1);
  expect(network.snapshot()).toBeNull();
});

it.each(['web', 'ios'])(
  'keeps the calendar choice for this session after a failed write on %s',
  async (os) => {
    platform.OS = os;
    const fail = () => {
      throw new Error('unavailable');
    };
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: fail, removeItem: fail });
    secure.setItemAsync.mockImplementation(fail);
    secure.deleteItemAsync.mockImplementation(fail);
    const { readOwnCalendar, saveOwnCalendar } = await import('../src/storage');
    await saveOwnCalendar('anna', 'salon', true);
    expect(await readOwnCalendar('anna', 'salon')).toBe(true);
    expect(await readOwnCalendar('anna', 'other')).toBe(false);
    expect(await readOwnCalendar('ola', 'salon')).toBe(false);
    vi.stubGlobal('localStorage', { getItem: () => '1', removeItem: fail });
    secure.getItemAsync.mockResolvedValue('1');
    await saveOwnCalendar('anna', 'salon', false);
    expect(await readOwnCalendar('anna', 'salon')).toBe(false);
  },
);

it('clears the retry notice when a timed-out screen closes during reconnect', async () => {
  const network = new BusinessNetwork();
  const retry = vi.fn();
  const controller = screenRead(retry);
  const stalled = Promise.withResolvers<void>();
  const result = network.send(() => stalled.promise, true, controller.signal);
  readTimeout(controller.signal);
  network.reconnect();
  controller.abort();
  stalled.resolve();
  await result;
  expect(retry).not.toHaveBeenCalled();
  expect(network.snapshot()).toBeNull();
});
