import { act, createElement, Fragment, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi, DirectorySalon, PublicSalonDirectory } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { CatalogScreen } from '../src/screens/CatalogScreen';

const t = DICTIONARIES.pl;
const field = { focus: vi.fn(), blur: vi.fn() };
const sendAccessibilityEvent = vi.fn();
type Search = {
  ref: Ref<typeof field>;
  'aria-describedby'?: string;
  accessibilityHint?: string;
  onChangeText: (value: string) => void;
  onSubmitEditing: () => void;
  style: object[];
  value: string;
};
type List = {
  data: { salon: DirectorySalon }[];
  ListHeaderComponent: ReactNode;
  ListFooterComponent: ReactNode;
};
let input: Search;
let list: List;
let filters: { onPress: () => void; 'aria-expanded': boolean; style: object[] };
const actions = new Map<string, () => void>();
const messages = new Map<string, { role?: string; nativeID?: string }>();
function action({ label, onPress }: { label: string; onPress: () => void }) {
  actions.set(label, onPress);
  return null;
}
function container({ children }: { children: ReactNode }) {
  return children;
}

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AccessibilityInfo: {
    sendAccessibilityEvent: (...args: unknown[]) => sendAccessibilityEvent(...args),
  },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  FlatList: (props: List) => {
    list = props;
    messages.clear();
    actions.clear();
    return createElement(Fragment, null, props.ListHeaderComponent, props.ListFooterComponent);
  },
  View: container,
  Modal: container,
  ScrollView: container,
  Text: ({ children, ...props }: { children: string; role?: string; nativeID?: string }) => {
    messages.set(children, props);
    return null;
  },
  TextInput: function SearchField(props: Search) {
    input = props;
    useImperativeHandle(props.ref, () => field, []);
    return null;
  },
  ActivityIndicator: () => null,
}));
vi.mock('../src/screens/search/parts', () => ({}));
vi.mock('../src/screens/search/SalonResult', () => ({}));
vi.mock('../src/screens/search/OfferCard', () => ({}));
vi.mock('../src/screens/search/OfferMap', () => ({}));
vi.mock('../src/screens/search/NobodyFits', () => ({}));
vi.mock('../src/screens/search/Conditions', () => ({
  ConditionSheet: () => null,
  ConditionChips: () => null,
}));
vi.mock('../src/screens/search/SearchPanel', () => ({ SearchPanel: () => null }));
vi.mock('../src/screens/search/ViewTabs', () => ({ ViewTabs: () => null }));
vi.mock('../src/screens/invib/InvibScreen', () => ({}));
vi.mock('../src/theme', () => ({
  themedStyles: (styles: () => unknown) => styles(),
  useTheme: vi.fn(),
}));
vi.mock('../src/favoriteSpecialists', () => ({ useFavoriteSpecialists: () => ({}) }));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: action,
  Chip: action,
  Heading: () => null,
  ErrorText: () => null,
  LoadingCards: () => null,
  Pressable: (props: typeof filters & { testID?: string }) => {
    if (props.testID === 'catalog-filters') filters = props;
    return null;
  },
}));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/SalonMap', () => ({}));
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
// The words are a salon's name: the salons themselves are listed.
const searchOffers = vi.fn<ClientApi['searchOffers']>(async () => ({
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
}));
let root: ReturnType<typeof createRoot>;
async function mount() {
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
        api: { directory, searchOffers } as unknown as ClientApi,
        locale: 'pl',
        t,
        onOpen: vi.fn(),
        onTime: vi.fn(),
        onWork: vi.fn(),
        onBook: vi.fn(),
        history: [],
        onSearched: vi.fn(),
        onClearHistory: vi.fn(),
        signedIn: false,
        onBack: vi.fn(),
        onLocale: vi.fn(),
      }),
    ),
  );
}
afterEach(async () => {
  await act(async () => root.unmount());
  directory.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function press(label: string) {
  const handler = actions.get(label);
  expect(handler, label).toBeDefined();
  await act(async () => {
    handler!();
  });
}

it('links a permission refusal to the large search field and restores manual search in an empty catalogue at 320px', async () => {
  const getCurrentPosition = vi.fn((_ok: unknown, fail: (reason: unknown) => void) =>
    fail({ code: 1 }),
  );
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
  directory.mockResolvedValue(empty);
  await mount();
  await act(async () => filters.onPress());
  await press(t.catalog.near);
  expect(getCurrentPosition).toHaveBeenCalledOnce();
  expect(filters['aria-expanded']).toBe(false);
  const alert = messages.get(t.catalog.locationFailed);
  expect(alert).toMatchObject({ role: 'alert', nativeID: expect.any(String) });
  expect(input['aria-describedby']).toBe(alert!.nativeID);
  expect(input.accessibilityHint).toBe(t.catalog.locationFailed);
  expect(input.style).toContainEqual(expect.objectContaining({ minHeight: 64 }));
  expect(messages.has(t.catalog.noMatch)).toBe(false);
  expect(directory).toHaveBeenCalledOnce();
  await press(t.catalog.searchGo);
  expect(field.focus).toHaveBeenCalledOnce();
  expect(sendAccessibilityEvent).toHaveBeenCalledWith(field, 'focus');
  await act(async () => input.onChangeText('  Toruń '));
  await act(async () => input.onSubmitEditing());
  expect(directory.mock.calls[1]?.[0]).toMatchObject({ q: 'Toruń', near: undefined });
  expect(input['aria-describedby']).toBeUndefined();
  expect(input.accessibilityHint).toBeUndefined();
  expect(messages.has(t.catalog.locationFailed)).toBe(false);
  expect(messages.get(t.catalog.noMatch)?.role).toBe('status');
  await press(t.catalog.clearLanguages);
  expect(input.value).toBe('');
  expect(messages.has(fill(t.catalog.found, { n: '0' }))).toBe(true);
  expect(actions.has(t.catalog.searchGo)).toBe(true);
});

it('does not append a late second page or restore pagination after filtering to zero open salons', async () => {
  let finish!: (page: PublicSalonDirectory) => void;
  const first = { ...result, total: 51, pageCount: 2, openNowCount: 1 };
  directory
    .mockResolvedValueOnce(first)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(empty);
  await mount();
  await press(t.catalog.more);
  expect(directory.mock.calls[1]?.[0]).toMatchObject({ page: 2, openNow: false });
  await act(async () => filters.onPress());
  await press(t.catalog.openNow + ' (1)');
  expect(directory.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(directory.mock.calls[2]?.[0]).toMatchObject({ page: 1, openNow: true });
  expect(messages.has(t.catalog.openNowEmpty)).toBe(true);
  await act(async () =>
    finish({ ...first, page: 2, items: [{ ...first.items[0]!, slug: 'late' }] }),
  );
  expect(list.data).toEqual([]);
  expect(messages.get(t.catalog.openNowEmpty)?.role).toBe('status');
  expect(actions.has(t.catalog.more)).toBe(false);
  expect(actions.has(t.catalog.openNow + ' ×')).toBe(true);
  expect(directory).toHaveBeenCalledTimes(3);
});
