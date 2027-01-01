import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type SalonReviews } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { pl } from '../src/locales/pl';
import { type Review } from '../src/reviews';
import { ReviewsScreen } from '../src/screens/ReviewsScreen';

type Control = {
  children?: ReactNode;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  accessibilityLabel?: string;
  onPress?: () => Promise<void>;
  style?: import('react-native').ViewStyle;
  role?: string;
};
const mounted = new Set<Control>();
function useMounted(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockView(props: Control) {
  useMounted(props);
  return props.children;
}
function MockText(props: Control) {
  useMounted(props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: MockView,
  FlatList: ({
    data,
    renderItem,
    ListEmptyComponent,
    ListHeaderComponent,
    ListFooterComponent,
  }: {
    data: Review[];
    renderItem: (row: { item: Review }) => ReactNode;
    ListEmptyComponent: ReactNode;
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) =>
    createElement(
      Fragment,
      null,
      ListHeaderComponent,
      data.length
        ? data.map((item) => createElement(Fragment, { key: item.id }, renderItem({ item })))
        : ListEmptyComponent,
      ListFooterComponent,
    ),
  Pressable: MockView,
  Text: MockText,
  TextInput: MockText,
  ActivityIndicator: () => null,
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

const r = pl.reviews;
function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const reviews = jest.spyOn(api, 'reviews').mockResolvedValue(empty);

  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'staff' as const,
    city: 'Warsaw',
    currency: 'PLN',
    orgName: 'Org',
    locationName: 'Salon',
  };
  const store = createDraftStore();
  const open = () =>
    act(async () => {
      root.render(
        createElement(FormDrafts, {
          store,
          children: createElement(ReviewsScreen, {
            api,
            salon,
            t: pl,
            locale: 'pl',
            timeZone: 'Europe/Warsaw',
            onBack: jest.fn(),
          }),
        }),
      );
    });
  return { reviews, open };
}

const empty: SalonReviews = {
  enabled: true,
  count: 0,
  average: null,
  stars: [0, 0, 0, 0, 0],
  unanswered: 0,
  staff: [],
  services: [],
  items: [],
  nextBefore: null,
};

function hasText(text: string) {
  return [...mounted].some((p) => p.children === text);
}
async function press(label: string) {
  await act(async () => {
    await control(label).onPress!();
  });
}

it('waits for the end of pagination before announcing an empty list', async () => {
  const { reviews, open } = setup();
  reviews.mockResolvedValueOnce({ ...empty, nextBefore: 'older' });
  await open();
  expect(hasText(r.none)).toBe(false);
  await press(r.more);
  expect(reviews.mock.calls[1]?.[2]).toMatchObject({ before: 'older' });
  expect([...mounted]).toContainEqual(
    expect.objectContaining({ role: 'status', children: r.none }),
  );
  expect([...mounted].some((p) => p.accessibilityLabel === r.more)).toBe(false);
});

it('keeps an anonymous unrated review readable at 320px with double font scaling', async () => {
  const { reviews, open } = setup();
  const text = 'Ł'.repeat(4096) + '\nLast line';
  const item = { id: 'anonymous', text, serviceName: 'Cut', staffName: 'Kasia' } as Review;
  reviews.mockResolvedValueOnce({ ...empty, items: [item] });
  await open();
  expect(hasText(r.none)).toBe(false);
  expect(hasText('☆☆☆☆☆')).toBe(true);
  const group = [...mounted].find((p) => p.role === 'group');
  const line = group?.accessibilityLabel;
  expect(line).toBeDefined();
  expect(line).toContain(r.removedClient);
  expect(line).toContain('Cut');
  expect(line).toContain('Kasia');
  expect(line).not.toMatch(/undefined|null/);
  for (const content of [text, line]) {
    const paragraph = [...mounted].find((p) => p.children === content);
    expect(paragraph).toBeDefined();
    expect(paragraph!.numberOfLines).toBeUndefined();
    expect(paragraph!.allowFontScaling).not.toBe(false);
    for (const style of [paragraph!.style, group?.style]) {
      expect(style?.height).toBeUndefined();
      expect(style?.maxHeight).toBeUndefined();
    }
  }
});

it('ignores a late five-star response after the specialist switches to four stars', async () => {
  const { reviews, open } = setup();
  const four = { id: 'four', rating: 4, text: 'Four stars' } as Review;
  const five = { id: 'five', rating: 5, text: 'Five stars' } as Review;
  const page = { ...empty, items: [four, five], stars: [0, 0, 0, 1, 1], count: 2, average: 4.5 };
  let finish!: (page: SalonReviews) => void;
  reviews
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ ...page, items: [four], count: 1, average: 4 });
  await open();
  await press(r.options);
  const filters = [...mounted].find(
    (p) => p.role === 'group' && 'aria-label' in p && p['aria-label'] === r.byStars,
  );
  expect(filters?.style?.flexWrap).toBe('wrap');
  await press('★ 5 (1)');
  await press('★ 4 (1)');
  expect(reviews.mock.calls.map((call) => call[2]?.rating)).toEqual([undefined, 5, 4]);
  expect(hasText('Four stars')).toBe(true);
  expect(hasText('Five stars')).toBe(false);
  await act(async () => finish({ ...page, items: [five], count: 1, average: 5 }));
  expect(hasText('Four stars')).toBe(true);
  expect(hasText('Five stars')).toBe(false);
  expect(control('★ 4 (1)')).toMatchObject({ accessibilityState: { selected: true } });
});
