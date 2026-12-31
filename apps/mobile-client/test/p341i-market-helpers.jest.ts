import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type MarketProfile } from '../src/api';
import { useClientMarket } from '../src/clientMarket';

jest.mock('expo-secure-store', () => ({}));

const country = {
  country: 'PL',
  name: 'Polska',
  defaultLanguage: 'pl',
  currency: 'PLN',
  currencyPrecision: 2,
  addressFields: ['street', 'postalCode', 'city'],
  phonePrefix: '+48',
  localPhonePattern: '^[0-9]{9}$',
  postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
} satisfies MarketProfile['countries'][number];
const profile: MarketProfile = { countries: [country], selection: null };
const choice = { country: 'PL', address: null };
let root: ReturnType<typeof createRoot>;
let api: ClientApi;
let market: ReturnType<typeof useClientMarket>;
const sessionEnded = jest.fn<() => void>();

function Probe() {
  market = useClientMarket(api, true, sessionEnded);
  return null;
}

beforeEach(() => {
  api = new ClientApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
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

it.each(['2', -1, 1.5, 1000])(
  'allows retry after invalid currency precision %s',
  async (currencyPrecision) => {
    jest
      .spyOn(api, 'marketProfile')
      .mockResolvedValueOnce({
        ...profile,
        countries: [{ ...country, currencyPrecision: currencyPrecision as number }],
      })
      .mockResolvedValue(profile);
    await act(async () => root.render(createElement(Probe)));
    expect(market.error).toBeInstanceOf(TypeError);
    await act(async () => market.reload());
    expect(market.profile).toEqual(profile);
  },
);

it('does not confirm a save without the chosen country in the response', async () => {
  jest.spyOn(api, 'marketProfile').mockResolvedValue(profile);
  jest.spyOn(api, 'saveMarket').mockResolvedValue({ selection: choice, countries: [] });
  await act(async () => root.render(createElement(Probe)));
  await act(async () => {
    await expect(market.save(choice)).rejects.toThrow(TypeError);
  });
  expect(market.revision).toBe(0);
  expect(market.profile).toEqual(profile);
});

it('rejects a partial address with a blank required field', async () => {
  jest.spyOn(api, 'marketProfile').mockResolvedValue({
    ...profile,
    selection: {
      ...choice,
      address: { street: ' ', city: 'Warsaw', postalCode: '00-001', phone: '+48600100200' },
    },
  });
  await act(async () => root.render(createElement(Probe)));
  expect(market.error).toBeInstanceOf(TypeError);
});
