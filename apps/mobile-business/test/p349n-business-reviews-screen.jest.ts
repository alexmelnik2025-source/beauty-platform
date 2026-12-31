import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type SalonReviews } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { pl } from '../src/locales/pl';
import { REPLY_LIMIT, type Review } from '../src/reviews';
import { ReviewsScreen } from '../src/screens/ReviewsScreen';

type Control = {
  children?: ReactNode;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  accessibilityLabel?: string;
  onPress?: () => Promise<void>;
  onChangeText?: (text: string) => void;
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
const review: Review = {
  id: 'review',
  rating: 5,
  text: null,
  staffId: 'st',
  staffName: 'Kasia',
  serviceName: 'Cut',
  appointmentId: 'visit',
  visitStartAt: '2026-11-04T10:00:00Z',
  customerId: 'client',
  customerName: 'Anna',
  reply: null,
  repliedAt: null,
  createdAt: '2026-11-05T10:00:00Z',
  updatedAt: '2026-11-05T10:00:00Z',
};
const page: SalonReviews = {
  enabled: true,
  count: 1,
  average: 5,
  stars: [0, 0, 0, 0, 1],
  unanswered: 1,
  staff: [],
  services: [],
  items: [review],
  nextBefore: null,
};
const saved = { ...review, reply: 'Dziękujemy!', repliedAt: '2026-11-06T10:00:00Z' };

function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const reviews = jest.spyOn(api, 'reviews').mockResolvedValue(page);
  const publish = jest.spyOn(api, 'replyToReview').mockResolvedValue(saved);
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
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
  return { reviews, publish, open };
}

async function edit(text: string) {
  await act(async () => {
    await control(r.reply).onPress!();
  });
  act(() => {
    control(r.replyLabel).onChangeText!(text);
  });
}
async function save() {
  await act(async () => {
    await control(r.replySave).onPress!();
  });
}

it('announces no reviews only after the last empty page loads', async () => {
  const { open, reviews } = setup();
  let resolve!: (page: SalonReviews) => void;
  reviews.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await open();
  expect(control(pl.loading)).toMatchObject({
    accessibilityRole: 'progressbar',
    accessibilityState: { busy: true },
  });
  expect([...mounted].some((p) => p.children === r.none)).toBe(false);
  await act(async () =>
    resolve({ ...page, count: 0, average: null, stars: [0, 0, 0, 0, 0], unanswered: 0, items: [] }),
  );
  expect([...mounted]).toContainEqual(
    expect.objectContaining({ role: 'status', children: r.none }),
  );
  for (const label of [pl.loading, r.more, r.reply])
    expect([...mounted].some((p) => p.accessibilityLabel === label)).toBe(false);
});

it.each([true, false])(
  'keeps the failed draft and checks before retrying (already saved: %s)',
  async (alreadySaved) => {
    const { open, reviews, publish } = setup();
    publish.mockRejectedValueOnce(new Error('offline'));
    await open();
    await edit(saved.reply);
    await save();
    expect(control(r.replyLabel)).toMatchObject({
      value: saved.reply,
      editable: true,
      'aria-invalid': true,
      accessibilityHint: pl.error.network,
    });
    expect(publish).toHaveBeenCalledTimes(1);
    reviews.mockResolvedValueOnce(alreadySaved ? { ...page, items: [saved], unanswered: 0 } : page);
    await save();
    expect(reviews).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(alreadySaved ? 1 : 2);
    if (!alreadySaved) expect(publish.mock.calls[1]).toEqual(publish.mock.calls[0]);
    expect(control(`${r.replyLabel}: ${saved.reply}`)).toMatchObject({ accessible: true });
    expect(control(r.replyChange).onPress).toBeDefined();
  },
);

it('rejects one extra character and publishes the full multiline reply at the limit', async () => {
  const { open, publish, reviews } = setup();
  const comment = 'Great service!\n'.repeat(60);
  reviews.mockResolvedValueOnce({ ...page, items: [{ ...review, text: comment }] });
  const text = 'Thank you!\n'.padEnd(REPLY_LIMIT, 'A');
  publish.mockResolvedValue({ ...saved, text: comment, reply: text });
  await open();
  await edit(text + '!');
  await save();
  expect(publish).not.toHaveBeenCalled();
  expect(control(r.replyLabel)).toMatchObject({
    multiline: true,
    scrollEnabled: true,
    value: text + '!',
    accessibilityHint: `${REPLY_LIMIT + 1} / ${REPLY_LIMIT}`,
    'aria-invalid': true,
  });
  act(() => {
    control(r.replyLabel).onChangeText!(text);
  });
  expect(control(r.replyLabel)).toMatchObject({ 'aria-invalid': false });
  await save();
  expect(publish).toHaveBeenCalledWith('org', 'loc', review.id, text, {
    expectedRepliedAt: null,
    expectedUpdatedAt: review.updatedAt,
  });
  for (const content of [comment, text]) {
    const paragraph = [...mounted].find((p) => p.children === content);
    expect(paragraph).toBeDefined();
    expect(paragraph!.numberOfLines).toBeUndefined();
    expect(paragraph!.allowFontScaling).not.toBe(false);
  }
});

it('publishes once on two immediate taps and restores the late result after leaving', async () => {
  const { open, publish } = setup();
  let resolve!: (value: Review) => void;
  publish.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await open();
  await edit(saved.reply);
  const press = control(r.replySave).onPress!;
  act(() => {
    void press();
    void press();
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(control(r.replySave)).toMatchObject({
    accessibilityState: { busy: true, disabled: true },
  });
  expect(control(r.replyLabel)).toMatchObject({ editable: false });
  act(() => root.render(null));
  await open();
  expect(control(pl.loading)).toMatchObject({ accessibilityRole: 'progressbar' });
  await act(async () => resolve(saved));
  expect(control(`${r.replyLabel}: ${saved.reply}`)).toMatchObject({ accessible: true });
  expect([...mounted].some((p) => p.accessibilityLabel === r.replyLabel)).toBe(false);
  expect(publish).toHaveBeenCalledTimes(1);
});
