import { act, createElement, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi, DirectorySalon, PublicSalonDirectory } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import type { OfferSearch } from '../src/offers';
import { CatalogScreen } from '../src/screens/CatalogScreen';

const t = DICTIONARIES.pl;
const width = 320;
type Container = {
  children: ReactNode;
  style: { gap: number; flexDirection?: string; flexWrap?: string };
};
type Search = {
  onChangeText: (value: string) => void;
  onSubmitEditing: () => void;
  style: object[];
};
type List = {
  data: { salon: DirectorySalon }[];
  contentContainerStyle: { padding: number };
  ListHeaderComponent: ReactNode;
  ListFooterComponent: ReactNode;
};
let list: List;
let input: Search;
let filter: { style: [{ width: number; height: number }]; onPress: () => void };
const views: Container['style'][] = [];
const messages: string[] = [];
const actions = new Map<string, () => void>();
function action({ label, onPress }: { label: string; onPress: () => void }) {
  actions.set(label, onPress);
  return null;
}
function message({ children }: { children: string }) {
  messages.push(children);
  return null;
}

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width, fontScale: 1 }),
  StyleSheet: { create: (styles: unknown) => styles },
  FlatList: (props: List) => {
    list = props;
    // Keep only controls and messages from the current render.
    actions.clear();
    views.length = messages.length = 0;
    return createElement(Fragment, null, props.ListHeaderComponent, props.ListFooterComponent);
  },
  View: ({ children, style }: Container) => {
    views.push(style);
    return children;
  },
  Text: message,
  TextInput: (props: Search) => {
    input = props;
    return null;
  },
  ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel: string }) =>
    message({ children: accessibilityLabel }),
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: action,
  Chip: action,
  Heading: () => null,
  ErrorText: message,
  LoadingCards: ({ label }: { label: string }) => message({ children: label }),
  Pressable: (props: typeof filter & { testID?: string }) => {
    if (props.testID === 'catalog-filters') filter = props;
    return null;
  },
}));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/SalonMap', () => ({}));
vi.mock('../src/SalonPhotos', () => ({}));
vi.mock('../src/screens/search/OfferMap', () => ({}));
vi.mock('../src/screens/search/Conditions', () => ({ ConditionChips: () => null }));
vi.mock('../src/screens/search/parts', () => ({}));
vi.mock('../src/screens/search/SearchPanel', () => ({ SearchPanel: () => null }));
vi.mock('../src/clientLocation', () => ({ clientLocation: async () => null }));
vi.mock('../src/OpenNow', () => ({}));
vi.mock('../src/storage', () => ({ catalogLanguagesStore: { get: async () => [] } }));

const empty: PublicSalonDirectory = {
  items: [],
  page: 1,
  pageSize: 50,
  total: 0,
  pageCount: 0,
  languageCounts: {},
  specialtyCounts: {},
  openNowCount: 0,
  correctedQuery: null,
};
const result: PublicSalonDirectory = {
  ...empty,
  total: 1,
  pageCount: 1,
  items: [
    {
      slug: 'studio',
      name: 'Studio',
      city: 'Warszawa',
      addressLine: 'Bema 1',
      postalCode: '01-233',
      state: null,
      languages: [],
      todayHours: [],
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      specialties: [],
      latitude: null,
      longitude: null,
      distanceKm: null,
      priceFromGrosze: null,
      priceServiceName: null,
      staffSpeaking: null,
      photoUrl: null,
      rating: null,
      reviewCount: 0,
    },
  ],
};
const directory = vi.fn<ClientApi['directory']>();
/** A salon was looked for: its words then go to the directory. */
const searchOffers = vi.fn<ClientApi['searchOffers']>();
const suggestions = vi.fn<ClientApi['suggestions']>();
const salonSearch: OfferSearch = {
  items: [],
  total: 0,
  totalIsComplete: true,
  page: 1,
  pageSize: 20,
  pageCount: 0,
  searchedFor: 'salon',
  correctedQuery: null,
  understoodSkills: [],
  alternatives: [],
};
const shown = () => list.data.map((row) => row.salon);
let root: ReturnType<typeof createRoot>;
async function mount(
  initial: { initialBestRated?: boolean; initialSpecialty?: 'barber'; initialQuery?: string } = {},
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
  await act(async () =>
    root.render(
      createElement(CatalogScreen, {
        api: { directory, searchOffers, suggestions } as unknown as ClientApi,
        locale: 'pl',
        t,
        onOpen: vi.fn(),
        onBack: vi.fn(),
        onLocale: vi.fn(),
        signedIn: false,
        history: [],
        onSearched: vi.fn(),
        onClearHistory: vi.fn(),
        onTime: vi.fn(),
        onWork: vi.fn(),
        onBook: vi.fn(),
        ...initial,
      }),
    ),
  );
}
afterEach(async () => {
  await act(async () => root.unmount());
  directory.mockReset();
  vi.unstubAllGlobals();
});

