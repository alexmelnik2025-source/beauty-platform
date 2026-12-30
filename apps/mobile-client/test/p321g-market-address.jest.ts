import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type MarketProfile, ApiError } from '../src/api';
import { ClientMarketContext, useClientMarket } from '../src/clientMarket';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { addressWords } from '../src/locales/marketAddress';
import { MarketAddress } from '../src/screens/MarketAddress';
import { Button, ErrorText, FieldInput, Pressable } from '../src/ui';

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
  Chip: () => null,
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
    address: { street: 'Długa 5', postalCode: '00-001', city: 'Warszawa', phone: '+48501234567' },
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

async function open(
  locale: keyof typeof DICTIONARIES = 'pl',
  data = profile,
  editorProfile?: MarketProfile,
) {
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  jest.spyOn(api, 'marketProfile').mockResolvedValue(data);
  const save = jest
    .spyOn(api, 'saveMarket')
    .mockImplementation(async (selection) => ({ ...data, selection }));
  const ended = jest.fn<() => void>();
  function Market() {
    const market = useClientMarket(api, true, ended);
    // Incomplete profiles are rejected on read. Exercise the editor with them directly.
    const value = editorProfile
      ? { ...market, profile: editorProfile, selected: editorProfile.countries[0] }
      : market;
    return createElement(
      ClientMarketContext.Provider,
      { value },
      createElement(MarketAddress, { locale, t: DICTIONARIES[locale] }),
    );
  }
  await act(async () => root.render(createElement(Market)));
  await act(async () => {
    trigger().onPress!({} as never);
  });
  return save;
}

it.each(LOCALES)('shows local errors only at their labelled fields (%s)', async (locale) => {
  const t = DICTIONARIES[locale],
    words = addressWords[locale];
  const save = await open(locale);
  for (const label of [t.shipping.street, t.shipping.city, words.postalCode, t.book.phone]) {
    await act(async () => edit(label, '  '));
  }
  await act(async () => submit());
  expect(save).not.toHaveBeenCalled();
  expect(field(t.shipping.street)?.error).toBe(t.shipping.invalid);
  expect(field(t.shipping.city)?.error).toBe(t.shipping.invalid);
  expect(field(words.postalCode)?.error).toBe(words.invalidPostal);
  expect(field(t.book.phone)?.error).toBe(words.invalidPhone);
  expect(ErrorText).not.toHaveBeenCalled();
  await act(async () => edit(words.postalCode, '00-123'));
  expect(field(words.postalCode)?.error).toBeUndefined();
  expect(field(t.book.phone)?.error).toBe(words.invalidPhone);
});

it('keeps the Polish postcode editable with an incomplete field order', async () => {
  const save = await open('pl', profile, {
    ...profile,
    countries: [{ ...profile.countries[0]!, addressFields: ['city', 'street'] }],
  });
  expect(field(postal)?.value).toBe('00-001');
  for (const code of ['00123', '0-0123', '00-12A', '00-1234']) {
    await act(async () => edit(postal, code));
    await act(async () => submit());
    expect(field(postal)?.error).toBe(addressWords.pl.invalidPostal);
  }
  expect(save).not.toHaveBeenCalled();
});

it('keeps simultaneous edits and retries a rejected double tap once', async () => {
  const save = await open();
  save.mockRejectedValueOnce(
    new ApiError(400, '', 'VALIDATION_ERROR', [
      { path: 'address.postalCode' },
      { path: 'address.phone' },
    ]),
  );
  await act(async () => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(field(postal)?.error).toBe(addressWords.pl.invalidPostal);
  expect(field(pl.book.phone)?.error).toBe(addressWords.pl.invalidPhone);
  expect(ErrorText).not.toHaveBeenCalled();
  await act(async () => {
    edit(postal, ' 01-002 ');
    edit(pl.book.phone, '501 222 333');
  });
  expect(field(postal)?.error).toBeUndefined();
  expect(field(pl.book.phone)?.error).toBeUndefined();
  await act(async () => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.lastCall![0].address).toEqual({
    ...profile.selection!.address,
    postalCode: '01-002',
    phone: '+48501222333',
  });
  expect(trigger()['aria-expanded']).toBe(false);
});

it('preserves long unbroken city and street values and the full accessible title', async () => {
  const city = 'Ł'.repeat(100),
    street = 'A'.repeat(200);
  const save = await open('pl', {
    ...profile,
    selection: { country: 'PL', address: { ...profile.selection!.address!, city, street } },
  });
  expect(trigger().accessibilityLabel).toContain(city);
  expect(field(pl.shipping.street)?.value).toBe(street);
  await act(async () => submit());
  expect(save.mock.lastCall![0].address).toMatchObject({ city, street });
});

it('opens an incomplete saved address with an empty postcode', async () => {
  const address = { ...profile.selection!.address! };
  Reflect.deleteProperty(address, 'postalCode');
  const save = await open('pl', profile, { ...profile, selection: { country: 'PL', address } });
  expect(field(postal)?.value).toBe('');
  await act(async () => submit());
  expect(field(postal)?.error).toBe(addressWords.pl.invalidPostal);
  expect(save).not.toHaveBeenCalled();
});
