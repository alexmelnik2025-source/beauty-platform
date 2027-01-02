import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { ApiError, BusinessApi, type AppointmentDetail } from '../src/api';
import { visitMoney } from '../src/checkout';
import { DICTIONARIES } from '../src/i18n';
import { VisitScreen } from '../src/screens/VisitScreen';

// Keep React state and effects real. Register only mounted native controls and text.
type Control = {
  label?: string;
  accessibilityLiveRegion?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  View: MockGroup,
  Modal: MockGroup,
  ScrollView: MockGroup,
  Text: MockControl,
  TextInput: MockControl,
}));
jest.mock('../src/screens/InvibWork', () => ({ VisitInvib: () => null }));
jest.mock('../src/screens/FinishVisit', () => ({ FinishVisit: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  ErrorText: MockControl,
  Heading: MockControl,
  Card: MockGroup,
}));
jest.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: ({
    children,
    error,
    action,
  }: {
    children: ReactNode;
    error: ReactNode;
    action: ReactNode;
  }) => createElement(Fragment, null, children, error, action),
}));
jest.mock('../src/screens/ProductSalesSection', () => ({
  invalidateSaleStock: jest.fn(),
  ProductSalesSection: () => null,
}));
jest.mock('../src/screens/VisitVoucherSection', () => ({
  invalidateVisitVoucherPayments: jest.fn(),
  VisitVoucherSection: () => null,
}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/CounterSaleScreen', () => ({}));
jest.mock('../src/screens/RebookOfferSection', () => ({ RebookOfferSection: () => null }));
jest.mock('../src/screens/PaymentNote', () => ({ PaymentNote: () => null }));
jest.mock('../src/screens/ToHandSection', () => ({ ToHandSection: () => null }));
jest.mock('../src/screens/VisitCouponsSection', () => ({
  ...jest.requireActual<object>('../src/screens/VisitCouponsSection'),
  VisitCouponsSection: () => null,
}));

const t = DICTIONARIES.ru;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});
const visit = {
  id: 'a',
  version: 4,
  status: 'completed',
  date: '2025-01-02',
  time: '12:00',
  start: '2025-01-02T12:00:00Z',
  end: '2025-01-02T13:00:00Z',
  service: { id: 'cut', name: 'Cut' },
  staff: { id: 's', displayName: 'Ada' },
  customer: null,
  priceGrosze: 10000,
  tipGrosze: 0,
  productsGrosze: 0,
  paidAt: null,
} as AppointmentDetail;
const paid = { ...visit, version: 5, paidAt: visit.end, checkoutMethod: 'cash' as const };
const settle = t.checkout.settle;
const cash = t.visit.paymentMethods.cash;
const pay = visitMoney(10000, 'PLN', 'ru') + ' · ' + settle;
function find(label: string) {
  return [...controls].find((c) => (c.label ?? c.accessibilityLabel) === label);
}
function button(label: string) {
  const c = find(label);
  if (!c?.onPress || c.disabled || c.busy) throw new Error('Unavailable button: ' + label);
  return c.onPress;
}
const press = (label: string) =>
  act(async () => {
    button(label)();
  });
const message = (value: string) => [...controls].find((c) => c.children === value);
function screen() {
  const read = jest.spyOn(api, 'appointment');
  jest.spyOn(api, 'visitPhotos').mockResolvedValue({ items: [], deleteAfter: null });
  const checkout = jest.spyOn(api, 'checkout');
  const changed = jest.fn();
  const open = (id = 'a', canChange = true) =>
    act(async () =>
      root.render(
        createElement(VisitScreen, {
          api,
          salon,
          id,
          t,
          locale: 'ru',
          timeZone: 'UTC',
          canChange,
          onBack: jest.fn(),
          onChanged: changed,
        }),
      ),
    );
  async function start() {
    await open();
    await press(settle);
    await press(cash);
  }
  return { open, start, read, checkout, changed };
}

it('reloads a visit already paid by a colleague and announces the conflict without charging again', async () => {
  const { start, read, checkout, changed } = screen();
  read.mockResolvedValueOnce(visit).mockResolvedValueOnce(paid);
  checkout.mockRejectedValueOnce(new ApiError(409, '', 'VERSION_CONFLICT'));
  await start();
  expect(find(cash)?.accessibilityRole).toBe('button');
  await press(pay);
  expect(read).toHaveBeenCalledTimes(2);
  expect(message(t.visit.conflict)?.accessibilityLiveRegion).toBe('polite');
  expect(find(settle)).toBeUndefined();
  expect(find(pay)).toBeUndefined();
  expect(find(t.visit.edit)).toBeDefined();
  expect(checkout).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
});

