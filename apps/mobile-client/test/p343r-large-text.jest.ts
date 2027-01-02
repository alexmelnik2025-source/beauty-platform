import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement as h, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { ClientApi, type ShopProduct } from '../src/api';
import { ru as t } from '../src/locales/ru';
import { visitCopy } from '../src/locales/visitCopy';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';
import { initialCatalog, MarketCatalog } from '../src/screens/market/MarketCatalog';
import { profileWords } from '../src/screens/profile/words';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { walletWords } from '../src/screens/walletWords';

type Props = {
  children?: ReactNode;
  style?: unknown;
  role?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  'aria-selected'?: boolean;
  'aria-orientation'?: string;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
const views: Props[] = [];
const texts: Props[] = [];
const buttons: Props[] = [];
function mockRecord(nodes: Props[], props: Props) {
  nodes.push(props);
  return props.children ?? null;
}
function style(node: Props): Record<string, unknown> {
  return Object.assign({}, ...[node.style].flat(Infinity).filter(Boolean));
}

jest.mock('../src/storage', () => ({ tokenStore: { get: jest.fn() } }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));
jest.mock('../src/screens/ProfileSettings', () => ({ ProfileSettings: () => null }));
jest.mock('../src/screens/VisitScreen', () => ({ VisitScreen: () => null }));
jest.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
jest.mock('../src/screens/market/PriceRange', () => ({ PriceRange: () => null }));
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  View: (props: Props) => mockRecord(views, props),
  Text: (props: Props) => mockRecord(texts, props),
  ScrollView: ({ children }: Props) => children,
  RefreshControl: () => null,
  FlatList: ({
    data,
    renderItem,
    numColumns,
    columnWrapperStyle,
  }: {
    data: ShopProduct[];
    renderItem: (row: { item: ShopProduct }) => ReactNode;
    numColumns: number;
    columnWrapperStyle?: unknown;
  }) => {
    expect(numColumns).toBe(1);
    expect(columnWrapperStyle).toBeUndefined();
    return data.map((item) => h(Fragment, { key: item.id }, renderItem({ item })));
  },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Pressable: (props: Props) => mockRecord(buttons, props),
  Heading: ({ children }: Props) => children,
  LoadingCards: () => null,
  Button: () => null,
}));
afterEach(() => {
  views.length = texts.length = buttons.length = 0;
});

function fullText(label: string) {
  const matches = texts.filter((node) => node.children === label);
  expect(matches.length).toBeGreaterThan(0);
  for (const node of matches) {
    expect(node.numberOfLines).toBeUndefined();
    expect(node.allowFontScaling).not.toBe(false);
  }
  return matches;
}

const email = 'long.profile.address@example.test';
function account(section: 'profile' | 'visits', initialWallet?: 'bonuses' | 'vouchers') {
  render(
    h(VisitsScreen, {
      api: new ClientApi('', { get: async () => null, set: async () => {} }),
      t,
      locale: 'ru',
      section,
      initialWallet,
      person: { id: 'client', email, locale: 'ru', receiveVisitSummary: true },
      favoritesVersion: 0,
      onBook: jest.fn(),
      onOpenSalon: jest.fn(),
      onLocale: jest.fn(),
      onAppearance: () => {},
      onDeleteAccount: () => {},
      onSessionEnded: jest.fn(),
      onSignOut: async () => {},
      onVoucherOrder: jest.fn(),
      onBuyVoucher: jest.fn(),
    }),
  );
  const lists = views.filter((node) => (node.accessibilityRole ?? node.role) === 'tablist');
  expect(lists).toHaveLength(1);
  const tabs = buttons.filter((node) => node.accessibilityRole === 'tab');
  return { list: lists[0]!, tabs };
}

