import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type VisitReview } from '../src/api';
import { fill } from '../src/i18n';
import { pl } from '../src/locales/pl';
import { ReviewCard } from '../src/ReviewCard';

type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  'aria-label'?: string;
  error?: string;
  value?: string;
  onChangeText?: (value: string) => void;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: MockGroup,
  Text: MockControl,
  Pressable: MockControl,
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: MockControl, FieldInput: MockControl }));
jest.mock('../src/FormFeedback', () => ({ FieldGroup: MockGroup, FormFeedback: () => null }));
jest.mock('../src/storage', () => ({ tokenStore: {} }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const r = pl.review;
const star = (n: number) => fill(r.outOf, { n: String(n) });
const press = (label: string) =>
  act(async () => {
    const button = [...mounted].find((p) => p.label === label || p.accessibilityLabel === label);
    button!.onPress!();
  });
const input = () => [...mounted].find((p) => p.onChangeText)!;
const typeText = (value: string) => act(async () => input().onChangeText!(value));
const empty: VisitReview = { canReview: true, review: null, reviewUntil: null };
async function openCard(missing = false) {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'visitReview');
  if (missing) read.mockRejectedValue(new ApiError(404, 'Not found'));
  else read.mockResolvedValue(empty);
  const write = jest.spyOn(api, 'writeReview').mockImplementation(async (_id, rating, text) => ({
    ...empty,
    review: { rating, text, reply: null, repliedAt: null, createdAt: '', updatedAt: '' },
  }));
  await act(async () => {
    root.render(
      createElement(ReviewCard, { api, t: pl, locale: 'pl', visitId: 'v1', staffName: 'Anna' }),
    );
  });
  expect(read).toHaveBeenCalledWith('v1');
  return write;
}

it.each([1, 2, 3, 4, 5])(
  'shows the saved rating %i after submitting an empty comment',
  async (rating) => {
    const write = await openCard();
    await press(star(rating));
    await press(r.send);
    expect(write.mock.calls).toEqual([['v1', rating, '', undefined]]);
    expect([...mounted]).toContainEqual(expect.objectContaining({ 'aria-label': star(rating) }));
    expect(input()).toBeUndefined();
  },
);

it('edits the same visit and clears its previous comment without losing the updated rating', async () => {
  const write = await openCard();
  await press(star(2));
  await typeText('  💇🏽‍♀️  ');
  await press(r.send);
  expect([...mounted].map((p) => p.children)).toContain('💇🏽‍♀️');
  await press(r.change);
  expect(input().value?.trim()).toBe('💇🏽‍♀️');
  await press(star(4));
  await typeText('  ');
  await press(r.send);
  expect(write.mock.calls).toEqual([
    ['v1', 2, '💇🏽‍♀️', undefined],
    ['v1', 4, '', undefined],
  ]);
  expect([...mounted].map((p) => p.children)).not.toContain('💇🏽‍♀️');
  expect([...mounted]).toContainEqual(expect.objectContaining({ 'aria-label': star(4) }));
});

it('rejects oversized drafts and preserves the final emoji at the trimmed UTF-16 limit', async () => {
  const write = await openCard();
  await press(star(3));
  const limit = 'a'.repeat(998) + '😊';
  for (const draft of ['😊'.repeat(10000), 'a' + limit]) {
    await typeText(draft);
    await press(r.send);
    expect(input().error).toBe(r.badText);
    expect(input().value).toBe(draft);
    expect(write).not.toHaveBeenCalled();
  }
  await typeText(' ' + limit + ' ');
  expect(input().error).toBeUndefined();
  await press(r.send);
  expect(write.mock.calls).toEqual([['v1', 3, limit, undefined]]);
  expect([...mounted].map((p) => p.children)).toContain(limit);
});

it('offers no review controls when the visit does not exist', async () => {
  const write = await openCard(true);
  expect(mounted.size).toBe(0);
  expect(write).not.toHaveBeenCalled();
});