it('keeps the chosen payment and tip when the changed visit is still unpaid', async () => {
  const { start, read, checkout } = screen();
  read.mockResolvedValueOnce(visit).mockResolvedValueOnce({ ...visit, version: 5 });
  checkout.mockRejectedValueOnce(new ApiError(409, '', 'VERSION_CONFLICT'));
  checkout.mockResolvedValueOnce({ ...paid, version: 6 });
  await start();
  await press('10%');
  const withTip = visitMoney(11000, 'PLN', 'ru') + ' · ' + settle;
  await press(withTip);
  expect(message(t.visit.conflict)).toBeDefined();
  await press(withTip);
  const sent = checkout.mock.calls.map((call) => [call[3], call[4]] as const);
  expect(sent.map(([version]) => version)).toEqual([4, 5]);
  expect(sent[1]![1]).toEqual(sent[0]![1]);
  expect(sent[1]![1]).toMatchObject({ method: 'cash', tipGrosze: 1000, totalGrosze: 11000 });
  expect(find(withTip)).toBeUndefined();
});

it('shows the new price of a visit changed by a colleague before it can be paid', async () => {
  const { start, read, checkout } = screen();
  read
    .mockResolvedValueOnce(visit)
    .mockResolvedValueOnce({ ...visit, version: 5, priceGrosze: 12000 });
  checkout.mockRejectedValueOnce(new ApiError(409, '', 'VERSION_CONFLICT'));
  await start();
  await press(pay);
  expect(find(pay)).toBeUndefined();
  expect(find(visitMoney(12000, 'PLN', 'ru') + ' · ' + settle)?.disabled).toBeFalsy();
  expect(checkout).toHaveBeenCalledTimes(1);
});

function pendingVisit() {
  let resolve!: (detail: AppointmentDetail) => void;
  const promise = new Promise<AppointmentDetail>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('announces the conflict after retrying a failed reload without retrying payment', async () => {
  const { start, read, checkout } = screen();
  read
    .mockResolvedValueOnce(visit)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(paid);
  checkout.mockRejectedValueOnce(new ApiError(409, '', 'VERSION_CONFLICT'));
  await start();
  await press(pay);
  expect(message(t.error.network)).toBeDefined();
  expect(message(t.visit.conflict)).toBeUndefined();
  await press(t.day.refresh);
  expect(message(t.error.network)).toBeUndefined();
  expect(message(t.visit.conflict)).toBeDefined();
  expect(find(settle)).toBeUndefined();
  expect(checkout).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(3);
});

it('ignores a late detail after switching to another visit', async () => {
  const { open, read } = screen();
  const late = pendingVisit();
  read
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ ...visit, id: 'b', status: 'cancelled' });
  await open();
  expect(message(t.loading)).toBeDefined();
  await open('b');
  expect(read).toHaveBeenLastCalledWith('org', 'loc', 'b');
  await act(async () => late.resolve(visit));
  expect(message(t.visit.status.cancelled)).toBeDefined();
  expect(find(settle)).toBeUndefined();
});

it('waits for a pending payment on reopen without notifying from the old card', async () => {
  const { open, start, read, checkout, changed } = screen();
  const late = pendingVisit();
  read.mockResolvedValueOnce(visit).mockResolvedValueOnce(paid);
  checkout.mockReturnValueOnce(late.promise);
  await start();
  await press(pay);
  await act(async () => root.render(null));
  await open();
  expect(message(t.loading)).toBeDefined();
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => late.resolve(paid));
  expect(read).toHaveBeenCalledTimes(2);
  expect(find(t.visit.edit)).toBeDefined();
  expect(find(settle)).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();
});

it('submits one payment for two taps before the busy state renders', async () => {
  const { start, read, checkout, changed } = screen();
  const payment = pendingVisit();
  read.mockResolvedValueOnce(visit);
  checkout.mockReturnValue(payment.promise);
  await start();
  const submit = button(pay);
  await act(async () => {
    submit();
    submit();
  });
  expect(find(pay)?.busy).toBe(true);
  expect(checkout).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
  await act(async () => payment.resolve(paid));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(find(pay)).toBeUndefined();
  expect(find(settle)).toBeUndefined();
});

