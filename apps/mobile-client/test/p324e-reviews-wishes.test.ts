import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { applyReviewPage, salonReviewSummary, staffChip, starChips } from '../src/salonReviews';
import {
  answeredWishChoices,
  asksWishes,
  drinkChoices,
  NO_WISHES,
  readWishPhoto,
  remainingWishUploads,
  wishesSummary,
  wishesToSend,
  type VisitWishes,
} from '../src/wishes';

it.each([
  ['pl', '4,5', 'opinie'],
  ['en', '4.5', 'reviews'],
  ['uk', '4,5', 'відгуків'],
  ['ru', '4,5', 'отзывов'],
] as const)('keeps the localized label before the review count in %s', (locale, average, label) => {
  for (const count of [0, 1, 2, 5, 11, 12, 13, 14, 22]) {
    expect(
      salonReviewSummary({ enabled: true, count, average: 4.5 }, DICTIONARIES[locale], locale),
    ).toBe(count ? `★ ${average} · ${label}: ${count}` : null);
  }
});

it('keeps loaded reviews on an empty continuation and clears them on an empty refresh', () => {
  const shown = [{ id: 'a', createdAt: '2026-12-29T00:00:00Z' }] as Parameters<
    typeof applyReviewPage
  >[0];
  expect(applyReviewPage(shown, { items: [], nextBefore: 'a' }, 'a')).toEqual({
    items: shown,
    next: null,
  });
  expect(applyReviewPage(shown, { items: [], nextBefore: null })).toEqual({
    items: [],
    next: null,
  });
  expect(starChips([], null)).toEqual([]);
});

it('does not print missing names or negative counts on a specialist chip', () => {
  const staff = { average: 4.5, count: -1 } as Parameters<typeof staffChip>[0];
  expect(staffChip(staff, 'en')).toBe('★ 4.5');
});

it('ignores invalid star counts even for the selected rating', () => {
  expect(starChips([1, -1, 0, 0.5, 0], 2)).toEqual([
    { rating: 2, label: '★ 2 (0)' },
    { rating: 1, label: '★ 1 (1)' },
  ]);
});

const empty = { mood: false, drinks: [], note: false };
it('needs no answers for an empty list of questions', () => {
  expect(asksWishes(empty)).toBe(false);
  expect(drinkChoices(empty)).toEqual([]);
  expect(answeredWishChoices(NO_WISHES, empty)).toBe(true);
  expect(wishesSummary({ wishes: NO_WISHES, wishQuestions: empty }, DICTIONARIES.en)).toBe('');
});

it('normalizes missing or obsolete moods before saving and advancing', () => {
  const questions = { ...empty, mood: true };
  for (const draft of [{}, { mood: 'old' }] as unknown as VisitWishes[]) {
    expect(wishesToSend(draft, questions)).toStrictEqual(NO_WISHES);
    expect(answeredWishChoices(draft, questions)).toBe(false);
  }
});

it('falls back to the menu when the saved drink name is blank', () => {
  const wishQuestions = { ...empty, drinkMenu: [{ id: 'a', name: 'Tea', photoUrl: null }] };
  expect(
    wishesSummary(
      { wishQuestions, wishes: { ...NO_WISHES, drinkId: 'a', drinkName: '  ', note: '  OK ' } },
      DICTIONARIES.en,
    ),
  ).toBe('Tea, OK');
});

it('retries reading the same photo after a network failure', async () => {
  const offline = new TypeError('offline');
  const fetchPhoto = vi
    .fn()
    .mockRejectedValueOnce(offline)
    .mockResolvedValueOnce(new Response('photo'));
  vi.stubGlobal('fetch', fetchPhoto);
  try {
    const asset = { uri: 'file:///photo.jpg' };
    const { signal } = new AbortController();
    await expect(readWishPhoto(asset, signal)).rejects.toBe(offline);
    expect(await (await readWishPhoto(asset, signal)).text()).toBe('photo');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('only skips a pending upload when a new photo has a usable id', () => {
  const pending = ['a', 'b'].map((uri) => ({ uri, width: 1, height: 1 }));
  for (const refreshed of [[], [{ id: 'old' }], [{ id: ' ' }], [{}]] as { id: string }[][]) {
    expect(remainingWishUploads(pending, ['old'], refreshed)).toEqual(pending);
  }
  expect(remainingWishUploads(pending, ['old'], [{ id: 'new' }])).toEqual(pending.slice(1));
});
