import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useContext, useLayoutEffect, type ReactNode } from 'react';
import type { Calendar } from '../src/api';
import { pl as t } from '../src/locales/pl';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { SettleGate, useSettleDay } from '../src/screens/SettleGate';
import { SettleContext, type Gate } from '../src/settleHold';
import type { Settle } from '../src/settleWindow';

const backHandlers = new Set<() => boolean>();
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'android' },
  View: ({ children }: { children: ReactNode }) => children,
  AppState: { addEventListener: () => ({ remove() {} }) },
  BackHandler: {
    addEventListener: (_: string, handler: () => boolean) => {
      backHandlers.add(handler);
      return { remove: () => backHandlers.delete(handler) };
    },
  },
}));

type Reminder = { settle: Settle; onSettle: () => void };
let reminder: Reminder | undefined;
function MockWindow(props: Reminder) {
  useLayoutEffect(() => {
    reminder = props;
    return () => {
      reminder = undefined;
    };
  }, [props]);
  return null;
}
jest.mock('../src/screens/SettleWindow', () => ({ SettleWindow: MockWindow }));

const shift: Settle = {
  staffId: 'staff-1',
  date: '2026-12-29',
  required: false,
  missing: 2,
  missingGrosze: 12500,
};
let strip: Settle | null;
let report: Gate['report'];
const open = jest.fn<(date: string) => void>();
function Day({ calendar }: { calendar: Calendar | null }) {
  const gate = useContext(SettleContext)!;
  const current = useSettleDay(calendar, { settling: undefined, open });
  useLayoutEffect(() => {
    strip = current;
    report = gate.report;
  });
  return null;
}

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  open.mockClear();
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  backHandlers.clear();
});

async function show(
  settle: Partial<Settle> | null | undefined,
  role: SalonChoice['role'] = 'staff',
  locationId = 'a',
) {
  const calendar = settle === null ? null : ({ settle } as Calendar);
  await act(async () =>
    root.render(
      h(SettleGate, {
        key: locationId,
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId,
          locationName: 'Salon',
          city: '',
          role,
          currency: 'PLN',
        },
        timeZone: 'Europe/Warsaw',
        locale: 'pl',
        t,
        onSignOut: jest.fn(),
        children: h(Day, { calendar }),
      }),
    ),
  );
}

it.each(['owner', 'manager'] as const)(
  'leaves Android Back available to %s even on a mandatory retry',
  async (role) => {
    await show(null, role);
    await show({ ...shift, required: true }, role);
    expect(reminder).toBeUndefined();
    expect(backHandlers.size).toBe(0);
    await show(shift);
    expect(backHandlers.size).toBe(1);
    await act(async () => {
      const [back] = backHandlers;
      expect(back!()).toBe(true);
    });
    expect(backHandlers.size).toBe(0);
    expect(reminder).toBeUndefined();
    expect(strip).toEqual(shift);
  },
);

it('ignores a late mandatory report from a departed salon while the next salon is open', async () => {
  await show(null);
  const oldReport = report;
  const next = { ...shift, staffId: 'staff-2', date: '2026-12-30' };
  await show(next, 'staff', 'b');
  await act(async () => oldReport({ ...shift, required: true }));
  expect(backHandlers.size).toBe(1);
  expect(reminder?.settle).toEqual(next);
  await act(async () => reminder!.onSettle());
  expect(open).toHaveBeenCalledWith(next.date);
  expect(backHandlers.size).toBe(0);
});

it('keeps the strip and window in sync across a partial new shift, failed refresh and retry', async () => {
  await show(shift);
  const next = { ...shift, date: '2026-12-30', missing: 1, missingGrosze: 4500 };
  await show({ ...next, missingGrosze: undefined });
  await show(null);
  expect(strip).toEqual(shift);
  expect(reminder?.settle).toEqual(shift);
  await show(next);
  expect(strip).toEqual(next);
  expect(reminder?.settle).toEqual(next);
  await show(undefined);
  expect(strip).toBeNull();
  expect(reminder).toBeUndefined();
  expect(backHandlers.size).toBe(0);
});
