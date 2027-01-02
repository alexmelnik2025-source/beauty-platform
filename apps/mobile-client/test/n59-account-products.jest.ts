import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi } from '../src/api';
import { useAccountProducts, type AccountProducts } from '../src/screens/market/useAccountProducts';
import { useSavedProducts } from '../src/screens/market/useSavedProducts';
import { tokenStore } from '../src/storage';

const mockStore = new Map<string, string>();
jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockStore.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    mockStore.delete(key);
  },
}));

const key = 'beauty.market.saved';
const oil = 'catalog-01900000-0000-7000-8000-000000000001';
const comb = 'catalog-01900000-0000-7000-8000-000000000002';
const ended = jest.fn();
let root: ReturnType<typeof createRoot>;
let account: AccountProducts | undefined;
let guest: ReturnType<typeof useSavedProducts>;
function Hearts({ api, person }: { api: ClientApi; person?: string }) {
  account = useAccountProducts(api, person, ended);
  guest = useSavedProducts(!person);
  return null;
}
const show = (api: ClientApi, person?: string) =>
  act(async () => root.render(createElement(Hearts, { api, person })));

beforeEach(() => {
  mockStore.clear();
  ended.mockClear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function signedIn() {
  const api = new ClientApi('', tokenStore, async (url) =>
    url.endsWith('/verify')
      ? Response.json({ person: { id: 'ola', locale: 'pl' }, token: 'test' })
      : new Response(null, { status: 204 }),
  );
  await api.verifyCode('ola@example.invalid', '000000', 'pl');
  return api;
}

it('imports old guest hearts once, clears the device and only reads the account on the next login', async () => {
  mockStore.set(key, JSON.stringify([null, 'bad', ' ' + oil, oil]));
  const api = await signedIn();
  const merge = jest.spyOn(api, 'importProducts').mockResolvedValue();
  const list = jest.spyOn(api, 'savedProducts').mockResolvedValue({ ids: [comb, oil] });
  await show(api, 'ola');
  expect(merge).toHaveBeenCalledWith(expect.any(String), [oil]);
  expect(account?.ids).toEqual([comb, oil]);
  expect(mockStore.has(key)).toBe(false);
  await api.signOut();
  await show(api);
  expect(account).toBeUndefined();
  expect(guest.ids).toEqual([]);
  await api.verifyCode('ola@example.invalid', '000000', 'pl');
  list.mockResolvedValue({ ids: [comb] });
  await show(api, 'ola');
  expect(account?.ids).toEqual([comb]);
  expect(merge).toHaveBeenCalledTimes(1);
});

it('retries an interrupted import with its original receipt and clears it on logout', async () => {
  const api = await signedIn();
  mockStore.set(key, JSON.stringify([oil]));
  const merge = jest.spyOn(api, 'importProducts').mockRejectedValue(new TypeError('Offline'));
  await show(api, 'ola');
  expect(account?.failure).toBeDefined();
  await act(async () => account?.retry());
  expect(merge).toHaveBeenCalledTimes(2);
  expect(merge.mock.calls[0]).toEqual(merge.mock.calls[1]);
  await api.signOut();
  expect(mockStore.has(key)).toBe(false);
  await show(api);
  expect(guest.ids).toEqual([]);
});

it('ignores a late account read after a switch and never persists a signed-in edit', async () => {
  const api = await signedIn();
  let resolve!: (result: { ids: string[] }) => void;
  jest.spyOn(api, 'savedProducts').mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await show(api, 'ola');
  const next = await signedIn();
  jest.spyOn(next, 'savedProducts').mockResolvedValue({ ids: [comb] });
  const edit = jest.spyOn(next, 'saveProduct').mockResolvedValue();
  await show(next, 'ewa');
  await act(async () => resolve({ ids: [oil] }));
  expect(account?.ids).toEqual([comb]);
  await act(async () => account?.toggle(comb));
  expect(edit).toHaveBeenCalledWith(comb, false);
  expect(account?.ids).toEqual([]);
  expect(mockStore.has(key)).toBe(false);
});

it('serializes a double tap during an in-flight write and retries a failed removal', async () => {
  const api = await signedIn();
  jest.spyOn(api, 'savedProducts').mockResolvedValue({ ids: [] });
  let finish!: () => void;
  const edit = jest
    .spyOn(api, 'saveProduct')
    .mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    )
    .mockRejectedValueOnce(new TypeError('Offline'))
    .mockResolvedValue();
  await show(api, 'ola');
  await act(async () => account?.toggle(oil));
  await act(async () => account?.toggle(oil));
  expect(edit).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(account?.failure).toBeDefined();
  await act(async () => account?.retry());
  expect(edit.mock.calls).toEqual([
    [oil, true],
    [oil, false],
    [oil, false],
  ]);
  expect(account?.ids).toEqual([]);
  expect(account?.failure).toBeUndefined();
});

it('uses the client session for each request and clears an interrupted transfer on 401', async () => {
  const calls: string[] = [];
  const path = '/v1/client/market/favorites';
  const api = new ClientApi('', tokenStore, async (url, init) => {
    if (url.endsWith('/verify'))
      return Response.json({ person: { id: 'ola', locale: 'pl' }, token: 'test' });
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test');
    calls.push(init?.method + ' ' + url);
    if (url.endsWith('/import')) return Response.json({}, { status: 401 });
    if (url === path) return Response.json({ ids: [] });
    return new Response(null, { status: 204 });
  });
  await api.verifyCode('ola@example.invalid', '000000', 'pl');
  await show(api, 'ola');
  await act(async () => account?.toggle(oil));
  await act(async () => account?.toggle(oil));
  await show(api);
  await act(async () => guest.toggle(comb));
  expect(mockStore.get(key)).toBe(JSON.stringify([comb]));
  await show(api, 'ola');
  expect(calls).toEqual([
    'GET ' + path,
    'PUT ' + path + '/' + oil,
    'DELETE ' + path + '/' + oil,
    'POST ' + path + '/import',
  ]);
  expect(ended).toHaveBeenCalledTimes(1);
  expect(mockStore.has(key)).toBe(false);
  await show(api);
  expect(guest.ids).toEqual([]);
});

it('does not import another person’s pending guest list after a restart', async () => {
  const api = await signedIn();
  mockStore.set(
    key,
    JSON.stringify({
      personId: 'old',
      importId: '01900000-0000-7000-8000-000000000003',
      ids: [oil],
    }),
  );
  const merge = jest.spyOn(api, 'importProducts');
  jest.spyOn(api, 'savedProducts').mockResolvedValue({ ids: [comb] });
  await show(api, 'ola');
  expect(merge).not.toHaveBeenCalled();
  expect(account?.ids).toEqual([comb]);
  expect(mockStore.has(key)).toBe(false);
});
