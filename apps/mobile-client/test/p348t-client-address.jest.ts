import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type MarketProfile, ApiError } from '../src/api';
import { ClientMarketContext, useClientMarket } from '../src/clientMarket';
import { DICTIONARIES } from '../src/i18n';
import { addressWords } from '../src/locales/marketAddress';
import { MarketAddress } from '../src/screens/MarketAddress';
import { Button, Chip, ErrorText, FieldInput, Pressable } from '../src/ui';

jest.mock('expo-secure-store', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  ActivityIndicator: () => null,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: jest.fn(() => null),
  Chip: jest.fn(() => null),
  Pressable: jest.fn(() => null),
  ErrorText: jest.fn(() => null),
  FieldInput: jest.fn(() => null),
}));

let root: ReturnType<typeof createRoot>;
let api: ClientApi;
beforeEach(() => {
  jest.clearAllMocks();
  api = new ClientApi('', { get: async () => null, set: async () => {} });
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
const profile: MarketProfile = {
  countries: [
    {
      country: 'PL',
      name: 'Polska',
      defaultLanguage: 'pl',
      currency: 'PLN',
      currencyPrecision: 2,
      addressFields: ['street', 'postalCode', 'city'],
      phonePrefix: '+48',
      localPhonePattern: '^[0-9]{9}$',
      postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
    },
  ],
  selection: {
    country: 'PL',
    address: null,
  },
};

const trigger = () => jest.mocked(Pressable).mock.lastCall![0];
const submit = () => jest.mocked(Button).mock.lastCall![0].onPress();
const field = (label: string) =>
  jest
    .mocked(FieldInput)
    .mock.calls.filter(([p]) => p.accessibilityLabel === label)
    .at(-1)?.[0];
const edit = (label: string, value: string) => field(label)!.onChangeText!(value);
const pl = DICTIONARIES.pl;
const postal = addressWords.pl.postalCode;
const words = addressWords.pl;
const street = pl.shipping.street;
const city = pl.shipping.city;
const phone = pl.book.phone;

async function openDraft() {
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  jest.spyOn(api, 'marketProfile').mockResolvedValue(profile);
  const save = jest
    .spyOn(api, 'saveMarket')
    .mockImplementation(async (selection) => ({ ...profile, selection }));
  const ended = jest.fn<() => void>();
  function Market() {
    const value = useClientMarket(api, true, ended);
    return createElement(
      ClientMarketContext.Provider,
      { value },
      createElement(MarketAddress, { locale: 'pl', t: pl }),
    );
  }
  await act(async () => root.render(createElement(Market)));
  await act(async () => trigger().onPress!({} as never));
  expect(FieldInput).not.toHaveBeenCalled();
  await act(async () =>
    jest
      .mocked(Chip)
      .mock.calls.find(([p]) => p.label === words.address)![0]
      .onPress(),
  );
  return save;
}

it('validates a new address and keeps unrelated field errors during correction', async () => {
  const save = await openDraft();
  for (const label of [street, city, postal, phone]) expect(field(label)?.value).toBe('');
  await act(async () => submit());
  expect(field(street)?.error).toBe(pl.shipping.invalid);
  expect(field(city)?.error).toBe(pl.shipping.invalid);
  expect(field(postal)?.error).toBe(words.invalidPostal);
  expect(field(phone)?.error).toBe(words.invalidPhone);

  await act(async () => {
    edit(street, '  Długa 5 ');
    edit(city, '  ');
    edit(postal, '00 001');
    edit(phone, '+49 501 222 333');
  });
  await act(async () => submit());
  expect(field(street)?.error).toBeUndefined();
  expect(field(city)?.error).toBe(pl.shipping.invalid);
  expect(field(postal)?.error).toBe(words.invalidPostal);
  expect(field(phone)?.error).toBe(words.invalidPhone);
  await act(async () => edit(city, 'Warszawa'));
  expect(field(city)?.error).toBeUndefined();
  expect(field(phone)?.error).toBe(words.invalidPhone);
  expect(field(postal)?.error).toBe(words.invalidPostal);
  expect(ErrorText).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('keeps a rejected city editable and submits the corrected draft once', async () => {
  const save = await openDraft();
  save.mockRejectedValueOnce(new ApiError(400, '', 'VALIDATION_ERROR', [{ path: 'address.city' }]));
  await act(async () => {
    edit(street, ' Długa 5 ');
    edit(city, 'Warszaw');
    edit(postal, '00-001');
    edit(phone, '501 222 333');
  });
  await act(async () => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(trigger().accessibilityState?.expanded).toBe(true);
  expect(field(city)).toMatchObject({
    value: 'Warszaw',
    editable: true,
    error: pl.shipping.invalid,
  });
  for (const label of [street, postal, phone]) expect(field(label)?.error).toBeUndefined();
  expect(ErrorText).not.toHaveBeenCalled();
  await act(async () => edit(city, ' Warszawa '));
  expect(field(city)?.error).toBeUndefined();
  await act(async () => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.lastCall![0]).toEqual({
    country: 'PL',
    address: { street: 'Długa 5', city: 'Warszawa', postalCode: '00-001', phone: '+48501222333' },
  });
  expect(trigger().accessibilityState?.expanded).toBe(false);
  expect(trigger().accessibilityLabel).toContain('Warszawa');
});