it('offers a search in an empty directory without reset or pagination', async () => {
  directory.mockResolvedValueOnce(empty);
  await mount();
  expect(list.data).toEqual([]);
  expect(messages).toContain(fill(t.catalog.found, { n: '0' }));
  expect(messages).toContain(t.catalog.noMatch);
  expect(actions.has(t.catalog.searchGo)).toBe(true);
  for (const label of [t.catalog.clearLanguages, t.catalog.more, t.retry])
    expect(actions.has(label)).toBe(false);
});

it('hides old rows while typing and clears an unsuccessful search without losing the specialty', async () => {
  directory
    .mockResolvedValueOnce(result)
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce(result);
  await mount({ initialSpecialty: 'barber' });
  expect(shown()).toEqual(result.items);
  await act(async () => input.onChangeText('  xyz  '));
  expect(list.data).toEqual([]);
  searchOffers.mockResolvedValueOnce(salonSearch);
  await act(async () => input.onSubmitEditing());
  expect(searchOffers.mock.calls[0]?.[0]).toMatchObject({ q: 'xyz', specialty: 'barber' });
  expect(directory.mock.calls[1]?.[0]).toMatchObject({ q: 'xyz', specialty: 'barber' });
  expect(messages).toContain(t.catalog.noMatch);
  expect(messages).not.toContain(fill(t.catalog.found, { n: '0' }));
  await act(async () => actions.get(t.catalog.clearLanguages)!());
  expect(directory.mock.calls[2]?.[0]).toMatchObject({ q: undefined, specialty: 'barber' });
  expect(shown()).toEqual(result.items);
  expect(messages).not.toContain(t.catalog.noMatch);
});

it('keeps the latest results when the removed filter responds last', async () => {
  let finish!: (page: PublicSalonDirectory) => void;
  directory
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(result);
  await mount({ initialBestRated: true });
  expect(messages).toContain(t.loading);
  expect(directory.mock.calls[0]?.[0]?.bestRated).toBe(true);
  await act(async () => actions.get(t.catalog.bestRated + ' ×')!());
  expect(directory.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(directory.mock.calls[1]?.[0]).toMatchObject({ bestRated: false, page: 1 });
  expect(shown()).toEqual(result.items);
  await act(async () => finish(empty));
  expect(shown()).toEqual(result.items);
  expect(messages).toContain(fill(t.catalog.found, { n: '1' }));
});

it('retries the failed page with refresh and retains the first page', async () => {
  const next = { ...result.items[0]!, slug: 'second', name: 'Second' };
  const first = { ...result, pageCount: 2, total: 51 };
  directory
    .mockResolvedValueOnce(first)
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ ...first, page: 2, items: [next] });
  await mount({ initialQuery: 'studio' });
  await act(async () => actions.get(t.catalog.more)!());
  expect(messages).toContain(t.error.network);
  expect(shown()).toEqual(first.items);
  expect(actions.has(t.catalog.more)).toBe(false);
  await act(async () => actions.get(t.retry)!());
  expect(directory.mock.calls[2]?.[0]).toMatchObject({ page: 2, q: 'studio' });
  expect(directory.mock.calls[2]?.[1]?.refresh).toBe(true);
  expect(shown()).toEqual([...first.items, next]);
  expect(messages).not.toContain(t.error.network);
  expect(actions.has(t.retry)).toBe(false);
  expect(actions.has(t.catalog.more)).toBe(false);
});

it('leaves room for search and wraps selected filters at 320 px', async () => {
  directory.mockResolvedValueOnce(empty);
  await mount({ initialBestRated: true, initialSpecialty: 'barber' });
  const row = views.find((style) => style?.flexDirection === 'row' && style.gap && !style.flexWrap);
  expect(views).toContainEqual([{ flex: 1, minWidth: 0 }, false]);
  expect(filter.style[0]).toMatchObject({ width: 48, height: 48 });
  expect(width - 2 * list.contentContainerStyle.padding - row!.gap - filter.style[0].width).toBe(
    224,
  );
  expect(views).toContainEqual(expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' }));
  expect(actions.has(t.specialty.barber + ' ×')).toBe(true);
  expect(actions.has(t.catalog.bestRated + ' ×')).toBe(true);
});
