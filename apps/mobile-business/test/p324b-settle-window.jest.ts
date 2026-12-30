import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { Calendar, Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SettleGate, useSettleDay } from '../src/screens/SettleGate';
import { SettleStrip } from '../src/screens/SettleWindow';
import { WhoSettlesSection } from '../src/screens/WhoSettlesSection';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import type { Settle } from '../src/settleWindow';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  children?: ReactNode;
  style?: { maxWidth?: string };
  onPress?: () => void;
  onValueChange?: (on: boolean) => void;
  testID?: string;
};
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
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Keyboard: { dismiss: () => {} },
  View: MockControl,
  Text: MockControl,
  ScrollView: MockControl,
  Switch: MockControl,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  Card: MockControl,
}));
const texts = () => [...controls].map((c) => c.children).filter((c) => typeof c === 'string');
const button = (label: string) =>
  [...controls].find((c) => (c.label ?? c.accessibilityLabel) === label);
const t = DICTIONARIES.pl;
const shift = {
  date: '2026-12-29',
  staffId: 's',
  required: true,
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
function Day({ calendar, open }: { calendar: Calendar | null; open: (date: string) => void }) {
  const settle = useSettleDay(calendar, { settling: undefined, open });
  return settle && h(SettleStrip, { settle, t, onSettle: () => open(settle.date) });
}
const open = jest.fn<(date: string) => void>();
async function show(settle: Partial<Settle> | null | undefined, currency = 'PLN') {
  const calendar = settle === null ? null : ({ settle } as Calendar);
  await act(async () =>
    root.render(
      h(SettleGate, {
        salon: { ...salon, currency },
        timeZone: 'Europe/Warsaw',
        locale: 'pl',
        t,
        onSignOut: jest.fn(),
        children: h(Day, { calendar, open }),
      }),
    ),
  );
}
it('keeps a required shift through interrupted and malformed reads until a valid retry', async () => {
  await show(shift);
  await show(null);
  expect(button(t.reminder.open)).toBeDefined();
  for (const patch of [{ date: '2026-02-30' }, { staffId: ' ' }, { required: undefined }]) {
    await show({ ...shift, ...patch });
    expect(button(t.reminder.open)).toBeDefined();
    expect(button(t.reminder.later)).toBeUndefined();
    expect(texts()).toContain(t.reminder.strip.replace('{date}', '29.12') + ' · 2');
  }
  await show({ ...shift, missing: 0, missingGrosze: 0 });
  expect(button(t.accounting.finish)).toBeDefined();
  await show(undefined);
  expect([...controls].some((c) => c.testID?.startsWith('settle-'))).toBe(false);
});
it('does not invent a total or lose access when the amount or currency is missing', async () => {
  for (const [amount, currency] of [
    [undefined, 'PLN'],
    [null, 'PLN'],
    [500, ''],
  ] as const) {
    await show({ ...shift, missingGrosze: amount as number }, currency);
    expect(texts()).not.toContain(t.reminder.sum);
    expect(texts()).toContain('2 wizyty');
    expect(button(t.reminder.open)).toBeDefined();
  }
});
it('does not present an unknown count as zero or an actionable total', async () => {
  await show({ ...shift, missing: undefined });
  expect(button(t.accounting.finish)).toBeUndefined();
  expect(button(t.reminder.open)).toBeDefined();
  expect(texts()).not.toContain(t.reminder.sum);
  await show({ ...shift, missing: 1, missingGrosze: 0 });
  expect(texts()).toContain('1 wizyta');
  expect(texts()).toContain('0 zł');
});
it.each([t.reminder.open, t.reminder.settle])(
  'opens the day once on a double press of %s',
  async (label) => {
    await show(shift);
    if (label === t.reminder.settle) {
      await show({ ...shift, required: false });
      await act(async () => {
        button(t.reminder.later)!.onPress!();
      });
    }
    const press = button(label)!.onPress!;
    await act(async () => {
      press();
      press();
    });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(shift.date);
    await act(async () => {
      press();
    });
    expect(open).toHaveBeenCalledTimes(2);
  },
);
it('allows long totals and the strip action to wrap at 320px with double text', async () => {
  await show(shift);
  expect(texts().find((s) => s.includes('zł'))).toContain('\u200b');
  expect(StyleSheet.flatten(button(t.reminder.settle)!.style)?.maxWidth).toBe('100%');
});
it('explains cash counting and keeps repeated settings changes idempotent', async () => {
  const draft = new SalonDraft(settingsForm({} as Location));
  await act(async () => root.render(h(WhoSettlesSection, { draft, t })));
  const radio = button(t.accounting.required)!;
  radio.onPress!();
  radio.onPress!();
  const cash = button(t.accounting.count)!;
  cash.onValueChange!(true);
  expect(draft.values).toMatchObject({ settlementMode: 'required', countCash: true });
  expect(cash.accessibilityHint).toBe(t.accounting.countHint);
});
