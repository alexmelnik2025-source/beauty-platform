import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import type { BusinessApi, Location } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { SetupCard, menuLocationCache } from '../src/screens/SetupCard';
import { salonSelectionKey } from '../src/screens/SalonsScreen';
import { ShopPolicyRows } from '../src/screens/ShopPolicyRows';
import { shopPolicyWords } from '../src/screens/shopPolicyWords';

// Keep the real buttons, fields and screen effects. Track only mounted native controls.
type Control = {
  children?: ReactNode;
  numberOfLines?: number;
  style?: { flex?: number; flexBasis?: string };
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { expanded?: boolean };
  value?: string | boolean;
  disabled?: boolean;
  onPress?: () => unknown;
  onChangeText?: (text: string) => void;
  onValueChange?: (value: boolean) => void;
};
const mockControls = new Set<Control>();
jest.mock('react-native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  function Native(props: Control) {
    React.useLayoutEffect(() => {
      mockControls.add(props);
      return () => {
        mockControls.delete(props);
      };
    }, [props]);
    return React.Children.toArray(props.children).filter(React.isValidElement);
  }
  const group = ({ children }: Control) => children;
  return {
    View: Native,
    Modal: group,
    KeyboardAvoidingView: group,
    Text: Native,
    Pressable: Native,
    Switch: Native,
    TextInput: Native,
    ActivityIndicator: () => null,
    StyleSheet: { create: (styles: object) => styles },
    Platform: { OS: 'android', select: () => ({}) },
    useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2 }),
  };
});
jest.mock('../src/FormScrollView', () => ({
  FocusedField: jest.requireActual<typeof import('react')>('react').createContext(null),
  FormScrollView: ({ children }: Control) => children,
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const match = [...mockControls].find(
    (c) => (c.accessibilityLabel ?? c.accessibilityRole) === label,
  );
  if (!match) throw new Error('Missing control: ' + label);
  return match;
}
async function press(label: string) {
  const button = control(label);
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    await button.onPress!();
  });
}
function change(label: string, value: string) {
  act(() => control(label).onChangeText!(value));
}
const t = DICTIONARIES.en;
const salon = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Centre',
  city: 'Warsaw',
  role: 'owner',
  currency: 'PLN',
} as const;

const w = shopPolicyWords.en;
const field = w.low + ' (' + w.unit + ')';

function policy(settings: Partial<Location> = {}) {
  const updateLocation = jest.fn<BusinessApi['updateLocation']>();
  const onSaved = jest.fn();
  const onRefresh = jest.fn();
  const location = { id: 'loc', version: 4, name: 'Centre', ...settings } as Location;
  act(() =>
    root.render(
      h(ShopPolicyRows, {
        api: { updateLocation } as unknown as BusinessApi,
        salon,
        locale: 'en',
        t,
        location,
        canEdit: true,
        onSaved,
        onRefresh,
      }),
    ),
  );
  return { updateLocation, onSaved, onRefresh, location };
}

it('announces defaults at 320px and 200% text and saves zero as an active warning', async () => {
  const { updateLocation, onSaved, location } = policy();
  expect(control([w.hold, w.missed, '14 days'].join(', ')).accessibilityRole).toBe('button');
  expect(control(w.pause).value).toBe(false);
  for (const title of [w.hold, w.warn, w.pause]) {
    const group = [...mockControls].find(
      (c) =>
        c.style?.flexBasis === '100%' &&
        Array.isArray(c.children) &&
        c.children.some((child) => child.props.children === title),
    );
    expect(group).toBeDefined();
  }
  await press([w.warn, w.low, w.off].join(', '));
  expect(control(field).value).toBe('');
  change(field, '0');
  updateLocation.mockResolvedValue({ version: 5 } as Location);
  await press(w.done);
  expect(updateLocation).toHaveBeenCalledWith('org', 'loc', 4, { shopLowStockAt: 0 });
  expect(onSaved).toHaveBeenCalledWith({ ...location, version: 5, shopLowStockAt: 0 });
});

it('keeps an empty draft after a missing version and clears only the threshold on retry', async () => {
  const { updateLocation, onSaved, onRefresh, location } = policy({
    shopLowStockAt: 0,
    shopPaused: true,
    shopReservationDays: 11,
  });
  updateLocation
    .mockResolvedValueOnce({ shopLowStockAt: null } as Location)
    .mockResolvedValueOnce({ version: 5 } as Location);
  await press([w.warn, w.low, '0 ' + w.unit].join(', '));
  expect(control(field).value).toBe('0');
  change(field, '');
  await press(w.done);
  expect(onSaved).not.toHaveBeenCalled();
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(control(field).value).toBe('');
  await press(w.done);
  expect(updateLocation).toHaveBeenLastCalledWith('org', 'loc', 4, { shopLowStockAt: null });
  expect(onSaved).toHaveBeenCalledWith({ ...location, version: 5, shopLowStockAt: null });
});

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('locks both policy controls immediately and ignores a late invalid reply after leaving', async () => {
  const { updateLocation, onSaved, onRefresh } = policy();
  const late = pending<Location>();
  updateLocation.mockReturnValue(late.promise);
  const toggle = control(w.pause).onValueChange!;
  act(() => {
    toggle(true);
    toggle(false);
  });
  expect(updateLocation).toHaveBeenCalledTimes(1);
  expect(control([w.warn, w.low, w.off].join(', ')).disabled).toBe(true);
  act(() => root.render(null));
  await act(async () => late.resolve({ version: 4 } as Location));
  expect(onSaved).not.toHaveBeenCalled();
  expect(onRefresh).not.toHaveBeenCalled();
});

