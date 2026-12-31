import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type VisitReview } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ReviewCard } from '../src/ReviewCard';

const t = DICTIONARIES.en;
const saved: VisitReview = {
  canReview: true,
  reviewUntil: null,
  review: {
    rating: 4,
    text: 'Good',
    private: true,
    reply: null,
    repliedAt: null,
    createdAt: '',
    updatedAt: '',
  },
};
const buttons = new Map<string, () => void>();
let chooseStar: (() => void) | undefined;
let thanks = false;
let retry: (() => void) | undefined;
let input: { value: string; onChangeText(value: string): void };
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => {
    if (children === t.review.thanks) thanks = true;
    return null;
  },
  Pressable: ({ role, onPress }: { role?: string; onPress: () => void }) => {
    if (role === 'radio') chooseStar = onPress;
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    buttons.set(label, onPress);
    return null;
  },
  FieldInput: (props: typeof input) => {
    input = props;
    return null;
  },
}));
vi.mock('../src/FormFeedback', () => ({
  FieldGroup: ({ children }: { children: ReactNode }) => children,
  FormFeedback: ({ failure }: { failure: { retry?: () => void } | null }) => {
    retry = failure?.retry;
    return null;
  },
}));

let root: Root;
let api: ClientApi;
beforeEach(() => {
  buttons.clear();
  chooseStar = undefined;
  thanks = false;
  retry = undefined;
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
  api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function openCard() {
  await act(async () =>
    root.render(
      createElement(ReviewCard, {
        api,
        t,
        locale: 'en',
        visitId: 'v',
        staffName: 'Anna',
      }),
    ),
  );
}

it.each([
  { canReview: true },
  {},
  { ...saved, canReview: 'false' },
  { ...saved, review: { ...saved.review, private: 'false' } },
  { ...saved, review: { ...saved.review, text: undefined } },
  { ...saved, review: { ...saved.review, rating: 6 } },
  { ...saved, review: { ...saved.review, rating: 2.5 } },
  { ...saved, review: { ...saved.review, text: {} } },
  { ...saved, review: { ...saved.review, reply: [] } },
])('retries an invalid response %j without offering to overwrite a review', async (invalid) => {
  const read = vi
    .spyOn(api, 'visitReview')
    .mockResolvedValueOnce(invalid as unknown as VisitReview)
    .mockResolvedValue(saved);
  await openCard();
  expect(buttons.size).toBe(0);
  expect(retry).toBeDefined();
  await act(async () => retry!());
  expect(read).toHaveBeenCalledTimes(2);
  expect(buttons.has(t.review.change)).toBe(true);
});

it('keeps the private draft for retry when a save returns no review', async () => {
  vi.spyOn(api, 'visitReview').mockResolvedValue(saved);
  const write = vi
    .spyOn(api, 'writeReview')
    .mockResolvedValueOnce({ ...saved, review: null })
    .mockResolvedValue(saved);
  await openCard();
  await act(async () => buttons.get(t.review.change)!());
  await act(async () => input.onChangeText('Updated'));
  buttons.delete(t.review.change);
  await act(async () => buttons.get(t.review.send)!());
  expect(retry).toBeDefined();
  expect(input.value).toBe('Updated');
  await act(async () => retry!());
  expect(write.mock.calls).toEqual(Array(2).fill(['v', 4, 'Updated', true]));
  expect(buttons.has(t.review.change)).toBe(true);
});

it('acknowledges a successful first submission with an explicit null review', async () => {
  const empty = { canReview: true, reviewUntil: null, review: null };
  vi.spyOn(api, 'visitReview').mockResolvedValue(empty);
  vi.spyOn(api, 'writeReview').mockResolvedValue(empty);
  await openCard();
  await act(async () => chooseStar!());
  await act(async () => buttons.get(t.review.send)!());
  expect(thanks).toBe(true);
  expect(retry).toBeUndefined();
});
