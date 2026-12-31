import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi, TillClose } from '../src/api';
import { pl } from '../src/locales/pl';

let open: () => void;
let save: () => Promise<void>;
let cash: (text: string) => void;
let terminal: (text: string) => void;
const childrenOnly = ({ children }: { children: ReactNode }) => children;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: ({ children, testID }: { children: ReactNode; testID?: string }) => {
    if (testID === 'till-diff') difference = children;
    return null;
  },
  View: childrenOnly,
}));
vi.mock('../src/screens/DaySummaryScreen', () => ({
  DayCloseButton: ({ onPress }: { onPress: typeof open }) => {
    open = onPress;
    return null;
  },
}));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    if (label === pl.day.tillRecount) open = onPress;
    return null;
  },
  Disclosure: () => null,
  ErrorText: () => null,
  Pressable: () => null,
}));
vi.mock('../src/FormScrollView', () => ({
  FormView: childrenOnly,
  FormButton: ({ onPress }: { onPress: typeof save }) => {
    save = onPress;
    return null;
  },
}));
vi.mock('../src/formFields', () => ({
  FormField: ({
    accessibilityLabel,
    onChangeText,
  }: {
    accessibilityLabel: string;
    onChangeText: typeof cash;
  }) => {
    labels.add(accessibilityLabel);
    if (accessibilityLabel.startsWith(pl.tillCheck.card)) terminal = onChangeText;
    else if (accessibilityLabel !== pl.day.tillNote) cash = onChangeText;
    return null;
  },
}));

const { TillCloseSection } = await import('../src/screens/TillCloseSection');
type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);

const date = '2026-12-31';
const view: TillClose = {
  date,
  currency: 'PLN',
  movements: [],
  otherPayments: [],
  close: null,
  unclosedDay: null,
  visitsCashGrosze: 1235,
  expectedCashGrosze: 1235,
  vouchersCashGrosze: 0,
  cashInGrosze: 0,
  cashOutGrosze: 0,
  visitsVoucherGrosze: 0,
  visitsProductsGrosze: 0,
};
const closed = {
  ...view,
  close: {
    countedCashGrosze: 1234,
    expectedCashGrosze: 1235,
    differenceGrosze: -1,
    note: null,
    nonCashChecked: false,
    closedByName: 'Anna',
    closedAt: date + 'T16:00:00Z',
  },
};
let root: Root;
let difference: ReactNode;
const labels = new Set<string>();
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  labels.clear();
  difference = null;
});

async function form(initial: TillClose = view) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const onSaved = vi.fn();
  const api = {
    tillClose: vi.fn(async () => initial),
    tillCheck: vi.fn(async () => ({ date, currency: 'PLN', card: { countedGrosze: 100 } })),
    setTillCheckCard: vi.fn(async () => ({ date, currency: 'PLN', card: { countedGrosze: 0 } })),
    authed: vi.fn(async (): Promise<TillClose> => closed),
  };
  await act(async () =>
    root.render(
      createElement(TillCloseSection, {
        api: api as unknown as BusinessApi,
        onSaved,
        t: pl,
        locale: 'pl',
        date,
        timeZone: 'Europe/Warsaw',
        reloads: 0,
        salon: {
          orgId: 'o',
          orgName: 'Salon',
          locationId: 'l',
          locationName: 'Salon',
          role: 'owner',
          city: 'Warsaw',
          currency: 'PLN',
        },
      }),
    ),
  );
  await act(async () => open());
  act(() => cash('12,34'));
  return { ...api, onSaved };
}

it('does not close the till after leaving during a terminal write', async () => {
  const api = await form();
  act(() => terminal('0'));
  let resolve!: (value: Awaited<ReturnType<typeof api.setTillCheckCard>>) => void;
  api.setTillCheckCard.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  let pending!: Promise<void>;
  act(() => {
    pending = save();
  });
  act(() => root.render(null));
  resolve({ date, currency: 'PLN', card: { countedGrosze: 0 } });
  await pending;
  expect(api.setTillCheckCard).toHaveBeenCalledTimes(1);
  expect(api.authed).not.toHaveBeenCalled();
});

it('does not close on a terminal acknowledgement for another date', async () => {
  const api = await form();
  api.setTillCheckCard.mockResolvedValueOnce({
    date: '2026-12-30',
    currency: 'PLN',
    card: { countedGrosze: 0 },
  });
  act(() => terminal('0'));
  await act(save);
  expect(api.authed).not.toHaveBeenCalled();
});

it('keeps a shortage of one grosz and retries a lost recount without another PUT', async () => {
  const api = await form(closed);
  expect(difference).toContain('0,01');
  expect(labels).toContain(pl.day.tillNote);
  expect([...labels].some((label) => label.startsWith(pl.tillCheck.card))).toBe(true);
  api.authed.mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  const updated = { ...closed, close: { ...closed.close, closedAt: date + 'T16:01:00Z' } };
  api.tillClose.mockResolvedValueOnce(updated);
  await act(save);
  expect(api.authed).toHaveBeenCalledExactlyOnceWith(
    'PUT',
    expect.any(String),
    expect.objectContaining({ countedCashGrosze: 1234, expectedClosedAt: closed.close.closedAt }),
  );
  expect(api.onSaved).toHaveBeenCalledWith(updated);
});

it.each([
  null,
  { ...closed.close, differenceGrosze: '-1' },
  { ...closed.close, differenceGrosze: 1 },
])('requires a valid closing confirmation %j', async (close) => {
  const api = await form();
  api.authed.mockResolvedValueOnce({ ...view, close } as TillClose);
  await act(save);
  expect(api.onSaved).not.toHaveBeenCalled();
});

it('reads cash and terminal digits consistently', async () => {
  const api = await form();
  act(() => cash('١٢٫٣٤'));
  await act(save);
  expect(api.authed).toHaveBeenCalledWith(
    'PUT',
    expect.any(String),
    expect.objectContaining({ countedCashGrosze: 1234 }),
  );
});

it('omits a missing reconciliation report and its warnings', async () => {
  const { TillCheckSection } = await import('../src/screens/TillCheckSection');
  expect(TillCheckSection({ check: null as never, t: pl, locale: 'pl' })).toBeNull();
  const { tillWarnings } = await import('../src/tillCheck');
  expect(tillWarnings(null as never, pl, String)).toEqual([]);
});

it('does not accept an incomplete read on retry as permission to write', async () => {
  const api = await form();
  api.authed.mockRejectedValueOnce(new Error('offline'));
  await act(save);
  api.tillClose.mockResolvedValueOnce({ date } as TillClose);
  await act(save);
  expect(api.authed).toHaveBeenCalledTimes(1);
});

it('does not mistake the original version for a saved recount of the same amount', async () => {
  const api = await form({ ...closed, expectedCashGrosze: 1300, visitsCashGrosze: 1300 });
  api.authed.mockRejectedValueOnce(new Error('offline'));
  await act(save);
  const updated = {
    ...closed,
    expectedCashGrosze: 1300,
    visitsCashGrosze: 1300,
    close: {
      ...closed.close,
      expectedCashGrosze: 1300,
      differenceGrosze: -66,
      closedAt: date + 'T16:05:00Z',
    },
  };
  api.authed.mockResolvedValueOnce(updated);
  await act(save);
  expect(api.authed).toHaveBeenCalledTimes(2);
  expect(api.onSaved).toHaveBeenCalledWith(updated);
});
