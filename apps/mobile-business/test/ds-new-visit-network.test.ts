import {
  Children,
  isValidElement,
  useContext,
  useState,
  useRef,
  useEffect,
  type ReactNode,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { BusinessNetwork } from '../src/network';
import { pl } from '../src/locales/pl';
import type { MyRights } from '../src/newVisit';
import { NewVisitScreen } from '../src/screens/NewVisitScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
const { reload, draft, clear } = vi.hoisted(() => ({
  reload: vi.fn(),
  draft: new Map<string, unknown>(),
  clear: vi.fn(),
}));
vi.mock('expo', () => ({ reloadAppAsync: reload }));
// Every context of this harness is the network.
vi.mock('../src/settleHold', () => ({ useSettleHold: () => {} }));
vi.mock('../src/formDrafts', () => ({
  useClearFormDraft: () => clear,
  useFormDraft: (key: string, initial: unknown) => {
    const field = key.split('.').pop()!;
    return [
      draft.has(field) ? draft.get(field) : initial,
      (value: unknown) => draft.set(field, value),
    ];
  },
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useContext: vi.fn(),
  useState: vi.fn(),
  useRef: vi.fn(),
  useEffect: vi.fn(),
  useId: () => 'field',
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (fn: unknown) => useRef(fn).current,
  useEffectEvent: (fn: unknown) => fn,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  draft.clear();
});

const date = '2027-01-15';
const start = date + 'T10:00:00Z';
const service = {
  id: 'cut',
  active: true,
  name: 'Cut',
  staffIds: ['anna'],
  durationMinutes: 30,
  priceGrosze: 9000,
};
const staff = { id: 'anna', active: true, displayName: 'Anna', serviceIds: ['cut'] };
const customer = { id: 'ewa', name: 'Ewa', phone: null };
const availability = {
  durationMinutes: 30,
  slots: [{ date, time: '11:00', start, staffIds: ['anna'] }],
};
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
type Control = {
  action?: ReactNode;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child)
      ? [child.props, ...controls(child.props.action), ...controls(child.props.children)]
      : [],
  );
}

async function setup(waitlistId?: string) {
  vi.useFakeTimers();
  for (const [key, value] of Object.entries({
    serviceId: 'cut',
    staffId: 'anna',
    clientId: 'ewa',
    note: 'DS',
    start,
  }))
    draft.set(key, value);
  const network = new BusinessNetwork();
  const created = vi.fn();
  const requests: {
    name: string;
    url: string;
    reply: (data: unknown, status?: number) => void;
    lose: () => void;
  }[] = [];
  const api = new BusinessApi(
    '',
    { get: async () => 'refresh', set: vi.fn() },
    async (url) => {
      if (url.includes('/auth/code/verify')) return Response.json({ accessToken: 'token' });
      if (url.includes('/auth/refresh')) return new Response('{}', { status: 401 });
      return new Promise<Response>((resolve, reject) =>
        requests.push({
          name: url.split('?')[0]!.split('/').pop()!,
          url,
          reply: (data, status = 200) => resolve(Response.json(data, { status })),
          lose: () => reject(new TypeError()),
        }),
      );
    },
    undefined,
    network,
  );
  await api.verifyCode({ email: 'a@example.org' }, '123456', 'pl');
  const salon = {
    orgId: 'o',
    orgName: 'O',
    locationId: 'l',
    locationName: 'L',
    role: 'owner' as const,
    city: 'Warsaw',
    currency: 'PLN',
  };
  const me = { role: 'owner', permissions: { bookOutsideHours: true } } as MyRights;
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const effects: { deps?: React.DependencyList; cleanup: ReturnType<React.EffectCallback> }[] = [];
  // Keep hook state and run effect cleanup on each selection change.
  function render() {
    let i = 0,
      r = 0,
      e = 0;
    vi.mocked(useContext).mockReturnValue(network);
    vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
      const index = i++;
      if (index === state.length) state.push(initial);
      return [
        state[index],
        (v) => {
          state[index] = typeof v === 'function' ? v(state[index]) : v;
        },
      ];
    });
    vi.mocked(useRef).mockImplementation((value: unknown) => (refs[r++] ??= { current: value }));
    vi.mocked(useEffect).mockImplementation((fn, deps) => {
      const index = e++,
        prev = effects[index];
      if (prev && deps?.every((d, k) => d === prev.deps?.[k])) return;
      prev?.cleanup?.();
      effects[index] = { deps, cleanup: fn() };
    });
    return controls(
      NewVisitScreen({
        api,
        t: pl,
        locale: 'pl',
        salon,
        timeZone: 'Europe/Warsaw',
        today: date,
        date,
        me,
        mineId: null,
        preset: waitlistId
          ? {
              waitlistId,
              serviceId: service.id,
              staffId: staff.id,
              date,
              client: { name: 'Ewa', phone: '+48600500400', email: '' },
            }
          : undefined,
        onBack: vi.fn(),
        onCreated: created,
      }),
    );
  }
  const all = (name: string) => requests.filter((r) => r.name === name);
  const last = (name: string) => all(name).at(-1)!;
  async function load() {
    render();
    await tick();
    last('services').reply([service]);
    last('staff').reply([staff]);
    last('ewa')?.reply(customer);
    await tick();
    render();
    await tick(300);
  }
  const save = () => render().find((c) => c.label?.startsWith(pl.newVisit.save))!.onPress!;
  return { render, load, save, all, last, network, created };
}

