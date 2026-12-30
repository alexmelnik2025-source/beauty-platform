import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClientApi, type Locale, type MarketBasket } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { CartPickup } from '../src/screens/CartPickup';
import type { SharedBasketView } from '../src/screens/market/useSharedBasket';
import { cartText, marketText } from '../src/shop';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Modal: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('expo-secure-store', () => ({}));

const empty: MarketBasket = {
  revision: 1,
  country: 'PL',
  currency: 'PLN',
  parts: [],
  unavailable: [],
  totalGrosze: 0,
  calculation: null,
};

function render(state?: Partial<SharedBasketView>, locale: Locale = 'pl') {
  const shared = state && {
    busy: false,
    merging: false,
    ordering: false,
    unsupported: false,
    skipped: [],
    actions: { load: jest.fn() } as unknown as SharedBasketView['actions'],
    ...state,
  };
  return renderToStaticMarkup(
    createElement(CartPickup, {
      api: new ClientApi('', { get: async () => null, set: async () => {} }),
      items: [],
      basket: new Map(),
      signedIn: !!shared,
      shared,
      locale,
      t: DICTIONARIES[locale],
      onClose: jest.fn(),
      onOpen: jest.fn(),
      onSoldOut: jest.fn(),
      onChange: jest.fn(),
    }),
  );
}

it.each(LOCALES)('announces an empty guest or confirmed server basket in %s', (locale) => {
  for (const html of [render(undefined, locale), render({ basket: empty }, locale)]) {
    expect(html).toContain('role="status"');
    expect(html).toContain(marketText[locale].empty);
    expect(html).toContain('aria-label="' + cartText[locale].close + '"');
  }
});

it('does not announce a cached empty basket while refreshing or after a failed read', () => {
  for (const basket of [undefined, empty]) {
    const loading = render({ busy: true, basket });
    expect(loading).not.toContain(marketText.pl.empty);
    expect(loading).toContain(DICTIONARIES.pl.loading);
    const failed = render({
      basket,
      failure: { during: 'read', error: new Error(), retry: jest.fn() },
    });
    expect(failed).not.toContain(marketText.pl.empty);
    expect(failed).toContain(DICTIONARIES.pl.retry);
  }
});

it('offers a retry for an incomplete response instead of claiming the basket is empty', () => {
  for (const basket of [{}, { parts: [] }, { unavailable: [] }]) {
    const html = render({ basket: basket as unknown as MarketBasket });
    expect(html).not.toContain(marketText.pl.empty);
    expect(html).toContain(DICTIONARIES.pl.retry);
  }
});

it('keeps unavailable items visible and removable even without a payable part', () => {
  const html = render({
    basket: {
      ...empty,
      unavailable: [
        { marketOfferId: 'oil', name: 'Olejek', salon: 'Studio', quantity: 1, reason: 'sold_out' },
      ],
    },
  });
  expect(html).not.toContain(marketText.pl.empty);
  expect(html).toContain('aria-label="' + marketText.pl.remove + ': Olejek, Studio"');
});
