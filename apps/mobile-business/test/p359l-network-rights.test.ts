import { expect, it, vi } from 'vitest';
import { ApiError, type MemberList } from '../src/api';
import { BusinessNetwork, OfflineError, readTimeout, screenRead } from '../src/network';
import { levelOf, specialistsWithAccess } from '../src/rights';

it.each([
  { status: 401, resource: '/members', refreshes: 0 },
  { status: 403, resource: '/members', refreshes: 1 },
  { status: 403, resource: '/permissions', refreshes: 0 },
])('ends the offline retry on $status from $resource', async ({ status, resource, refreshes }) => {
  const network = new BusinessNetwork();
  const refresh = vi.fn();
  network.access = { resource: '/permissions', refresh };
  const denial = new ApiError(status, 'Access denied');
  const read = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockRejectedValue(denial);

  const result = network.send(read, true, undefined, resource);
  await Promise.resolve();
  expect(network.snapshot()?.retry).toBeTypeOf('function');
  expect(refresh).not.toHaveBeenCalled();
  network.reconnect();
  await expect(result).rejects.toBe(denial);
  expect(network.snapshot()).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(refreshes);
  expect(read).toHaveBeenCalledTimes(2);
});

it('ignores a late 403 after cancelling a timed-out screen while another screen is offline', async () => {
  const network = new BusinessNetwork();
  const refresh = vi.fn();
  network.access = { resource: '/permissions', refresh };
  const reload = vi.fn();
  const screen = screenRead(reload);
  const pending = Promise.withResolvers<never>();
  const result = network.send(() => pending.promise, true, screen.signal, '/members');
  expect(readTimeout(screen.signal)).toBeInstanceOf(OfflineError);

  const retryClients = vi.fn();
  await expect(
    network.send(
      () => Promise.reject(new TypeError('offline')),
      true,
      screenRead(retryClients).signal,
      '/clients',
    ),
  ).rejects.toBeInstanceOf(OfflineError);
  screen.abort();
  const denial = new ApiError(403, 'Forbidden');
  pending.reject(denial);
  await expect(result).rejects.toBe(denial);
  expect(refresh).not.toHaveBeenCalled();
  network.reconnect();
  await Promise.resolve();
  expect(reload).not.toHaveBeenCalled();
  expect(retryClients).toHaveBeenCalledTimes(1);
});

it('does not seed permissions from a cancelled read when the transport still returns data', async () => {
  const network = new BusinessNetwork();
  network.access = { resource: '/permissions', refresh: vi.fn() };
  const controller = new AbortController();
  const pending = Promise.withResolvers<{ me: { role: string } }>();
  const result = network.send(() => pending.promise, true, controller.signal, '/permissions');
  controller.abort();
  pending.resolve({ me: { role: 'owner' } });
  await result;
  expect(network.access.initial).toBeUndefined();

  const current = { role: 'staff' };
  await network.send(async () => ({ me: current }), true, undefined, '/permissions');
  expect(network.access.initial).toEqual(current);
});

it('limits the legacy specialist fallback to staff with a missing level', () => {
  const legacy = {
    role: 'staff',
    status: 'active',
    locationIds: ['salon'],
    user: { name: 'Anna' },
    overrides: { manageSettings: true },
  } as MemberList[number];
  const unknownRole = { ...legacy, role: 'contractor' } as unknown as MemberList[number];
  const unknownLevel = { ...legacy, access: 'contractor' } as unknown as MemberList[number];

  const editable = specialistsWithAccess([unknownRole, legacy, unknownLevel], 'salon');
  expect(editable).toEqual([legacy]);
  expect(editable.map(levelOf)).toEqual(['specialist']);
});
