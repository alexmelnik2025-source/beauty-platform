import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  useImperativeHandle,
  type Ref,
  act,
  createElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type PublicReviews, type PublicGiftVoucher } from '../src/api';
import { pl } from '../src/locales/pl';
import { SalonReviews } from '../src/screens/SalonReviews';
import { VoucherCheck } from '../src/screens/VoucherCheck';

// Track mounted controls and text, including memoized rows that survive a failed read.
type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  value?: string;
  onChangeText?: (code: string) => void;
  'aria-invalid'?: boolean;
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
const mockScrollToEnd = jest.fn();
const mockAvoidance = jest.fn();
function MockSheet({
  children,
  ref,
  onLayout,
}: Control & { ref?: Ref<unknown>; onLayout?: () => void }) {
  useImperativeHandle(ref, () => ({ scrollToEnd: mockScrollToEnd }));
  useLayoutEffect(() => onLayout?.(), [onLayout]);
  return children;
}
function MockInput(props: Control & { ref?: Ref<unknown> }) {
  useImperativeHandle(props.ref, () => ({ isFocused: () => true, focus: jest.fn() }));
  return createElement(MockControl, props);
}
function MockAvoidance({ children, behavior }: Control & { behavior?: string }) {
  mockAvoidance(behavior);
  return children;
}
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: MockGroup,
  useKeyboardFooter: () => ({ inset: 0 }),
}));
jest.mock('../src/storage', () => ({ tokenStore: {} }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: MockGroup,
  Modal: MockGroup,
  Platform: { OS: 'android' },
  ScrollView: MockSheet,
  KeyboardAvoidingView: MockAvoidance,
  Text: MockControl,
  TextInput: MockInput,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: MockGroup,
  Button: MockControl,
  Pressable: MockControl,
  ErrorText: MockControl,
}));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
const render = (screen: typeof SalonReviews | typeof VoucherCheck, slug: string) =>
  act(async () => {
    root.render(createElement(screen, { api, t: pl, locale: 'pl', slug }));
  });
const texts = () => Array.from(mounted, (p) => p.children);
const press = (label: string) =>
  act(async () => {
    const control = [...mounted].find((p) => p.label === label || p.accessibilityLabel === label);
    control!.onPress!();
  });
const field = () => [...mounted].find((p) => p.onChangeText)!;
const typeCode = (code: string) => act(async () => field().onChangeText!(code));
const timeout = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  jest.useFakeTimers();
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
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const review = {
  id: 'first',
  text: 'First review',
  rating: 5,
  createdAt: '2026-12-01T10:00:00Z',
  staffId: 'ewa',
  staffName: 'Ewa',
  serviceName: 'Cut',
  reply: null,
  repliedAt: null,
};
const second = { ...review, id: 'second', text: 'Second review', rating: 4 };
const page: PublicReviews = {
  enabled: true,
  count: 2,
  average: 4.5,
  stars: [0, 0, 0, 1, 1],
  staff: [],
  items: [review],
  nextBefore: 'first',
};
const older = { ...page, items: [second], nextBefore: null };

it('offers a retry instead of an empty salon and ignores the expired first page', async () => {
  const late = deferred<PublicReviews>();
  const read = jest
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(page);
  await render(SalonReviews, 'initial');
  await timeout();
  expect(texts()).toContain(pl.error.network);
  expect(texts()).not.toContain(pl.salonReviews.empty);
  await press(pl.retry);
  await act(async () => late.resolve(older));
  expect(read.mock.calls).toEqual([
    ['initial', {}],
    ['initial', {}],
  ]);
  expect(texts()).toContain(review.text);
  expect(texts()).not.toContain(second.text);
  expect(texts()).not.toContain(pl.error.network);
});

it('keeps visible reviews and retries the same cursor without duplicating an overlapping row', async () => {
  const read = jest
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(page)
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ ...older, items: [review, second] });
  await render(SalonReviews, 'pagination');
  await press(pl.salonReviews.more);
  expect(texts()).toContain(pl.error.network);
  expect(texts()).toContain(review.text);
  expect(texts()).not.toContain(pl.salonReviews.empty);
  await press(pl.retry);
  expect(read.mock.calls.slice(1)).toEqual([
    ['pagination', { before: 'first' }],
    ['pagination', { before: 'first' }],
  ]);
  for (const row of [review, second])
    expect(texts().filter((text) => text === row.text)).toHaveLength(1);
  expect(texts()).not.toContain(pl.error.network);
});