it('stacks profile tiles and leaves the email and both subtitles uncapped at 320px and 200%', () => {
  const { list, tabs } = account('profile');
  expect(style(list).flexDirection ?? 'column').toBe('column');
  expect(tabs.map((tab) => tab.accessibilityLabel)).toEqual([t.bonuses.tab, t.favorites.tab]);
  for (const tab of tabs) expect(style(tab).flex).toBeUndefined();
  for (const label of [
    email,
    t.bonuses.tab,
    t.favorites.tab,
    walletWords.ru.subtitle,
    profileWords.ru.favorites,
  ]) {
    expect(fullText(label).map(style)).toContainEqual(
      expect.objectContaining({ maxWidth: '100%' }),
    );
  }
});

it.each(['bonuses', 'vouchers'] as const)(
  'opens the wallet directly on %s with only its vertical tab list at 320px and 200%%',
  (initial) => {
    const { list, tabs } = account('profile', initial);
    expect(list['aria-orientation']).toBe('vertical');
    expect(style(list).flexDirection).toBe('column');
    const words = walletWords.ru;
    expect(tabs.map((tab) => tab.accessibilityLabel)).toEqual([words.bonuses, words.vouchers]);
    expect(tabs.filter((tab) => tab['aria-selected']).map((tab) => tab.accessibilityLabel)).toEqual(
      [words[initial]],
    );
    fullText(words.bonuses);
    fullText(words.vouchers);
  },
);

it('stacks all My visits tabs without truncating the inactive labels at 320px and 200%', () => {
  const { list, tabs } = account('visits');
  expect(style(list).flexDirection).toBe('column');
  const labels = [t.visits.upcoming, visitCopy.ru.pastTab, visitCopy.ru.ordersTab];
  expect(tabs.map((tab) => tab.accessibilityLabel)).toEqual(labels);
  expect(tabs.map((tab) => tab['aria-selected'])).toEqual([true, false, false]);
  labels.forEach(fullText);
});

const salon = {
  slug: 'studio',
  name: 'Studio Warszawa Centrum '.repeat(4).trim(),
  city: 'Warszawa',
  addressLine: 'Marszałkowska 1',
};
it('renders two Market results as full-width single-column cards with expanded names at 320px and 200%', () => {
  const items = ['Shampoo', 'Conditioner'].map((id): ShopProduct => ({
    id,
    name: (id + ' professional hair care ').repeat(4).trim(),
    category: 'hair_care',
    brand: null,
    ean: null,
    description: null,
    photoId: null,
    fromPriceGrosze: 2500,
    offers: [
      {
        productId: id,
        salon,
        priceGrosze: 2500,
        currency: 'PLN',
        available: true,
        fulfillment: ['pickup_at_salon'],
      },
    ],
  }));
  render(
    h(MarketCatalog, {
      t,
      locale: 'ru',
      items,
      state: { ...initialCatalog, all: true },
      saved: [],
      basket: new Map(),
      busy: false,
      failure: null,
      onOpen: jest.fn(),
      onBack: jest.fn(),
      onChange: jest.fn(),
      onSave: jest.fn(),
      onToggle: jest.fn(),
      onCart: jest.fn(),
      onRetry: jest.fn(),
    }),
  );
  expect(views.filter((node) => style(node).width === 288)).toHaveLength(2);
  for (const item of items) fullText(item.name);
});

it('moves the recommendation badge into the cover flow and gives the salon title its own line at 320px and 200%', () => {
  render(
    h(HomeSalonCard, {
      salon,
      t,
      locale: 'ru',
      variant: 'recommended',
      saved: true,
      onOpen: jest.fn(),
      onFavorite: jest.fn(),
    }),
  );
  const names = fullText(salon.name);
  expect(names).toHaveLength(2);
  expect(names.map(style)).toContainEqual(expect.objectContaining({ width: '100%', flex: 0 }));
  expect(views.map(style)).toContainEqual(
    expect.objectContaining({ flexDirection: 'column', alignItems: 'stretch' }),
  );
  fullText(t.discovery.recommended);
  expect(views.map(style)).toContainEqual(
    expect.objectContaining({ flexDirection: 'column-reverse' }),
  );
  expect(views.map(style)).toContainEqual(
    expect.objectContaining({ position: 'relative', maxWidth: '70%' }),
  );
});
