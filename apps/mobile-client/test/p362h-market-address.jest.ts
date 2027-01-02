import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { type MarketProfile, type Locale } from '../src/api';
import { ClientMarketContext } from '../src/clientMarket';
import { DICTIONARIES, LOCALES } from '../src/i18n';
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
  selection: null,
};

async function renderAddress(locale: Locale, selection: MarketProfile['selection']) {
  const save = jest.fn(async () => true);
  const value = {
    profile: { ...profile, selection },
    selected: profile.countries.find((c) => c.country === selection?.country),
    revision: 0,
    saving: false,
    rejected: undefined,
    error: undefined,
    save,
    reload: jest.fn(),
    requestProfile: jest.fn(),
  };
  await act(async () =>
    root.render(
      createElement(
        ClientMarketContext.Provider,
        { value },
        createElement(MarketAddress, { locale, t: DICTIONARIES[locale] }),
      ),
    ),
  );
  const trigger = jest.mocked(Pressable).mock.lastCall![0];
  await act(async () => {
    trigger.onPress!({} as never);
  });
  return { trigger, save };
}

it.each(LOCALES)(
  'offers a country and reports an unavailable saved choice in %s',
  async (locale) => {
    const { trigger } = await renderAddress(locale, { country: 'XX', address: null });
    const words = addressWords[locale];
    expect(trigger.accessibilityLabel).toBe(words.choose);
    expect(jest.mocked(ErrorText).mock.lastCall![0].children).toEqual(['! ', words.unavailable]);
    expect(jest.mocked(Button).mock.calls.map(([props]) => props.label)).toEqual([
      DICTIONARIES[locale].retry,
    ]);
    expect(FieldInput).not.toHaveBeenCalled();
  },
);

it.each(LOCALES)(
  'keeps an empty city out of the title and validates oversized contact fields in %s',
  async (locale) => {
    const t = DICTIONARIES[locale],
      words = addressWords[locale];
    const digits = '9'.repeat(4096);
    const { trigger, save } = await renderAddress(locale, {
      country: 'PL',
      address: { street: 'Długa 5', city: '', postalCode: digits, phone: '+' + digits },
    });
    expect(trigger.accessibilityLabel?.split(' · ')).toEqual([expect.stringMatching(/\S/), 'PLN']);
    await act(async () => jest.mocked(Button).mock.lastCall![0].onPress());
    expect(save).not.toHaveBeenCalled();
    const fields = Object.fromEntries(
      jest
        .mocked(FieldInput)
        .mock.calls.slice(-4)
        .map(([p]) => [p.accessibilityLabel, p]),
    );
    expect(fields[t.shipping.city]).toMatchObject({ value: '', error: t.shipping.invalid });
    expect(fields[words.postalCode]).toMatchObject({ maxLength: 20, error: words.invalidPostal });
    expect(fields[t.book.phone]).toMatchObject({ maxLength: 32, error: words.invalidPhone });
  },
);

it.each(LOCALES)('opens a blank address from country-only mode in %s', async (locale) => {
  await renderAddress(locale, { country: 'PL', address: null });
  const words = addressWords[locale];
  expect(FieldInput).not.toHaveBeenCalled();
  const modes = jest.mocked(Chip).mock.calls.map(([props]) => props);
  expect(modes).toContainEqual(expect.objectContaining({ label: words.manual, pressed: true }));
  const address = modes.find((mode) => mode.label === words.address)!;
  await act(async () => {
    address.onPress();
  });
  const t = DICTIONARIES[locale];
  expect(jest.mocked(FieldInput).mock.calls.map(([p]) => [p.accessibilityLabel, p.value])).toEqual([
    [t.shipping.street, ''],
    [words.postalCode, ''],
    [t.shipping.city, ''],
    [t.book.phone, ''],
  ]);
});
