import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, useState, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type Location } from '../src/api';
import { hoursInput, parseDayHours, type Interval } from '../src/hours';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { placeByAddress } from '../src/placeByAddress';
import { HoursRow } from '../src/screens/HoursRow';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import { placeWords, SalonPlace } from '../src/screens/SalonPlace';
import { shopPolicyWords } from '../src/screens/shopPolicyWords';
import { ShopSettingsScreen } from '../src/screens/ShopSettingsScreen';

// Keep React state, effects and subscriptions live. Capture only mounted native controls.
type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityState?: { checked?: boolean; expanded?: boolean };
  role?: string;
  value?: string | boolean;
  end?: boolean;
  disabled?: boolean;
  busy?: boolean;
  message?: string;
  nativeID?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  onPress?: () => void;
  onValueChange?: (on: boolean) => void;
  onChange?: (time: string) => void;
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
function MockContainer({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: object) => styles },
  Platform: { select: () => undefined },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: MockContainer,
  Text: MockControl,
  Switch: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  Card: MockContainer,
  Heading: MockControl,
  ErrorText: MockControl,
}));
jest.mock('../src/formFields', () => ({ FieldError: MockControl }));
jest.mock('../src/CalendarTimePicker', () => ({ TimeWheels: MockControl }));
jest.mock('../src/placeByAddress', () => ({ findsPlaces: true, placeByAddress: jest.fn() }));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: MockContainer }));
jest.mock('../src/screens/ShopBack', () => ({ ShopBack: () => null }));
jest.mock('../src/screens/SellerProfileCard', () => ({}));
jest.mock('../src/screens/ShippingSettingsCard', () => ({ ShippingSettingsCard: MockControl }));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.mocked(placeByAddress).mockReset();
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const named = (name: string) =>
  [...controls].find((c) => c.accessibilityLabel === name || c.label === name)!;
const status = () => [...controls].find((c) => c.role === 'status')?.children;

const day = 'poniedziałek';
const shift = { start: '22:00', end: '23:55' };
const s = t.schedule;
function WorkingDay() {
  const [value, setValue] = useState<Interval | null>(shift);
  return createElement(HoursRow, {
    label: day,
    t,
    value,
    disabled: false,
    onChange: setValue,
    onToggle: (on) => setValue(on ? shift : null),
    error: value && !parseDayHours(hoursInput([value])) ? fill(s.badHours, { day }) : undefined,
  });
}
const endLabel = day + ': ' + s.timeTo;
it('closes the end picker for a full day off and keeps it closed on reopening', () => {
  act(() => root.render(createElement(WorkingDay)));
  act(() => named(endLabel + ' 23:55').onPress!());
  expect(named(endLabel).end).toBe(true);
  act(() => named(day).onValueChange!(false));
  expect(named(day).accessibilityState?.checked).toBe(false);
  expect([...controls].some((c) => c.children === s.dayOff)).toBe(true);
  expect([...controls].some((c) => c.onChange || c.onPress)).toBe(false);
  act(() => named(day).onValueChange!(true));
  expect(named(endLabel + ' 23:55').accessibilityState?.expanded).toBe(false);
  expect(named(endLabel)).toBeUndefined();
});

it.each(['21:55', '00:05'])(
  'keeps the invalid end %s editable until corrected to midnight',
  (end) => {
    act(() => root.render(createElement(WorkingDay)));
    act(() => named(endLabel + ' 23:55').onPress!());
    act(() => named(endLabel).onChange!(end));
    const error = fill(s.badHours, { day });
    const field = [...controls].find((c) => c.message === error);
    expect(field?.nativeID).toBeTruthy();
    const start = day + ': ' + s.timeFrom + ' 22:00';
    for (const name of [start, endLabel + ' ' + end]) {
      expect(named(name)).toMatchObject({
        'aria-invalid': true,
        'aria-describedby': field?.nativeID,
        accessibilityHint: error,
      });
    }
    expect(named(endLabel).value).toBe(end);
    act(() => named(endLabel).onChange!('24:00'));
    for (const name of [start, endLabel + ' 24:00']) {
      expect(named(name)['aria-invalid']).toBe(false);
      expect(named(name)['aria-describedby']).toBeUndefined();
    }
  },
);

