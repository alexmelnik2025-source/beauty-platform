import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessNetwork, OfflineError, screenRead, watchConnection } from '../src/network';
import { OfflineBanner } from '../src/OfflineBanner';
import { DICTIONARIES } from '../src/i18n';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reloads each screen once when parallel reads fail and Retry overlaps reconnect', async () => {
  const network = new BusinessNetwork();
  const reload = vi.fn();
  const other = vi.fn();
  const { signal } = screenRead(reload);
  const fail = async () => {
    throw new TypeError();
  };
  await expect(network.send(fail, true, signal, '/clients')).rejects.toBeInstanceOf(OfflineError);
  await expect(network.send(fail, true, signal, '/services')).rejects.toBeInstanceOf(OfflineError);
  await expect(network.send(fail, true, screenRead(other).signal, '/staff')).rejects.toBeInstanceOf(
    OfflineError,
  );
  const retry = network.snapshot()!.retry!;
  retry();
  network.reconnect();
  retry();
  await Promise.resolve();
  expect(other).toHaveBeenCalledTimes(1);
  expect(reload).toHaveBeenCalledTimes(1);
  await network.send(async () => [], true, undefined, '/clients');
  expect(network.snapshot()).toBeNull();
});

it('does not offer a late failure on the next screen', async () => {
  const network = new BusinessNetwork();
  const leave = network.enterScreen('A');
  const pending = Promise.withResolvers<string>();
  const reload = vi.fn();
  const result = network.send(() => pending.promise, true, screenRead(reload).signal);
  leave();
  network.enterScreen('B');
  pending.reject(new TypeError());
  await expect(result).rejects.toBeInstanceOf(OfflineError);
  expect(network.snapshot()).toBeNull();
  network.reconnect();
  expect(reload).not.toHaveBeenCalled();
});

it('ignores a successful probe arriving after its timeout and waits for a fresh one', async () => {
  vi.useFakeTimers();
  const late = Promise.withResolvers<Response>();
  const probe = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(late.promise)
    .mockResolvedValue(new Response());
  vi.stubGlobal('fetch', probe);
  const retry = vi.fn();
  const stop = watchConnection('', retry);
  await vi.advanceTimersByTimeAsync(11000);
  expect(probe.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  late.resolve(new Response());
  await vi.advanceTimersByTimeAsync(5999);
  expect(retry).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(retry).toHaveBeenCalledTimes(1);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(Object.values(DICTIONARIES))(
  'exposes an alert and a named, busy retry button ($offline.retry)',
  (t) => {
    vi.stubGlobal('__DEV__', false);
    const render = (notice: ReturnType<BusinessNetwork['snapshot']>) =>
      renderToStaticMarkup(createElement(OfflineBanner, { t, notice }));
    expect(render(null)).toBe('');
    expect(render({})).not.toContain('role="button"');
    const ready = render({ retry: vi.fn() });
    expect(ready).toContain('role="alert"');
    expect(ready).toContain(t.offline.title);
    expect(ready).toContain('role="button"');
    expect(ready).toContain(`aria-label="${t.offline.retry}"`);
    expect(ready).not.toContain('aria-disabled="true"');
    const busy = render({ retrying: true });
    expect(busy).toContain('aria-busy="true"');
    expect(busy).toContain('aria-disabled="true"');
  },
);
