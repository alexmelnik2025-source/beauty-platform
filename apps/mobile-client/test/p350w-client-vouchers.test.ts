import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ClientVoucher, type ClientVoucherAdded } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VoucherCheck } from '../src/screens/VoucherCheck';
import { VouchersView } from '../src/screens/VouchersView';
import { walletWords } from '../src/screens/walletWords';
import { buyWords } from '../src/screens/voucher/buyWords';

type Control = {
  children?: ReactNode;
  role?: string;
  title?: string;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  nativeID?: string;
  error?: string;
  value?: string;
  disabled?: boolean;
  onChangeText?: (code: string) => void;
  onPress?: () => void;
  style?: { flexDirection?: string }[];
};

// Keep only mounted controls so stale labels cannot satisfy assertions after a retry.
const mounted = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function ControlStub(props: Control) {
  useControl(props);
  return null;
}
function Group(props: Control) {
  useControl(props);
  return props.children;
}
vi.mock('expo-secure-store', () => ({}));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 2 }),
  View: Group,
  Modal: Group,
  KeyboardAvoidingView: Group,
  ScrollView: Group,
  Text: ControlStub,
  TextInput: ControlStub,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/KeyboardSafe', () => ({ KeyboardSafe: Group, useKeyboardFooter: () => ({}) }));
vi.mock('../src/screens/SalonAction', () => ({ SalonAction: ControlStub }));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: ControlStub,
  Pressable: ControlStub,
  FieldInput: ControlStub,
  ErrorText: ControlStub,
  Card: Group,
}));

const t = DICTIONARIES.pl;
const v = t.voucherCheck;
const w = walletWords.pl;
const expired: ClientVoucher = {
  id: 'gift',
  salonName: 'Studio',
  code: 'ABCD1234',
  currency: 'PLN',
  amountGrosze: 5000,
  balanceGrosze: 1500,
  status: 'expired',
  soldDate: '2024-01-01',
  validUntil: '2024-02-29',
  gift: null,
  orderId: null,
  canGive: false,
  uses: [],
};
let root: ReturnType<typeof createRoot>;
let api: ClientApi;
beforeEach(() => {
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
    }) as unknown as HTMLElement,
  );
  api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const controls = () => [...mounted];
const texts = () => controls().map((p) => p.children);
const input = () => controls().find((p) => p.onChangeText && p.accessibilityLabel === v.code)!;
const edit = (code: string) => act(async () => input().onChangeText!(code));
const button = (label: string) =>
  controls().find(
    (p) => p.onPress && [p.title, p.label, p.a11yLabel, p.accessibilityLabel].includes(label),
  );
function press(label: string, twice = false) {
  const action = button(label)!;
  expect(action.disabled).not.toBe(true);
  return act(async () => {
    action.onPress!();
    if (twice) action.onPress!();
  });
}
async function wallet(items: ClientVoucher[] = []) {
  const onAdded = vi.fn();
  const onBuy = vi.fn();
  await act(async () =>
    root.render(
      createElement(VouchersView, {
        api,
        t,
        locale: 'pl',
        items,
        onAdded,
        onBuy,
        onOrder: vi.fn(),
        onSessionEnded: vi.fn(),
      }),
    ),
  );
  return { onAdded, onBuy };
}
async function openCheck() {
  await act(async () =>
    root.render(createElement(VoucherCheck, { api, t, locale: 'pl', slug: 'studio' })),
  );
  await press(t.salon.voucherTitle);
}

it('announces an empty wallet and keeps purchase and manual entry available', async () => {
  const { onBuy } = await wallet();
  expect(controls()).toContainEqual(expect.objectContaining({ role: 'status', children: w.empty }));
  expect(texts()).toContain(w.emptyHint);
  await press(buyWords.pl.buy);
  expect(onBuy).toHaveBeenCalledOnce();
  await press(w.add);
  await edit('   ');
  expect(button(w.submit)?.disabled).toBe(true);
});

it('keeps expired history collapsed until requested even with a remaining balance', async () => {
  await wallet([expired]);
  expect(texts()).not.toContain(w.empty);
  expect(texts()).toContain(v.statusExpired);
  expect(controls().some((p) => p.role === 'list')).toBe(false);
  await press(t.bonuses.showHistory);
  expect(texts()).toContainEqual(expect.arrayContaining([w.bought]));
  await press(t.bonuses.hideHistory);
  expect(controls().some((p) => p.role === 'list')).toBe(false);
});

it.each([400, 404])(
  'clears salon choices on rejection (%i) and removes the error on edit',
  async (status) => {
    const { onAdded } = await wallet();
    const add = vi
      .spyOn(api, 'addVoucher')
      .mockResolvedValueOnce({ voucher: null, chooseSalon: [{ locationId: 'a', name: 'Studio' }] })
      .mockRejectedValueOnce(new ApiError(status, 'private detail'));
    await press(w.add);
    await edit('abcd 1234');
    await press(w.submit);
    await press('Studio');
    expect(input().error).toBe(w.notAdded);
    expect(button('Studio')).toBeUndefined();
    expect(button(t.retry)).toBeUndefined();
    await edit('abcd 1235');
    expect(input().error).toBeUndefined();
    expect(onAdded).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledTimes(2);
  },
);