const address = { addressLine: 'Prosta 10', city: 'Warszawa', country: 'PL', postalCode: '00-850' };
const w = placeWords.pl;
function startLookup() {
  const draft = new SalonDraft(
    settingsForm({ ...address, latitude: null, longitude: null } as Location),
  );
  const onFound = jest.fn();
  const lookup = jest.mocked(placeByAddress);
  const pin = { latitude: 52.23, longitude: 21.01 };
  let finish!: (value: typeof pin) => void;
  lookup
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(pin);
  act(() => root.render(createElement(SalonPlace, { draft, locale: 'pl', onFound })));
  act(() => {
    named(w.find).onPress!();
    named(w.find).onPress!();
  });
  expect(named(w.find).busy).toBe(true);
  return { draft, onFound, lookup, finish, pin };
}

it('does not write a late match into the draft after leaving the screen', async () => {
  const { draft, onFound, finish, pin } = startLookup();
  act(() => root.render(null));
  await act(async () => finish(pin));
  expect(draft.dirty).toBe(false);
  expect(onFound).not.toHaveBeenCalled();
});

it('discards a pending match after clearing the street and searches again only after repair', async () => {
  const { draft, onFound, lookup, finish, pin } = startLookup();
  act(() => draft.change('addressLine', '  '));
  expect(named(w.find).busy).toBe(false);
  await act(async () => named(w.find).onPress!());
  await act(async () => finish(pin));
  expect(status()).toBe(w.noAddress);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(onFound).not.toHaveBeenCalled();
  expect(named(w.show)).toBeUndefined();
  act(() => draft.change('addressLine', 'Prosta 12'));
  expect(status()).toBeUndefined();
  await act(async () => named(w.find).onPress!());
  expect(lookup).toHaveBeenLastCalledWith({ ...address, addressLine: 'Prosta 12' });
  expect(onFound).toHaveBeenCalledTimes(1);
  expect(status()).toBe(w.found);
  expect(draft.values.coordinates).toBe('52.23, 21.01');
});

it('blocks edits after a conflicted save and incomplete refresh, then retries with the current version', async () => {
  const initial = { id: 'loc', version: 3, shopPaused: false };
  const location = jest
    .fn<BusinessApi['location']>()
    .mockResolvedValueOnce(initial as Location)
    .mockResolvedValueOnce({ version: 4 } as Location)
    .mockResolvedValueOnce({ ...initial, version: 5 } as Location);
  const updateLocation = jest
    .fn<BusinessApi['updateLocation']>()
    .mockRejectedValueOnce(new ApiError(409, 'Conflict'))
    .mockResolvedValueOnce({ ...initial, version: 6, shopPaused: true } as Location);
  const policy = shopPolicyWords.pl;
  const toggle = () => named(policy.pause);
  await act(async () =>
    root.render(
      createElement(ShopSettingsScreen, {
        t,
        locale: 'pl',
        canEdit: true,
        onBack: jest.fn(),
        api: { location, updateLocation } as unknown as BusinessApi,
        salon: {
          orgId: 'org',
          locationId: 'loc',
          orgName: 'Org',
          locationName: 'Salon',
          role: 'manager',
          city: '',
          currency: 'PLN',
        },
      }),
    ),
  );
  await act(async () => {
    toggle().onValueChange!(true);
    toggle().onValueChange!(true);
  });
  expect(updateLocation).toHaveBeenCalledTimes(1);
  expect(updateLocation).toHaveBeenCalledWith('org', 'loc', 3, { shopPaused: true });
  expect([...controls].some((c) => c.message === t.salon.changedMeanwhile)).toBe(true);
  expect(toggle()).toMatchObject({ value: false, disabled: true });
  expect([...controls].some((c) => c.children === t.error.generic)).toBe(true);
  await act(async () => named(t.retry).onPress!());
  expect(toggle().disabled).toBe(false);
  expect(named(t.retry)).toBeUndefined();
  await act(async () => toggle().onValueChange!(true));
  expect(updateLocation).toHaveBeenCalledTimes(2);
  expect(updateLocation).toHaveBeenLastCalledWith('org', 'loc', 5, { shopPaused: true });
  expect(toggle().value).toBe(true);
  expect([...controls].some((c) => c.children === policy.paused)).toBe(true);
  expect([...controls].some((c) => c.message === t.salon.changedMeanwhile)).toBe(false);
});
