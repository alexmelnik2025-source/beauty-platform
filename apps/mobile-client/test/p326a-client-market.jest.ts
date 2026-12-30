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

it.each([
  { selection: null },
  { countries: [country] },
  { ...profile, countries: [null] },
  { ...profile, countries: [{ ...country, addressFields: undefined }] },
  { ...profile, selection: { country: 'PL', address: { city: 'Warszawa' } } },
])('offers retry for incomplete Market profile %#', async (broken) => {
  jest
    .spyOn(api, 'marketProfile')
    .mockResolvedValueOnce(broken as MarketProfile)
    .mockResolvedValue(profile);
  await act(async () => root.render(createElement(Probe)));
  expect(market.error).toBeInstanceOf(TypeError);
  expect(market.profile).toBeUndefined();
  await act(async () => market.reload());
  expect(market.profile).toEqual(profile);
  expect(market.error).toBeUndefined();
});

it('keeps price-only countries usable when address settings are omitted', async () => {
  const priceOnly = { country: 'PL', name: 'Polska', currency: 'PLN' };
  jest.spyOn(api, 'marketProfile').mockResolvedValue({
    countries: [priceOnly as MarketProfile['countries'][number]],
    selection: choice,
  });
  await act(async () => root.render(createElement(Probe)));
  expect(market.selected).toMatchObject({ ...priceOnly, addressFields: country.addressFields });
});

it.each([profile, { selection: choice }, { ...profile, selection: { ...choice, country: 'LV' } }])(
  'keeps the previous profile until save is confirmed %#',
  async (broken) => {
    jest.spyOn(api, 'marketProfile').mockResolvedValue(profile);
    jest
      .spyOn(api, 'saveMarket')
      .mockResolvedValueOnce(broken as MarketProfile)
      .mockResolvedValue({ ...profile, selection: choice });
    await act(async () => root.render(createElement(Probe)));
    await act(async () => {
      await expect(market.save(choice)).rejects.toThrow(TypeError);
    });
    expect(market.profile).toEqual(profile);
    expect(market.saving).toBe(false);
    expect(market.revision).toBe(0);
    await act(async () => {
      await expect(market.save(choice)).resolves.toBe(true);
    });
    expect(market.selected).toEqual(country);
    expect(market.revision).toBe(1);
  },
);
