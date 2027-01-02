import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type WorkingHours } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { TeamScreen } from '../src/screens/TeamScreen';
import { TeamHoursScreen } from '../src/screens/TeamHoursScreen';
import { ScheduleScreen } from '../src/screens/ScheduleScreen';
import { SettleWindow } from '../src/screens/SettleWindow';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: jest.fn() },
  Keyboard: { dismiss: jest.fn(), addListener: () => ({ remove: jest.fn() }) },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('../src/screens/StaffProfileSection', () => ({}));
jest.mock('../src/screens/PermissionsScreen', () => ({}));
jest.mock('../src/screens/StaffDragHandle', () => ({}));

// Run the screen handlers with stable hook slots across renders. Only mount effects
// are needed here. Native layout and accessibility are exercised in Playwright.
let slots: unknown[], cursor: number, mounting: boolean;
function mockState(initial: unknown) {
  const index = cursor++;
  if (mounting) slots[index] = typeof initial === 'function' ? initial() : initial;
  return [
    slots[index],
    (next: unknown) => {
      slots[index] = typeof next === 'function' ? next(slots[index]) : next;
    },
  ];
}
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: (initial: unknown) => mockState(initial),
  useRef: (current: unknown) => mockState({ current })[0],
  useId: () => 'field',
  useEffect: (effect: () => void) => {
    if (mounting) effect();
  },
  useCallback: (fn: unknown) => fn,
  useContext: () => null,
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));