const replies = {
  services: [service],
  staff: [staff],
  ewa: customer,
  calendar: { staff: [], appointments: [] },
  availability,
  customers: [customer],
};
for (const resource of Object.keys(replies)) {
  it(resource + ' times out and retries the same read once', async () => {
    const { render, last, all, network } = await setup();
    if (resource === 'customers') {
      draft.set('clientId', null);
      draft.set('search', 'Ew');
    }
    render();
    await tick(300);
    for (const key of ['services', 'staff', 'ewa', 'customers'] as const)
      if (key !== resource) last(key)?.reply(replies[key]);
    await tick();
    render();
    await tick();
    for (const key of ['calendar', 'availability'] as const)
      if (key !== resource) last(key)?.reply(replies[key]);
    await tick(15000);
    const retry = network.snapshot()!.retry!;
    retry();
    retry();
    await tick();
    render();
    await tick(300);
    const reads = all(resource);
    expect(reads).toHaveLength(2);
    expect(reads[1]!.url).toBe(reads[0]!.url);
    for (const [key, data] of Object.entries(replies)) last(key)?.reply(data);
    await tick();
    expect(network.snapshot()).toBeNull();
  });
}

it.each(['serviceId', 'staffId', 'date', 'search'])(
  'ignores a stale response after changing %s',
  async (field) => {
    const { load, render, last } = await setup();
    const search = field === 'search';
    if (search) {
      draft.set('clientId', null);
      draft.set('search', 'An');
    }
    await load();
    const previous = last(search ? 'customers' : 'availability');
    draft.set(field, search ? 'Ew' : field === 'date' ? '2027-01-16' : '');
    render();
    await tick(300);
    if (search) last('customers').reply([customer]);
    await tick();
    previous.reply(search ? [{ ...customer, name: 'Anna Old' }] : availability);
    await tick();
    const tree = render();
    if (search) expect(tree.some((c) => c.label === 'Ewa')).toBe(true);
    expect(tree.some((c) => c.label === 'Anna Old' || c.accessibilityLabel === '11:00')).toBe(
      false,
    );
  },
);

it('locks two presses and reconciles the unchanged draft before another POST', async () => {
  const { load, last, save, created, all } = await setup();
  await load();
  last('availability').reply(availability);
  last('calendar').reply({ staff: [] });
  await tick();
  const press = save();
  press();
  press();
  await tick();
  expect(all('appointments')).toHaveLength(1);
  last('appointments').lose();
  await tick();
  expect(clear).not.toHaveBeenCalled();
  expect(draft.get('note')).toBe('DS');
  save()();
  await tick();
  expect(all('calendar')).toHaveLength(2);
  last('calendar').reply({
    appointments: [
      {
        id: 'saved',
        date,
        start,
        staff,
        service,
        customer,
        source: 'manual',
        status: 'confirmed',
        note: 'DS',
        paymentMethod: null,
      },
    ],
  });
  await tick();
  expect(created).toHaveBeenCalledWith(expect.objectContaining({ id: 'saved' }));
  expect(all('appointments')).toHaveLength(1);
  expect(clear).toHaveBeenCalledOnce();
});

it.each([...Object.keys(replies), 'appointments'])(
  'returns to login after %s and refresh both reject the session',
  async (name) => {
    const { load, last, render, save } = await setup();
    if (name === 'customers') {
      draft.set('clientId', null);
      draft.set('search', 'Ew');
    }
    if (['services', 'staff', 'ewa'].includes(name)) {
      render();
      await tick();
    } else await load();
    if (name === 'appointments') {
      last('availability').reply(availability);
      await tick();
      save()();
      await tick();
    }
    last(name).reply({}, 401);
    await tick();
    vi.useRealTimers();
    await vi.dynamicImportSettled();
    expect(reload).toHaveBeenCalledOnce();
  },
);

it('unlocks a stalled waitlist check without creating a visit from a late response', async () => {
  const { load, last, save, all } = await setup('entry');
  draft.set('clientId', null);
  await load();
  last('availability').reply(availability);
  last('calendar').reply({ staff: [] });
  await tick();
  save()();
  await tick(15000);
  const stale = last('waitlist');
  save()();
  await tick();
  expect(all('waitlist')).toHaveLength(2);
  stale.reply({ items: [{ id: 'entry', date, status: 'waiting' }] });
  await tick();
  expect(all('appointments')).toHaveLength(0);
  expect(clear).not.toHaveBeenCalled();
});