const s = t.setup;
const more = t.navigation.more + ': ' + s.title;
const retry = t.day.refresh + ': ' + s.title;
function setup(onHide?: () => void) {
  const selected = { ...salon };
  const api = {
    location: jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ bookingTerms: '  ', privacyPolicy: '' }),
    services: jest.fn<() => Promise<unknown>>().mockResolvedValue([]),
    staff: jest.fn<() => Promise<unknown>>().mockResolvedValue([]),
    workingHours: jest.fn<() => Promise<unknown>>(),
  };
  const onOpen = jest.fn();
  const render = async () => {
    await act(async () =>
      root.render(
        h(SetupCard, { api: api as unknown as BusinessApi, t, salon: selected, onOpen, onHide }),
      ),
    );
  };
  return { api, selected, onOpen, render };
}

it('offers all five steps for an empty salon with full accessible names at 320px and 200% text', async () => {
  const { api, render, onOpen } = setup();
  await render();
  expect(api.workingHours).not.toHaveBeenCalled();
  const lead = fill(s.lead, { n: '5' });
  expect(control(s.title + ': ' + lead).children).toBe(s.title);
  expect(control(more).accessibilityState?.expanded).toBe(false);
  await press(more);
  expect(control(more).accessibilityState?.expanded).toBe(true);
  for (const step of ['services', 'team', 'hours', 'legal', 'online'] as const) {
    const label = s.go + ': ' + s.steps[step] + ' — ' + s.todoLabel;
    const text = [...mockControls].find((c) => c.children === s.steps[step]);
    expect(text).toBeDefined();
    expect(text?.numberOfLines).toBeUndefined();
    await press(label);
    expect(onOpen).toHaveBeenLastCalledWith(step);
  }
});

it('omits ready Polish terms and allows hiding unfinished steps', async () => {
  const hide = jest.fn();
  const { api, render } = setup(hide);
  api.location.mockResolvedValue({ country: 'PL', legalReady: true, onlineBookingEnabled: false });
  await render();
  await press(more);
  expect([...mockControls].some((c) => c.accessibilityLabel?.includes(s.steps.legal))).toBe(false);
  await press(t.visit.close + ': ' + s.title);
  expect(hide).toHaveBeenCalledTimes(1);
});

it('retries missing lists and incomplete hours, then hides only after all steps are ready', async () => {
  const { api, render } = setup();
  api.location.mockResolvedValue({
    bookingTerms: 'Terms',
    privacyPolicy: 'Privacy',
    onlineBookingEnabled: true,
  });
  api.services.mockResolvedValueOnce(undefined).mockResolvedValue([{ id: 'cut', active: true }]);
  api.staff.mockResolvedValue([
    { id: 'one', active: true, serviceIds: ['cut'] },
    { id: 'two', active: true, serviceIds: ['cut'] },
  ]);
  api.workingHours
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({
      weekly: [{ weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] }],
    })
    .mockResolvedValueOnce({ weekly: [] })
    .mockResolvedValue({
      weekly: [{ weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] }],
    });
  await render();
  expect(api.workingHours).not.toHaveBeenCalled();
  await press(retry);
  expect(api.workingHours).toHaveBeenCalledTimes(1);
  await press(retry);
  expect(api.workingHours).toHaveBeenLastCalledWith('org', 'loc', 'two');
  await press(more);
  await press(s.go + ': ' + s.steps.hours + ' — ' + s.todoLabel);
  act(() => root.render(null));
  await render();
  expect(api.workingHours).toHaveBeenLastCalledWith('org', 'loc', 'two');
  expect(mockControls.size).toBe(0);
});

it('does not let a late location replace the menu cache after leaving and returning', async () => {
  const { api, selected, render } = setup();
  const late = pending<Location>();
  api.location.mockReturnValueOnce(late.promise).mockResolvedValue({ version: 6 });
  await render();
  expect(control(s.title + ': ' + t.loading).accessibilityRole).toBe('progressbar');
  act(() => root.render(null));
  await render();
  await act(async () => late.resolve({ version: 5 } as Location));
  expect(menuLocationCache.peek(selected, salonSelectionKey(selected))).toEqual({ version: 6 });
  expect(control(more).accessibilityRole).toBe('button');
});
