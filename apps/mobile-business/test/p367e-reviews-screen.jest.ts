import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type SalonReviews } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { pl } from '../src/locales/pl';
import { REPLY_LIMIT, type Review } from '../src/reviews';
import { reportWords } from '../src/screens/reportWords';
import { invalidateReviewPages, ReviewsScreen } from '../src/screens/ReviewsScreen';

type Control = {
  children?: ReactNode;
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
  createdAt: '2026-11-05T08:00:00Z',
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
const original = { ...review, reply: 'Thank you!', repliedAt: '2026-11-05T09:00:00Z' };

function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const reviews = jest
    .spyOn(api, 'reviews')
    .mockResolvedValue({ ...page, items: [original], unanswered: 0 });
  const publish = jest.spyOn(api, 'replyToReview').mockResolvedValue(original);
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
  return { reviews, publish, open, salon };
}

async function press(label: string) {
  await act(async () => {
    await control(label).onPress!();
  });
}

function change(text: string) {
  act(() => control(r.replyLabel).onChangeText!(text));
}

it('refreshes cached pages when a new review notification is opened', async () => {
  const { open, reviews, salon } = setup();
  await open();
  act(() => root.render(null));
  await open();
  expect(reviews).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  invalidateReviewPages(salon);
  await open();
  expect(reviews).toHaveBeenCalledTimes(2);
});

it('replaces a failed initial load with an empty status after refresh', async () => {
  const { open, reviews } = setup();
  reviews.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
    ...page,
    items: [],
    count: 0,
    average: null,
    unanswered: 0,
    stars: [0, 0, 0, 0, 0],
  });
  await open();
  expect([...mounted].some((p) => p.children === r.none)).toBe(false);
  await press(pl.day.refresh);
  expect(reviews).toHaveBeenCalledTimes(2);
  expect([...mounted]).toContainEqual(
    expect.objectContaining({ role: 'status', children: r.none }),
  );
  for (const label of [pl.day.refresh, r.reply, r.replyChange, r.more])
    expect([...mounted].some((p) => p.accessibilityLabel === label)).toBe(false);
});

it('keeps a very long edit scrollable at 320px and restores the published reply on cancel', async () => {
  const { open, publish } = setup();
  await open();
  await press(r.replyChange);
  const text = 'Ł'.repeat(REPLY_LIMIT * 10);
  change(text);
  await press(r.replySave);
  expect(control(r.replyLabel)).toMatchObject({
    value: text,
    multiline: true,
    scrollEnabled: true,
    'aria-invalid': true,
    'aria-describedby': 'reply-error-' + review.id,
    accessibilityHint: text.length + ' / ' + REPLY_LIMIT,
  });
  await press(r.replyCancel);
  expect(control(r.replyLabel + ': ' + original.reply)).toMatchObject({ accessible: true });
  expect([...mounted]).toContainEqual(
    expect.objectContaining({
      style: expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' }),
      children: [
        expect.objectContaining({ props: expect.objectContaining({ label: r.replyChange }) }),
        expect.objectContaining({ props: expect.objectContaining({ label: r.replyRemove }) }),
      ],
    }),
  );
  await press(r.replyChange);
  expect(control(r.replyLabel)).toMatchObject({ value: original.reply, 'aria-invalid': false });
  expect(publish).not.toHaveBeenCalled();
});

it('checks older pages once on double retry and saves the corrected edit with the original version', async () => {
  const { open, reviews, publish } = setup();
  const reply = 'Updated reply';
  const saved = {
    ...original,
    reply,
    updatedAt: '2026-11-07T10:00:00Z',
    repliedAt: '2026-11-07T10:00:00Z',
  };
  publish.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(saved);
  await open();
  await press(r.replyChange);
  change('First edit');
  await press(r.replySave);
  expect(control(r.replyLabel)).toMatchObject({
    value: 'First edit',
    editable: true,
    accessibilityHint: pl.error.network,
  });
  change(reply);
  expect(control(r.replyLabel)).toMatchObject({ 'aria-invalid': false });
  let finish!: (value: SalonReviews) => void;
  reviews
    .mockResolvedValueOnce({ ...page, items: [{ ...review, id: 'newer' }], nextBefore: 'older' })
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
  const retry = control(r.replySave).onPress!;
  await act(async () => {
    void retry();
    void retry();
  });
  expect(reviews).toHaveBeenCalledTimes(3);
  expect(reviews.mock.calls[2]?.[2]).toMatchObject({ before: 'older' });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(control(r.replySave)).toMatchObject({
    accessibilityState: { busy: true, disabled: true },
  });
  await act(async () => finish({ ...page, items: [original], unanswered: 0 }));
  expect(publish).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenLastCalledWith('org', 'loc', review.id, reply, {
    expectedUpdatedAt: original.updatedAt,
    expectedRepliedAt: original.repliedAt,
  });
  expect(control(r.replyLabel + ': ' + reply)).toMatchObject({ accessible: true });
  expect([...mounted].some((p) => p.accessibilityLabel === r.replySave)).toBe(false);
});

it('N97: reports a review once with a reason, and not one that is already hidden', async () => {
  const { open, reviews } = setup();
  const send = jest.spyOn(BusinessApi.prototype, 'reportReview').mockRejectedValueOnce(new Error());
  reviews.mockResolvedValue({ ...page, items: [review, { ...review, id: 'gone', hidden: true }] });
  const w = reportWords.pl;
  await open();
  await press(w.report);
  await press(w.send);
  expect(send).not.toHaveBeenCalled();
  await press(w.reasons.offensive);
  act(() => control(w.details).onChangeText!(' Obraża '));
  await press(w.send);
  send.mockResolvedValue(undefined);
  await press(w.send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith('org', 'loc', {
    reviewId: 'review',
    reason: 'offensive',
    text: 'Obraża',
  });
  expect([...mounted].filter((p) => p.accessibilityLabel === w.report)).toHaveLength(0);
});