it('retries only the chosen salon once and closes entry on success', async () => {
  const { onAdded } = await wallet();
  const voucher = { ...expired, status: 'active' as const, validUntil: null };
  const add = vi
    .spyOn(api, 'addVoucher')
    .mockResolvedValueOnce({
      voucher: null,
      chooseSalon: [
        { locationId: 'a', name: 'North' },
        { locationId: 'b', name: 'South' },
      ],
    })
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce({ voucher, chooseSalon: [] });
  await press(w.add);
  await edit('abcd 1234');
  await press(w.submit);
  await press('South', true);
  expect(texts()).toContain(t.error.network);
  expect(input().value).toBe('abcd 1234');
  expect(onAdded).not.toHaveBeenCalled();
  await press(t.retry, true);
  expect(add.mock.calls).toEqual([
    ['ABCD1234', undefined],
    ['ABCD1234', 'b'],
    ['ABCD1234', 'b'],
  ]);
  expect(onAdded).toHaveBeenCalledExactlyOnceWith(voucher);
  expect(input()).toBeUndefined();
  expect(texts()).toContain(w.added);
  expect(button(t.retry)).toBeUndefined();
});

it('ignores a successful addition after leaving the wallet', async () => {
  const { onAdded } = await wallet();
  let resolve!: (value: ClientVoucherAdded) => void;
  const add = vi.spyOn(api, 'addVoucher').mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await press(w.add);
  await edit('abcd 1234');
  await press(w.submit, true);
  expect(add).toHaveBeenCalledOnce();
  await act(async () => root.render(null));
  await act(async () => resolve({ voucher: expired, chooseSalon: [] }));
  expect(onAdded).not.toHaveBeenCalled();
});

it('links a malformed code to its error without a lookup and clears both on edit', async () => {
  const read = vi.spyOn(ClientApi.prototype, 'voucherBalance');
  await openCheck();
  await edit('abcd/1234');
  await press(v.check);
  expect(read).not.toHaveBeenCalled();
  expect(input()['aria-invalid']).toBe(true);
  expect(input().accessibilityHint).toBe(v.notFound);
  const id = input()['aria-describedby'];
  expect(id).toBeTruthy();
  expect(controls().some((p) => p.nativeID === id)).toBe(true);
  await edit('abcd 1234');
  expect(input()['aria-invalid']).toBe(false);
  expect(input()['aria-describedby']).toBeUndefined();
  expect(input().accessibilityHint).toBeUndefined();
});

it('retries a failed lookup and stacks the expired result at 320px and 200% text', async () => {
  const read = vi
    .spyOn(ClientApi.prototype, 'voucherBalance')
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce(expired);
  await openCheck();
  await edit('abcd 1234');
  await press(v.check, true);
  expect(input().accessibilityHint).toBe(t.error.network);
  await press(t.retry, true);
  expect(read.mock.calls).toEqual([
    ['studio', 'ABCD1234'],
    ['studio', 'ABCD1234'],
  ]);
  expect(texts()).toContain(v.statusExpired);
  expect(texts()).toContainEqual(expect.stringContaining('29 lutego 2024'));
  expect(texts()).not.toContain(v.payAtSalon);
  expect(
    controls().some(
      (p) => Array.isArray(p.style) && p.style.some((s) => s?.flexDirection === 'column'),
    ),
  ).toBe(true);
  await press(v.another);
  expect(input().value).toBe('');
  expect(texts()).not.toContain(v.statusExpired);
});

it('offers a retry instead of showing an expired voucher without its expiry date', async () => {
  vi.spyOn(ClientApi.prototype, 'voucherBalance').mockResolvedValueOnce({
    ...expired,
    validUntil: null,
  });
  await openCheck();
  await edit('abcd 1234');
  await press(v.check);
  expect(texts()).not.toContain(v.noEnd);
  expect(texts()).not.toContain(v.statusExpired);
  expect(input().value).toBe('abcd 1234');
  expect(input().accessibilityHint).toBe(t.error.generic);
  expect(button(t.retry)).toBeDefined();
});

it('cancels the lookup on close and keeps the reopened form independent', async () => {
  let signal: AbortSignal | null | undefined;
  let finish!: (result: Response) => void;
  const request = vi.fn((_url: unknown, init?: RequestInit) => {
    signal = init?.signal;
    return new Promise<Response>((resolve) => {
      finish = resolve;
    });
  });
  vi.stubGlobal('fetch', request);
  await openCheck();
  await edit('abcd 1234');
  await press(v.check);
  expect(signal?.aborted).toBe(false);
  await press(v.close);
  expect(signal?.aborted).toBe(true);
  await press(t.salon.voucherTitle);
  await edit('new1 2345');
  await act(async () => finish(Response.json(expired)));
  expect(input().value).toBe('new1 2345');
  expect(texts()).not.toContain(v.statusExpired);
  expect(request).toHaveBeenCalledOnce();
});