it('retries payment using the saved arrival version without recording arrival twice', async () => {
  const { start, read, checkout, changed } = screen();
  read.mockResolvedValueOnce({ ...visit, status: 'confirmed', version: 3 });
  const arrival = jest.spyOn(api, 'setStatus').mockResolvedValue(visit);
  checkout.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(paid);
  await start();
  await press(pay);
  expect(message(t.error.network)).toBeDefined();
  expect(changed).toHaveBeenCalledTimes(1);
  await press(pay);
  expect(arrival).toHaveBeenCalledTimes(1);
  expect(arrival).toHaveBeenCalledWith('org', 'loc', 'a', 3, 'completed');
  expect(checkout).toHaveBeenCalledTimes(2);
  expect(checkout).toHaveBeenLastCalledWith(
    'org',
    'loc',
    'a',
    4,
    expect.objectContaining({ method: 'cash', totalGrosze: 10000 }),
  );
  expect(message(t.error.network)).toBeUndefined();
  expect(changed).toHaveBeenCalledTimes(2);
  expect(find(t.visit.edit)).toBeDefined();
});

it('records arrival once for a double tap with a hidden price and then offers checkout', async () => {
  const { open, read, checkout, changed } = screen();
  read.mockResolvedValueOnce({ ...visit, status: 'confirmed', version: 3, priceGrosze: null });
  const saved = pendingVisit();
  const arrival = jest.spyOn(api, 'setStatus').mockReturnValue(saved.promise);
  await open();
  expect(find(settle)).toBeUndefined();
  const mark = button(t.visit.markCame);
  await act(async () => {
    mark();
    mark();
  });
  expect(arrival).toHaveBeenCalledTimes(1);
  expect(find(t.visit.markCame)?.busy).toBe(true);
  await act(async () => saved.resolve(visit));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(find(settle)).toBeDefined();
  expect(checkout).not.toHaveBeenCalled();
});

it('settles missed visits in one tap without paying the current bill', async () => {
  const { open, read, checkout, changed } = screen();
  read.mockResolvedValueOnce({ ...visit, owedGrosze: 7499 });
  const save = jest
    .spyOn(api, 'payNoShows')
    .mockResolvedValueOnce({ ...visit, version: 5, owedGrosze: null });
  await open();
  const amount = t.clients.guard.owes.replace('{sum}', visitMoney(7499, 'PLN', 'ru'));
  expect(message(amount)).toBeDefined();
  const tap = button(t.visit.noShowsPaid);
  await act(async () => {
    tap();
    tap();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('org', 'loc', 'a', 4);
  expect(find(t.visit.noShowsPaid)).toBeUndefined();
  expect(message(amount)).toBeUndefined();
  expect(checkout).not.toHaveBeenCalled();
  expect(changed).toHaveBeenCalledTimes(1);
});

it('keeps the missed amount read-only without the payment right', async () => {
  const { open, read } = screen();
  read.mockResolvedValueOnce({ ...visit, owedGrosze: 7499 });
  await open('a', false);
  expect(find(t.visit.noShowsPaid)).toBeUndefined();
  expect(
    message(t.clients.guard.owes.replace('{sum}', visitMoney(7499, 'PLN', 'ru'))),
  ).toBeDefined();
});

it('records a client cancellation chosen by staff and resets the confirmation when the choice changes', async () => {
  const { open, read } = screen();
  const upcoming = {
    ...visit,
    status: 'confirmed' as const,
    date: '2099-01-02',
    start: '2099-01-02T12:00:00Z',
    end: '2099-01-02T13:00:00Z',
  };
  read.mockResolvedValueOnce(upcoming);
  const cancel = jest
    .spyOn(api, 'cancel')
    .mockResolvedValueOnce({ ...upcoming, status: 'cancelled', version: 5 });
  await open();
  await press(t.visit.cancel);
  await act(async () => find(t.visit.reason)?.onChangeText?.('Telefon'));
  await press(t.visit.cancel);
  expect(find(t.visit.cancelYes)).toBeDefined();
  await press(t.visit.client);
  expect(find(t.visit.cancelYes)).toBeUndefined();
  await press(t.visit.cancel);
  await press(t.visit.cancelYes);
  expect(cancel).toHaveBeenCalledWith('org', 'loc', 'a', 4, 'Telefon', 'customer');
});

it('asks for a reason before refunding a previous month at 320px with large text', async () => {
  const { open, read } = screen();
  read.mockResolvedValueOnce(paid);
  const refund = jest.spyOn(api, 'setPaid').mockResolvedValueOnce({ ...visit, version: 6 });
  await open();
  await press(t.visit.edit);
  await press(t.visit.unmarkPaid);
  expect(find(t.visit.unpayYes)?.disabled).toBe(true);
  await act(async () => find(t.day.tillMoveNote)!.onChangeText!('  '));
  expect(find(t.visit.unpayYes)?.disabled).toBe(true);
  await act(async () => find(t.day.tillMoveNote)!.onChangeText!('Korekta'));
  await press(t.visit.unpayYes);
  expect(refund).toHaveBeenCalledTimes(1);
  expect(refund.mock.calls[0]?.at(-1)).toBe('Korekta');
});
