import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { recentSalonsStore, tokenStore } from '../src/storage';

const secure = vi.hoisted(() => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock('expo-secure-store', () => secure);
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
afterEach(() => vi.resetAllMocks());

it('reports a failed native session deletion and retries it after the server logged out', async () => {
  let token: string | null = 'test-session';
  secure.getItemAsync.mockImplementation(async () => token);
  const failure = new Error('Keychain unavailable');
  secure.deleteItemAsync.mockRejectedValueOnce(failure).mockImplementationOnce(async () => {
    token = null;
  });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ id: 'client' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const api = new ClientApi('https://api.test', tokenStore, fetch);
  await api.restore();
  await expect(api.signOut()).rejects.toBe(failure);
  expect(await tokenStore.get()).toBe('test-session');
  await api.signOut();
  await expect(new ClientApi('https://api.test', tokenStore, fetch).restore()).resolves.toBeNull();
  expect(secure.deleteItemAsync.mock.calls).toEqual([
    ['beauty.client.session'],
    ['beauty.client.session'],
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([true, false])(
  'keeps a later clear after a slow native history write (failure: %s)',
  async (fail) => {
    let finish!: () => void;
    let stored = '[]';
    secure.getItemAsync.mockImplementation(async () => stored);
    secure.setItemAsync
      .mockImplementationOnce(async (_key, value: string) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        if (fail) throw new Error('Storage unavailable');
        stored = value;
      })
      .mockImplementation(async (_key, value: string) => {
        stored = value;
      });
    const save = recentSalonsStore.set([{ slug: 'studio', name: 'Studio' }]);
    const clear = recentSalonsStore.set([]);
    await Promise.resolve();
    expect(secure.setItemAsync).toHaveBeenCalledTimes(1);
    finish();
    await Promise.all([save, clear]);
    expect(await recentSalonsStore.get()).toEqual([]);
    expect(secure.setItemAsync).toHaveBeenCalledTimes(2);
  },
);
