import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, MarketHome } from '../src/api';
import { clientLocation } from '../src/clientLocation';
import { homeCard, homeRow, type HomeItem } from '../src/screens/market/homeItems';
import { marketHomeWords } from '../src/screens/marketHomeWords';
import { useMarketHome } from '../src/screens/market/useMarketHome';

jest.mock('../src/clientLocation', () => ({ clientLocation: jest.fn(async () => null) }));
const locate = jest.mocked(clientLocation);

let root: Root;
beforeEach(() => {
  jest.useFakeTimers();
  locate.mockReset().mockResolvedValue(null);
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
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const item: HomeItem = {
  productId: 'offer-1',
  marketOfferId: 'market-1',
  catalogProductId: 'card-1',
  name: 'Pasta matowa',
  brand: 'Gestalt',
  variantLabel: '100 ml',
  photoId: null,
  priceGrosze: 4200,
  currency: 'PLN',
  salon: { slug: 'studio', name: 'Studio L', city: 'Warszawa' },
};
const home: MarketHome = { buyAgain: [item] };
type Look = Parameters<typeof useMarketHome>[1];
async function mount(marketHome: ClientApi['marketHome']) {
  const api = { marketHome, sessionId: 1 } as unknown as ClientApi;
  let now!: ReturnType<typeof useMarketHome>;
  function Probe(look: Look) {
    now = useMarketHome(api, look);
    return null;
  }
  const show = (look: Partial<Look>) =>
    act(async () =>
      root.render(createElement(Probe, { country: 'PL', signedIn: true, active: true, ...look })),
    );
  return { show, now: () => now };
}

it('reads the blocks of a signed-in client without asking for the place', async () => {
  const read = jest.fn<ClientApi['marketHome']>(async () => home);
  const view = await mount(read);
  await view.show({ city: 'Warszawa' });
  expect(locate.mock.calls).toEqual([[false]]);
  expect(read.mock.calls.map(([query]) => query)).toEqual([
    { country: 'PL', near: '', city: 'Warszawa' },
  ]);
  expect(view.now()).toMatchObject({ home, waiting: false, askNear: undefined });
});

it('asks for the place only after a tap, and then sends it rounded', async () => {
  const read = jest.fn<ClientApi['marketHome']>(async () => ({ nearby: [] }));
  const view = await mount(read);
  await view.show({ signedIn: false });
  expect(read).not.toHaveBeenCalled();
  locate.mockResolvedValue({ latitude: 52.22977, longitude: 21.01178 });
  await act(async () => view.now().askNear!());
  expect(locate).toHaveBeenLastCalledWith(true);
  expect(read.mock.calls[0]![0]).toEqual({ country: 'PL', near: '52.230,21.012', city: undefined });
});

it('says when the place was refused', async () => {
  const view = await mount(async () => ({}));
  await view.show({ signedIn: false });
  await act(async () => view.now().askNear!());
  expect(view.now()).toMatchObject({ refused: true, locating: false });
});

it('does not keep the catalogue waiting for a slow or a failed answer', async () => {
  let fail!: (error: Error) => void;
  const view = await mount(() => new Promise((_, reject) => (fail = reject)));
  await view.show({ city: 'Warszawa' });
  expect(view.now().waiting).toBe(true);
  await act(async () => jest.advanceTimersByTime(2_500));
  expect(view.now()).toMatchObject({ home: undefined, waiting: false });
  await act(async () => fail(new Error('offline')));
  expect(view.now()).toMatchObject({ home: undefined, waiting: false });
});

it('hides the blocks of a person who signed out', async () => {
  const read = jest.fn<ClientApi['marketHome']>(async () => home);
  const view = await mount(read);
  await view.show({});
  expect(view.now().home).toBe(home);
  read.mockReturnValue(new Promise(() => {}));
  await view.show({ signedIn: false, city: 'Warszawa' });
  expect(view.now().home).toBeUndefined();
});

it('knows a home product as the catalogue and the basket do', () => {
  expect(homeCard(item).id).toBe('catalog-card-1');
  expect(homeRow(item, 'PL')).toMatchObject({
    id: 'offer-1',
    channel: 'market',
    country: 'PL',
    offers: [{ productId: 'offer-1', marketOfferId: 'market-1', available: true }],
  });
});

it('has every text in every language, with its places', () => {
  const keys = Object.keys(marketHomeWords.pl).sort();
  for (const words of Object.values(marketHomeWords)) {
    expect(Object.keys(words).sort()).toEqual(keys);
    expect(words.picks).toContain('{staff}');
    expect(words.usedOn).toContain('{date}');
    expect(words.boughtOn).toContain('{date}');
  }
});
