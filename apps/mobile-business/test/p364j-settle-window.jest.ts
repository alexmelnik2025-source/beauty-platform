import { expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { Calendar } from '../src/api';
import { pl } from '../src/locales/pl';
import { SettleGate, useSettleDay } from '../src/screens/SettleGate';
import type { Settle } from '../src/settleWindow';

type Reminder = { settle: Settle; today: string; onClose(): void; onSettle(): void };
let visible: Reminder | undefined;
function MockWindow(props: Reminder) {
  useLayoutEffect(() => {
    visible = props;
    return () => {
      visible = undefined;
    };
  }, [props]);
  return null;
}
jest.mock('../src/screens/SettleWindow', () => ({ SettleWindow: MockWindow }));
jest.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove() {} }) },
  BackHandler: { addEventListener: () => ({ remove() {} }) },
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: object) => styles },
  View: ({ children }: { children: ReactNode }) => children,
}));

it('reopens a zero-balance shift after a 25-hour Warsaw day and settles the original date', async () => {
  const shift: Settle = {
    date: '2027-10-31',
    staffId: 'a',
    required: false,
    missing: 0,
    missingGrosze: 0,
  };
  const calendar = { settle: shift } as Calendar;
  const open = jest.fn<(date: string) => void>();
  function Day() {
    useSettleDay(calendar, { settling: undefined, open });
    return null;
  }

  jest.useFakeTimers({ now: new Date('2027-10-30T22:00:00Z') });
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  type Root = { render(node: ReactNode): void; unmount(): void };
  const { createRoot } = jest.requireActual<{ createRoot(container: object): Root }>(
    'react-dom/client',
  );
  const root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  try {
    await act(async () =>
      root.render(
        createElement(SettleGate, {
          salon: {
            orgId: 'o',
            orgName: 'Org',
            locationId: 'l',
            locationName: 'Salon',
            city: '',
            role: 'staff',
            currency: 'PLN',
          },
          timeZone: 'Europe/Warsaw',
          locale: 'pl',
          t: pl,
          onSignOut: jest.fn(),
          children: createElement(Day),
        }),
      ),
    );
    const reminder = () => visible;
    expect(reminder()).toMatchObject({ today: shift.date, settle: shift });
    await act(async () => reminder()!.onClose());
    await act(async () => {
      jest.advanceTimersByTime(0);
    });
    expect(reminder()).toBeUndefined();

    await act(async () => {
      jest.advanceTimersByTime(25 * 60 * 60 * 1000);
    });
    expect(reminder()).toMatchObject({ today: '2027-11-01', settle: shift });
    await act(async () => reminder()!.onSettle());
    expect(open).toHaveBeenCalledWith(shift.date);
    expect(reminder()).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    jest.useRealTimers();
  }
});
