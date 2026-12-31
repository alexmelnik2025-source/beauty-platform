import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import type { Calendar, Location } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { SettleGate, useSettleDay } from '../src/screens/SettleGate';
import { WhoSettlesSection } from '../src/screens/WhoSettlesSection';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import { useSettleHold } from '../src/settleHold';
import { RETURN_MS, type Settle } from '../src/settleWindow';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityState?: { checked: boolean };
  'aria-checked'?: boolean;
  onPress?: () => void;
  onValueChange?: (on: boolean) => void;
  value?: boolean;
  settle?: Settle;
  onClose?: () => void;
};
let appState: (state: string) => void;
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'android' },
  AppState: {
    addEventListener: (_: string, listener: typeof appState) => {
      appState = listener;
      return { remove() {} };
    },
  },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  View: MockControl,
  Text: MockControl,
  Switch: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: MockControl,
  Card: MockControl,
}));
jest.mock('../src/screens/SettleWindow', () => ({ SettleWindow: MockControl }));
const reminder = () => [...controls].find((c) => c.settle);
const shift = {
  date: '2026-12-29',
  staffId: 's',
  required: false,
  missing: 2,
  missingGrosze: 123456789,
};
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  jest.useFakeTimers();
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
  jest.useRealTimers();
});
function Form() {
  useSettleHold();
  return null;
}
function Day({ calendar }: { calendar: Calendar | null }) {
  useSettleDay(calendar, { settling: undefined, open: jest.fn() });
  return null;
}
async function show(
  settle: Partial<Settle> | null = shift,
  { role = 'staff', held = false }: { role?: 'owner' | 'manager' | 'staff'; held?: boolean } = {},
) {
  const calendar = settle === null ? null : ({ settle } as Calendar);
  await act(async () =>
    root.render(
      h(SettleGate, {
        salon: { ...salon, role },
        timeZone: 'Europe/Warsaw',
        locale: 'pl',
        t,
        onSignOut: jest.fn(),
        children: [h(Day, { key: 'day', calendar }), held && h(Form, { key: 'form' })],
      }),
    ),
  );
}
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

it('reopens exactly ten minutes after dismissal even across a failed refresh', async () => {
  await show();
  await act(async () => reminder()!.onClose!());
  await show(null);
  await advance(RETURN_MS - 1);
  expect(reminder()).toBeUndefined();
  await advance(1);
  expect(reminder()?.settle).toEqual(shift);
});

it('cancels the old deadline on foregrounding and respects an open checkout at the new deadline', async () => {
  await show();
  await act(async () => reminder()!.onClose!());
  await advance(1000);
  await act(async () => appState('background'));
  expect(reminder()).toBeUndefined();
  await act(async () => appState('active'));
  await act(async () => reminder()!.onClose!());
  await advance(RETURN_MS - 1000);
  expect(reminder()).toBeUndefined();
  await show(shift, { held: true });
  await advance(1000);
  expect(reminder()).toBeUndefined();
  await show(shift);
  expect(reminder()?.settle).toEqual(shift);
});

it.each(['owner', 'manager'] as const)(
  'removes a mandatory staff window when switching to %s',
  async (role) => {
    const required = { ...shift, required: true };
    await show(required);
    expect(reminder()?.settle).toEqual(required);
    await show(required, { role });
    expect(reminder()).toBeUndefined();
  },
);

it.each([
  { missing: undefined },
  { missing: -1 },
  { missing: 1.5 },
  { missingGrosze: undefined },
  { missingGrosze: 0.5 },
  { missingGrosze: Number.MAX_SAFE_INTEGER + 1 },
])('waits for complete reminder data after %o', async (patch) => {
  await show({ ...shift, ...patch });
  expect(reminder()).toBeUndefined();
  await show(null);
  expect(reminder()).toBeUndefined();
  await show(shift);
  expect(reminder()?.settle).toEqual(shift);
});

it('keeps cash counting independent of the selected mode on subsequent renders', async () => {
  const draft = new SalonDraft(settingsForm({ controlledAccounting: true } as Location));
  const render = async () => act(async () => root.render(h(WhoSettlesSection, { draft, t })));
  const control = (label: string) => [...controls].find((c) => c.accessibilityLabel === label)!;
  const w = t.accounting;
  const check = (selected: string, cash: boolean) => {
    for (const label of [w.managers, w.reminder, w.required]) {
      expect(control(label).accessibilityState?.checked).toBe(label === selected);
      expect(control(label)['aria-checked']).toBe(label === selected);
    }
    expect(control(w.count).value).toBe(cash);
  };
  await render();
  check(w.required, true);
  control(w.reminder).onPress!();
  await render();
  check(w.reminder, true);
  control(w.count).onValueChange!(false);
  await render();
  check(w.reminder, false);
  control(w.managers).onPress!();
  await render();
  check(w.managers, false);
});