type Control = {
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  onChange?: (value: { start: string; end: string }) => void;
  onToggle?: (on: boolean) => void;
  onPick?: (date: string) => void;
  value?: unknown;
  onPress?: () => void;
  /** The save bar at the bottom. */
  onSave?: () => unknown;
  onChangeText?: (text: string) => void;
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  error?: string;
  busy?: boolean;
  staffId?: string;
  onBlock?: () => void;
  onChanged?: () => void;
  onBack?: () => void;
  count?: number;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
async function mount(screen: () => ReactNode) {
  slots = [];
  mounting = true;
  const render = () => {
    cursor = 0;
    const result = controls(screen());
    mounting = false;
    return result;
  };
  render();
  await settle();
  const get = (name: string) =>
    render().find((c) => c.label === name || c.accessibilityLabel === name)!;
  return {
    render,
    get,
    press: async (name: string) => {
      const item = get(name);
      (item.onPress ?? item.onSave)!();
      await settle();
    },
  };
}
const today = '2026-12-23';
const props = {
  t,
  locale: 'pl',
  today,
  staffId: 'a',
  timeZone: 'UTC',
  salon: {
    orgId: 'o',
    orgName: 'O',
    locationId: 'l',
    locationName: 'L',
    role: 'owner',
    city: '',
    currency: 'PLN',
  },
  onBack: jest.fn<() => void>(),
  onOpenHours: jest.fn<() => void>(),
} as const;
const anna = { id: 'a', displayName: 'Anna', active: true, sortOrder: 0 };
const ola = { ...anna, id: 'b', displayName: 'Ola', sortOrder: 1 };
const hours: WorkingHours = { timezone: 'UTC', weekly: [], overrides: [] };
const invalid = (path: string) =>
  new ApiError(400, 'bad', 'VALIDATION_ERROR', [{ path, message: 'bad' }]);

it('checks a truncated invitation before sending again, including a changed role', async () => {
  const email = 'em@example.test';
  const invite = jest.fn(async () => {
    throw new ApiError(201, 'Invalid JSON response');
  });
  const api = {
    staff: async () => [],
    members: async () => [],
    invite,
    invitations: async () =>
      invite.mock.calls.length
        ? [{ id: 'i', role: 'staff', email, status: 'pending', locationIds: ['l'] }]
        : [],
  } as unknown as BusinessApi;
  const { press, get, render } = await mount(() => TeamScreen({ ...props, api }));
  await press(t.team.newPerson);
  get(t.team.email).onChangeText!(email);
  await press(t.team.send);
  await press(t.team.roles.manager);
  await press(t.team.send);
  expect(render().some((c) => c.children === t.rights.changedMeanwhile)).toBe(true);
  await press(t.team.roles.staff);
  await press(t.team.send);
  expect(get(t.team.newPerson)).toBeDefined();
  expect(invite).toHaveBeenCalledTimes(1);
});

it('opens only the new namesake after a lost creation response', async () => {
  const createStaff = jest.fn(async () => {
    throw new ApiError(201, 'Invalid JSON response');
  });
  const api = {
    staff: async () => (createStaff.mock.calls.length ? [anna, { ...anna, id: 'new' }] : [anna]),
    services: async () => [],
    createStaff,
  } as unknown as BusinessApi;
  const { press, get, render } = await mount(() => TeamHoursScreen({ ...props, api }));
  await press(t.staffProfile.add);
  get(t.staffProfile.newName).onChangeText!('Anna');
  await press(t.staffProfile.create);
  await press(t.staffProfile.create);
  expect(render()[0]?.staffId).toBe('new');
  expect(createStaff).toHaveBeenCalledTimes(1);
});

it('keeps the confirmed order after a gateway timeout', async () => {
  const reorderStaff = jest.fn(async () => {
    throw new ApiError(504, 'timeout');
  });
  const api = {
    staff: async () =>
      reorderStaff.mock.calls.length
        ? [
            { ...ola, sortOrder: 0 },
            { ...anna, sortOrder: 1 },
          ]
        : [anna, ola],
    reorderStaff,
  } as unknown as BusinessApi;
  const { get, render } = await mount(() => TeamHoursScreen({ ...props, api }));
  get('Anna').onAccessibilityAction!({ nativeEvent: { actionName: 'moveDown' } });
  await settle();
  expect(
    render()
      .filter((c) => c.onAccessibilityAction)
      .map((c) => c.accessibilityLabel),
  ).toEqual(['Ola', 'Anna']);
  expect(render().some((c) => c.children === t.staffProfile.orderSaved)).toBe(true);
  expect(reorderStaff).toHaveBeenCalledTimes(1);
});

const s = t.schedule;
const saveToday = fill(s.saveDates, { dates: '23 grudnia' });
it('maps the submitted day after a day off and verifies a lost weekly save', async () => {
  let saved = hours;
  const setWorkingHours = jest.fn(
    async (_o: string, _l: string, _id: string, weekly: WorkingHours['weekly']) => {
      if (setWorkingHours.mock.calls.length === 1) throw invalid('days.0.intervals.0.end');
      saved = { ...hours, weekly };
      throw new Error('lost');
    },
  );
  const api = {
    workingHours: async () => saved,
    timeOff: async () => [],
    setWorkingHours,
  } as unknown as BusinessApi;
  const { get, press, render } = await mount(() => ScheduleScreen({ ...props, api }));
  get('wtorek').onToggle!(true);
  expect(get('wtorek').value).toMatchObject({ start: '09:00', end: '17:00' });
  await press(s.saveWeek);
  expect(get('wtorek').error).toBeTruthy();
  expect(get('poniedziałek').error).toBeUndefined();
  expect(get(s.saveWeek).busy).toBe(false);
  get('wtorek').onChange!({ start: '09:00', end: '18:00' });
  await press(s.saveWeek);
  await press(s.saveWeek);
  expect(render().some((c) => c.children === s.weekSaved)).toBe(true);
  expect(setWorkingHours).toHaveBeenCalledTimes(2);
  expect(setWorkingHours).toHaveBeenLastCalledWith('o', 'l', 'a', [
    { weekday: 2, intervals: [{ start: '09:00', end: '18:00' }] },
  ]);
  // Nothing left to save: no request that could overwrite someone else's change.
  expect(get(s.saveWeek)).toBeUndefined();
});

it.each(['start', 'end', 'note'])(
  'shows %s at the rejected field and avoids a second absence',
  async (path) => {
    let saved: unknown[] = [];
    const addTimeOff = jest.fn(
      async (_o: string, _l: string, _id: string, body: { start: string; end: string }) => {
        if (addTimeOff.mock.calls.length === 1) throw invalid(path);
        saved = [{ ...body, id: 'off', startsAt: body.start + 'Z', endsAt: body.end + 'Z' }];
        throw new Error('lost');
      },
    );
    const api = {
      workingHours: async () => hours,
      timeOff: async () => saved,
      addTimeOff,
    } as unknown as BusinessApi;
    const { get, press, render } = await mount(() => ScheduleScreen({ ...props, api }));
    await press(s.absence);
    expect(get(s.save)).toMatchObject({ disabled: true });
    render().find((c) => c.onPick)!.onPick!(today);
    await press(saveToday);
    if (path === 'note') expect(get(s.note).error).toBe(t.error.generic);
    else expect(get(s.absence)).toMatchObject({ 'aria-invalid': true });
    expect(get(saveToday).busy).toBe(false);
    await press(saveToday);
    await press(saveToday);
    expect(render().some((c) => c.children === s.added)).toBe(true);
    expect(addTimeOff).toHaveBeenCalledTimes(2);
  },
);

it('asks before a day off covers visits and saves it once after a lost answer', async () => {
  let saved: unknown[] = [];
  const sent: { checkAppointments?: boolean; start: string; end: string }[] = [];
  const addTimeOff = async (_o: string, _l: string, _id: string, body: (typeof sent)[number]) => {
    sent.push(body);
    if (body.checkAppointments)
      throw new ApiError(409, 'busy', 'APPOINTMENTS_IN_THE_WAY', [], sent.length + 1);
    if (sent.length === 4) throw new Error('lost');
    const off = { ...body, id: 'off', startsAt: body.start + 'Z', endsAt: body.end + 'Z' };
    saved = [off];
    return off;
  };
  const api = {
    workingHours: async () => hours,
    timeOff: async () => saved,
    addTimeOff,
  } as unknown as BusinessApi;
  const { press, render } = await mount(() => ScheduleScreen({ ...props, api }));
  const ask = () => render().find((c) => c.onBlock);
  await press(s.absence);
  render().find((c) => c.onPick)!.onPick!(today);
  await press(saveToday);
  expect(ask()!.count).toBe(2);
  ask()!.onBack!();
  expect(ask()).toBeUndefined();
  expect(saved).toEqual([]);
  // The form is as it was, and saving it again asks again.
  await press(saveToday);
  await press(saveToday);
  ask()!.onBlock!();
  await settle();
  expect(ask()).toBeUndefined();
  expect(render().some((c) => c.children === t.error.network)).toBe(true);
  // Agreed already: the same request, no second question.
  await press(saveToday);
  expect(ask()).toBeUndefined();
  expect(render().some((c) => c.children === s.added)).toBe(true);
  const range = { start: today + 'T00:00', end: '2026-12-24T00:00' };
  const checked = { ...range, checkAppointments: true };
  expect(sent).toEqual([checked, checked, checked, range, range]);
});

it('repeats an unanswered day off with the same key and adds it again with a new one', async () => {
  const keys: (string | undefined)[] = [];
  let saved: unknown[] = [];
  const addTimeOff = async (...args: unknown[]) => {
    keys.push(args[4] as string | undefined);
    if (keys.length < 3) throw new Error('lost');
    const body = args[3] as { start: string; end: string };
    const off = { ...body, id: 'off', startsAt: body.start + 'Z', endsAt: body.end + 'Z' };
    saved = [off];
    return off;
  };
  const api = {
    workingHours: async () => hours,
    timeOff: async () => saved,
    addTimeOff,
  } as unknown as BusinessApi;
  const { press, render } = await mount(() => ScheduleScreen({ ...props, api }));
  const pick = async () => {
    await press(s.absence);
    render().find((c) => c.onPick)!.onPick!(today);
  };
  await pick();
  for (let i = 0; i < 3; i += 1) await press(saveToday);
  expect(render().some((c) => c.children === s.added)).toBe(true);
  saved = [];
  await pick();
  await press(saveToday);
  expect(keys).toHaveLength(4);
  expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
  expect(keys.slice(1, 3)).toEqual([keys[0], keys[0]]);
  expect(keys[3]).not.toBe(keys[0]);
});

it('lets someone without access to the visits of others add a day off', async () => {
  const sent: object[] = [];
  const addTimeOff = async (_o: string, _l: string, _id: string, body: object) => {
    sent.push(body);
    if ('checkAppointments' in body) throw new ApiError(403, 'no', 'FORBIDDEN');
    return { ...body, id: 'off' };
  };
  const api = {
    workingHours: async () => hours,
    timeOff: async () => [],
    addTimeOff,
  } as unknown as BusinessApi;
  const salon = { ...props.salon, role: 'staff' } as const;
  const { press, render } = await mount(() =>
    ScheduleScreen({ ...props, salon, manageTeam: true, api }),
  );
  await press(s.absence);
  render().find((c) => c.onPick)!.onPick!(today);
  await press(saveToday);
  expect(sent).toHaveLength(2);
  expect(sent[1]).not.toHaveProperty('checkAppointments');
  expect(render().some((c) => c.children === s.added)).toBe(true);
});

it('puts a closable settlement window off and leaves a required one nothing to close it with', async () => {
  const settle = { date: today, staffId: 'a', required: false, missing: 13, missingGrosze: 104000 };
  const onSettle = jest.fn();
  const onClose = jest.fn();
  const show = (required: boolean) =>
    mount(() =>
      SettleWindow({
        t,
        locale: 'pl',
        today,
        currency: 'PLN',
        settle: { ...settle, required },
        onSettle,
        onClose,
        onChangeSalon: jest.fn(),
        onSignOut: jest.fn(),
      }),
    );
  const closable = await show(false);
  await closable.press(t.reminder.later);
  await closable.press(t.visit.close);
  expect(onClose).toHaveBeenCalledTimes(2);
  await closable.press(t.reminder.now);
  expect(onSettle).toHaveBeenCalledTimes(1);
  const required = await show(true);
  expect(required.get(t.reminder.later)).toBeUndefined();
  expect(required.get(t.visit.close)).toBeUndefined();
  expect(required.get(t.changeSalon)).toBeDefined();
  expect(required.get(t.signOut)).toBeDefined();
  await required.press(t.reminder.open);
  expect(onSettle).toHaveBeenCalledTimes(2);
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('releases Save without posting when the absence check stalls', async () => {
  const timeOff = jest
    .fn<BusinessApi['timeOff']>()
    .mockResolvedValueOnce([])
    .mockImplementation(() => new Promise(() => {}));
  const addTimeOff = jest.fn();
  const api = { workingHours: async () => hours, timeOff, addTimeOff } as unknown as BusinessApi;
  const { get, press, render } = await mount(() => ScheduleScreen({ ...props, api }));
  await press(s.absence);
  render().find((c) => c.onPick)!.onPick!(today);
  jest.useFakeTimers();
  try {
    get(saveToday).onPress!();
    expect(get(saveToday).busy).toBe(true);
    await jest.advanceTimersByTimeAsync(30000);
    expect(get(saveToday).busy).toBe(false);
    expect(render().some((c) => c.children === t.error.network)).toBe(true);
    expect(addTimeOff).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('restores the last confirmed order on a server rejection even if a stale read would match', async () => {
  const staff = jest
    .fn(async () => [
      { ...ola, sortOrder: 0 },
      { ...anna, sortOrder: 1 },
    ])
    .mockResolvedValueOnce([anna, ola]);
  const reorderStaff = jest.fn(async () => {
    throw new ApiError(500, 'failed');
  });
  const api = { staff, reorderStaff } as unknown as BusinessApi;
  const { get, render } = await mount(() => TeamHoursScreen({ ...props, api }));
  get('Anna').onAccessibilityAction!({ nativeEvent: { actionName: 'moveDown' } });
  await settle();
  expect(
    render()
      .filter((c) => c.onAccessibilityAction)
      .map((c) => c.accessibilityLabel),
  ).toEqual(['Anna', 'Ola']);
  expect(render().some((c) => c.children === t.error.generic)).toBe(true);
  expect(staff).toHaveBeenCalledTimes(1);
  expect(reorderStaff).toHaveBeenCalledTimes(1);
});

it.each([404, 504])('checks special hours after DELETE returns %i', async (status) => {
  const special = { date: today, intervals: [{ start: '11:00', end: '15:00' }] };
  let overrides = [special];
  const removeSpecialDay = jest.fn(async () => {
    throw new ApiError(status, 'failed');
  });
  const api = {
    workingHours: async () => ({ ...hours, overrides }),
    timeOff: async () => [],
    removeSpecialDay,
  } as unknown as BusinessApi;
  const { get, press, render } = await mount(() => ScheduleScreen({ ...props, api }));
  await press(s.specialRemove);
  await press(s.yes);
  expect(render().some((c) => c.children === s.specialRemoved)).toBe(false);
  expect(get(s.no)).toBeDefined();
  overrides = [];
  await press(s.yes);
  expect(render().some((c) => c.children === s.specialRemoved)).toBe(true);
  expect(get(s.yes)).toBeUndefined();
  expect(removeSpecialDay).toHaveBeenCalledTimes(2);
});

it('keeps the latest leave list when adding another absence fails and the owner goes back', async () => {
  const other = {
    id: 'other',
    start: '2026-12-24T10:00',
    end: '2026-12-24T11:00',
    startsAt: '2026-12-24T10:00Z',
    endsAt: '2026-12-24T11:00Z',
    note: 'Urlop',
  };
  let saved = [other];
  const addTimeOff = jest.fn(async () => {
    throw new Error('offline');
  });
  const api = {
    workingHours: async () => hours,
    timeOff: async () => saved,
    addTimeOff,
  } as unknown as BusinessApi;
  const { press, render } = await mount(() => ScheduleScreen({ ...props, api }));
  const hasLeave = () => render().some((c) => c.children === other.note);
  expect(hasLeave()).toBe(true);
  await press(s.absence);
  saved = [];
  render().find((c) => c.onPick)!.onPick!(today);
  await press(saveToday);
  expect(addTimeOff).toHaveBeenCalledTimes(1);
  await press(s.back);
  expect(hasLeave()).toBe(false);
});

it('N29 keeps the edited week, opens the right visit and asks again when the list changes', async () => {
  const calls: (string | undefined)[] = [];
  const setWorkingHours = async (
    _org: string,
    _loc: string,
    _staff: string,
    weekly: WorkingHours['weekly'],
    confirm?: string,
  ) => {
    calls.push(confirm);
    if (confirm === 'b') return { ...hours, weekly };
    const id = confirm ? 'second' : 'first';
    throw new ApiError(409, 'conflict', 'APPOINTMENTS_IN_THE_WAY', [], 1, {
      confirmHours: confirm ? 'b' : 'a',
      affectedVisits: [{ id, startAt: '2027-01-04T08:00:00Z', endAt: '2027-01-04T08:45:00Z' }],
    });
  };
  const api = {
    workingHours: async () => ({
      ...hours,
      timezone: 'Europe/Warsaw',
      weekly: [{ weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] }],
    }),
    timeOff: async () => [],
    setWorkingHours,
  } as unknown as BusinessApi;
  const { get, press, render } = await mount(() => ScheduleScreen({ ...props, api }));
  get('poniedziałek').onToggle!(false);
  await press(s.saveWeek);
  await press(s.cancel);
  expect(calls).toEqual([undefined]);
  await press(s.saveWeek);
  const review = async (id: string) => {
    const row = render().find((item) => item.label?.includes('09:00–09:45'))!;
    await press(row.label!);
    const card = render().find((item) => item.onChanged)!;
    expect(card).toMatchObject({ id, canChange: true });
    card.onBack!();
    await press('Zapisz grafik bez zmiany wizyt');
  };
  await review('first');
  await review('second');
  expect(calls).toEqual([undefined, undefined, 'a', 'b']);
  expect(render().some((item) => item.children === s.weekSaved)).toBe(true);
});