it('ignores a late page after switching salons', async () => {
  const late = deferred<PublicReviews>();
  jest
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(older);
  await render(SalonReviews, 'previous');
  await render(SalonReviews, 'current');
  await act(async () => late.resolve(page));
  expect(texts()).toContain(second.text);
  expect(texts()).not.toContain(review.text);
});

it('keeps the latest star filter when the previous filter finishes last', async () => {
  const late = deferred<PublicReviews>();
  const read = jest
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(older);
  await render(SalonReviews, 'filters');
  await press('★ 5 (1)');
  await press('★ 4 (1)');
  await act(async () => late.resolve(page));
  expect(read.mock.calls.slice(1)).toEqual([
    ['filters', { rating: 5 }],
    ['filters', { rating: 4 }],
  ]);
  expect(texts()).toContain(second.text);
  expect(texts()).not.toContain(review.text);
});

const voucher: PublicGiftVoucher = {
  code: 'OLD12345',
  status: 'active',
  amountGrosze: 5000,
  balanceGrosze: 1500,
  currency: 'PLN',
  validUntil: null,
};
async function startLookup() {
  await render(VoucherCheck, 'studio');
  await press(pl.salon.voucherTitle);
  await typeCode(voucher.code);
  await press(pl.voucherCheck.check);
}

it('keeps the code after timeout and only marks it invalid for a missing voucher', async () => {
  const read = jest
    .spyOn(ClientApi.prototype, 'voucherBalance')
    .mockReturnValueOnce(new Promise(() => {}))
    .mockRejectedValueOnce(new ApiError(404, 'missing'));
  await startLookup();
  await timeout();
  expect(field().value).toBe(voucher.code);
  expect(field()['aria-invalid']).toBe(false);
  expect(texts()).toContain(pl.error.network);
  await press(pl.retry);
  expect(read.mock.calls).toEqual([
    ['studio', voucher.code],
    ['studio', voucher.code],
  ]);
  expect(field().value).toBe(voucher.code);
  expect(field()['aria-invalid']).toBe(true);
  expect(texts()).toContain('! ' + pl.voucherCheck.notFound);
  expect(texts()).not.toContain(pl.error.network);
});

it('never shows the old balance after editing the code, even when the new lookup stalls', async () => {
  const late = deferred<PublicGiftVoucher>();
  jest
    .spyOn(ClientApi.prototype, 'voucherBalance')
    .mockReturnValueOnce(late.promise)
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce({ ...voucher, code: 'NEW12345', balanceGrosze: 2200 });
  await startLookup();
  await typeCode('NEW12345');
  await press(pl.voucherCheck.check);
  await act(async () => late.resolve(voucher));
  expect(texts()).not.toContain(pl.voucherCheck.payAtSalon);
  await timeout();
  expect(field().value).toBe('NEW12345');
  expect(texts()).toContain(pl.error.network);
  await press(pl.retry);
  expect(texts()).toContainEqual(expect.stringMatching(/22\s*zł/));
  expect(texts()).not.toContainEqual(expect.stringMatching(/15\s*zł/));
});

it('keeps the new balance when the old code times out after a successful lookup', async () => {
  const read = jest
    .spyOn(ClientApi.prototype, 'voucherBalance')
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce({ ...voucher, code: 'NEW12345', balanceGrosze: 2200 });
  await startLookup();
  await typeCode('NEW12345');
  await press(pl.voucherCheck.check);
  expect(read).toHaveBeenLastCalledWith('studio', 'NEW12345');
  expect(texts()).toContainEqual(expect.stringMatching(/22\s*zł/));
  await timeout();
  expect(field()).toBeUndefined();
  expect(texts()).toContainEqual(expect.stringMatching(/22\s*zł/));
  expect(texts()).not.toContain(pl.error.network);
});

it('pads the Android voucher sheet and reveals the focused code and action on layout', async () => {
  mockScrollToEnd.mockClear();
  mockAvoidance.mockClear();
  await render(VoucherCheck, 'studio');
  await press(pl.salon.voucherTitle);
  expect(mockAvoidance).toHaveBeenCalledWith('padding');
  expect(mockScrollToEnd).toHaveBeenCalledWith({ animated: false });
});
