import { beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { readLocale, saveLocale, tokenStore } from '../src/storage';

const secure = vi.hoisted(() => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock('expo-secure-store', () => secure);
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

const full = new Error('Could not write to SecureStore');
const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
let stored: Map<string, string>;
let writable: boolean;
let api: BusinessApi;

beforeEach(() => {
  vi.resetAllMocks();
  stored = new Map();
  writable = false;
  secure.getItemAsync.mockImplementation(async (key: string) => stored.get(key) ?? null);
  secure.setItemAsync.mockImplementation(async (key: string, value: string) => {
    if (!writable) throw full;
    stored.set(key, value);
  });
  secure.deleteItemAsync.mockImplementation(async (key: string) => {
    if (!writable) throw full;
    stored.delete(key);
  });
  api = new BusinessApi('https://api.test', tokenStore, fetchFn);
});

const tokens = (n: number) =>
  Response.json({ accessToken: 'access-' + n, refreshToken: 'refresh-' + n, expiresIn: 900 });
const expired = () => Response.json({ error: { message: 'Expired' } }, { status: 401 });
const signIn = () => api.verifyCode({ email: 'anna@example.test' }, '123456', 'pl');
const sentTokens = () =>
  fetchFn.mock.calls
    .filter(([url]) => url.endsWith('/refresh'))
    .map(([, init]) => (JSON.parse(String(init?.body)) as { refreshToken: string }).refreshToken);

it('signs in and keeps working through token renewals while the phone storage is full', async () => {
  // Left by an earlier session: using it now would look like a stolen token to the server.
  stored.set('beauty.business.refreshToken', 'refresh-old');
  fetchFn.mockResolvedValueOnce(tokens(1));
  await expect(signIn()).resolves.toMatchObject({ accessToken: 'access-1' });
  expect(api.signedIn).toBe(true);
  for (const n of [2, 3]) {
    fetchFn
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(tokens(n))
      .mockResolvedValueOnce(Response.json([]));
    await expect(api.locations('org')).resolves.toEqual([]);
  }
  expect(sentTokens()).toEqual(['refresh-1', 'refresh-2']);

  // Space was freed: the next renewal is saved and read from the phone again.
  writable = true;
  fetchFn
    .mockResolvedValueOnce(expired())
    .mockResolvedValueOnce(tokens(4))
    .mockResolvedValueOnce(Response.json([]));
  await api.locations('org');
  expect(await tokenStore.get()).toBe('refresh-4');
  fetchFn.mockResolvedValueOnce(tokens(5));
  await expect(new BusinessApi('', tokenStore, fetchFn).restore()).resolves.toBe(true);
  expect(sentTokens().at(-1)).toBe('refresh-4');
});

it('opens sign-in when a refused token cannot be removed from the phone', async () => {
  stored.set('beauty.business.refreshToken', 'revoked');
  fetchFn.mockResolvedValue(expired());
  await expect(api.restore()).resolves.toBe(false);
  expect(api.signedIn).toBe(false);
});

it('does not use the unsaved token of the previous account', async () => {
  fetchFn.mockResolvedValueOnce(tokens(1));
  await signIn();
  fetchFn.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await expect(api.signOut()).rejects.toBe(full);
  fetchFn.mockClear();
  await expect(api.restore()).resolves.toBe(false);
  expect(fetchFn).not.toHaveBeenCalled();
});

it('opens in Polish and reports that the language was not remembered', async () => {
  await expect(saveLocale('en')).resolves.toBe(false);
  stored.set('beauty.business.locale', '\u0000broken');
  await expect(readLocale()).resolves.toBe('pl');
});
