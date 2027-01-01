import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { getItemAsync, setItemAsync } from 'expo-secure-store';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type MergedMarketBasket } from '../src/api';
import { useSavedProducts } from '../src/screens/market/useSavedProducts';
import { useSharedBasket } from '../src/screens/market/useSharedBasket';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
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

let saved: ReturnType<typeof useSavedProducts>;
function Hearts() {
  saved = useSavedProducts();
  return null;
}

it('queues removal of the last heart behind a failed native write and reopens empty', async () => {
  let fail!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => {
    fail = reject;
  });
  jest.mocked(setItemAsync).mockReturnValueOnce(pending);
  await act(async () => root.render(createElement(Hearts)));
  expect(saved.ids).toEqual([]);
  expect(setItemAsync).not.toHaveBeenCalled();

  await act(async () => saved.toggle('oil'));
  expect(setItemAsync).toHaveBeenCalledWith('beauty.market.saved', '["oil"]');
  await act(async () => saved.toggle('oil'));
  expect(saved.ids).toEqual([]);
  expect(setItemAsync).toHaveBeenCalledTimes(1);

  await act(async () => root.render(createElement(Hearts, { key: 'reopened' })));
  expect(getItemAsync).toHaveBeenCalledTimes(1);
  await act(async () => fail(new Error('Storage unavailable')));
  expect(setItemAsync).toHaveBeenNthCalledWith(2, 'beauty.market.saved', '[]');
  expect(getItemAsync).toHaveBeenCalledTimes(2);
  expect(saved.ids).toEqual([]);
});

it('keeps a heart selected during a failed native read and saves it after recovery', async () => {
  let fail!: (error: Error) => void;
  jest.mocked(getItemAsync).mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  await act(async () => root.render(createElement(Hearts)));
  await act(async () => saved.toggle('soap'));
  expect(setItemAsync).not.toHaveBeenCalled();
  await act(async () => fail(new Error('Read failed')));
  expect(saved.ids).toEqual(['soap']);
  expect(setItemAsync).toHaveBeenCalledWith('beauty.market.saved', '["soap"]');
});

it('reports a removed offer to the current salon view without merging the new selection', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  let finish!: (result: MergedMarketBasket) => void;
  const merge = jest.spyOn(api, 'mergeBasket').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const merged = jest.fn();
  let view: ReturnType<typeof useSharedBasket>;
  function Shop({ salon }: { salon: string }) {
    view = useSharedBasket(
      api,
      'anna',
      () => [{ marketOfferId: salon + '-oil', quantity: 1 }],
      (ids) => merged(salon, ids),
      jest.fn(),
    );
    return null;
  }

  await act(async () => root.render(createElement(Shop, { salon: 'east' })));
  expect(view?.merging).toBe(true);
  expect(merge).toHaveBeenCalledWith(expect.any(String), [
    { marketOfferId: 'east-oil', quantity: 1 },
  ]);
  await act(async () => root.render(createElement(Shop, { salon: 'west' })));
  const result: MergedMarketBasket = {
    basket: {
      revision: 1,
      country: 'PL',
      currency: 'PLN',
      parts: [],
      unavailable: [],
      totalGrosze: 0,
      calculation: null,
    },
    skipped: [{ marketOfferId: 'east-oil', reason: 'not_offered' }],
  };
  await act(async () => finish(result));
  expect(merge).toHaveBeenCalledTimes(1);
  expect(merged).toHaveBeenCalledTimes(1);
  expect(merged).toHaveBeenCalledWith('west', ['east-oil']);
  expect(view).toMatchObject({ busy: false, merging: false, skipped: result.skipped });
  expect(view?.basket).toEqual(result.basket);
});
