import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { BusinessNetwork } from '../src/network';
import { HappyHoursScreen } from '../src/screens/HappyHoursScreen';
import { LoyaltyScreen } from '../src/screens/LoyaltyScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
  useCallback: vi.fn(),
  useRef: vi.fn(),
  useId: () => 'id',
}));
const resetDraft = vi.fn();
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (key: string) => [
    key === 'promotion.form'
      ? { kind: 'lastMinute', hours: '12', percent: '25', staffIds: [] }
      : { enabled: true },
    vi.fn(),
    resetDraft,
  ],
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

type Control = { label?: string; message?: string; onPress?: () => void; children?: ReactNode };
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

const program = { version: 4, enabled: false, earnRules: [] };
const flush = () => vi.advanceTimersByTimeAsync(0);
async function mount(
  screen: 'hours' | 'loyalty',
  request: (path: string, init: RequestInit) => Promise<Response> | undefined,
) {
  vi.useFakeTimers();
  const network = new BusinessNetwork();
  const paths: string[] = [];
  const api = new BusinessApi(
    '',
    { get: async () => null, set: async () => {} },
    async (url, init) => {
      if (url.includes('/auth/')) return Response.json({ accessToken: 'test' });
      const path = url.split('/').at(-1)!.split('?')[0]!;
      paths.push(path);
      return (
        request(path, init!) ??
        Response.json(
          path === 'program'
            ? program
            : path === 'products'
              ? { products: [] }
              : path === 'happy-hours'
                ? { rules: [] }
                : [],
        )
      );
    },
    'test',
    network,
  );
  await api.verifyCode({ email: 'a@example.org' }, '123456', 'pl');

  // Run the screen's hooks in order, preserving refs and rerunning only changed effects.
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const callbacks: Parameters<typeof useCallback>[0][] = [];
  const effects: { deps?: React.DependencyList; cleanup: ReturnType<React.EffectCallback> }[] = [];
  let i = 0,
    r = 0,
    c = 0,
    e = 0;
  const changed = vi.fn();
  vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
    const index = i++;
    if (index === state.length) state.push(initial);
    return [
      state[index],
      (value: unknown) => {
        changed();
        state[index] = typeof value === 'function' ? value(state[index]) : value;
      },
    ];
  });
  vi.mocked(useRef).mockImplementation((initial: unknown) => (refs[r++] ??= { current: initial }));
  vi.mocked(useCallback).mockImplementation((fn) => (callbacks[c++] ??= fn));
  vi.mocked(useEffect).mockImplementation((effect, deps) => {
    const index = e++;
    const previous = effects[index];
    if (previous && deps?.every((d, k) => d === previous.deps?.[k])) return;
    previous?.cleanup?.();
    effects[index] = { deps, cleanup: effect() };
  });
  const props = {
    api,
    t: pl,
    locale: 'pl' as const,
    timeZone: 'UTC',
    salon: {
      orgId: 'org',
      locationId: 'loc',
      orgName: 'Org',
      locationName: 'Salon',
      city: '',
      currency: 'PLN',
      role: 'owner' as const,
    },
    onBack: () => effects.forEach((effect) => effect.cleanup?.()),
  };
  function render() {
    i = r = c = e = 0;
    if (screen === 'hours') return controls(HappyHoursScreen(props));
    const content = LoyaltyScreen(props).props.children;
    return controls(content.type(content.props));
  }
  const press = (label: string) => render().find((item) => item.label === label)!.onPress!();
  render();
  await flush();
  return { paths, render, press, network, changed };
}

it.each(['program', 'transactions', 'services', 'products'])(
  'retries only the stalled loyalty %s read',
  async (resource) => {
    let stalled: AbortSignal | undefined;
    const m = await mount('loyalty', (path, init) => {
      if (path === resource && !stalled) {
        stalled = init.signal!;
        return new Promise(() => {});
      }
    });
    await vi.advanceTimersByTimeAsync(31000);
    expect(m.render().some((item) => item.children === pl.loading)).toBe(false);
    m.network.snapshot()!.retry!();
    await flush();
    m.render();
    await flush();
    expect(stalled?.aborted).toBe(true);
    expect(m.paths.slice(4)).toEqual([resource]);
    expect(m.network.snapshot()).toBeNull();
    expect(m.render().some((item) => item.label === pl.loyalty.rulesSave)).toBe(true);
  },
);

it.each(['happy-hours', 'staff', 'services'])(
  'reloads all three lists after losing %s',
  async (resource) => {
    let offline = true;
    const m = await mount('hours', (path) =>
      offline && path === resource ? Promise.reject(new TypeError()) : undefined,
    );
    offline = false;
    const first = m.paths.slice();
    expect(first).toHaveLength(3);
    m.network.snapshot()!.retry!();
    await flush();
    m.render();
    await flush();
    expect(m.paths).toEqual([...first, ...first]);
    expect(m.network.snapshot()).toBeNull();
    expect(m.render().some((item) => item.children === pl.error.network)).toBe(false);
    expect(m.render().some((item) => item.children === pl.happyHours.empty)).toBe(true);
  },
);

it('reconciles a lost PUT and ignores a simultaneous second tap', async () => {
  const writes: unknown[] = [];
  const m = await mount('hours', (path, init) => {
    if (path !== 'happy-hours') return;
    if (init.method === 'PUT') {
      writes.push(JSON.parse(String(init.body)).rules);
      return Promise.reject(new TypeError());
    }
    return Promise.resolve(Response.json({ rules: writes.length ? writes[0] : [] }));
  });
  const save = m.render().find((item) => item.label === pl.happyHours.save)!.onPress!;
  save();
  save();
  await flush();
  expect(resetDraft).not.toHaveBeenCalled();
  m.press(pl.happyHours.save);
  await flush();
  expect(m.paths.filter((path) => path === 'happy-hours')).toHaveLength(4);
  expect(writes).toHaveLength(1);
  expect(resetDraft).toHaveBeenCalledTimes(1);
});

it('keeps the submitted version after a lost response and shows a form conflict', async () => {
  const versions: number[] = [];
  const m = await mount('loyalty', (path, init) => {
    if (path !== 'program') return;
    if (init.method === 'GET')
      return Promise.resolve(
        Response.json(versions.length ? { ...program, version: 6, cashbackPercent: 17 } : program),
      );
    versions.push(JSON.parse(String(init.body)).version);
    return versions.length === 1
      ? Promise.reject(new TypeError())
      : Promise.resolve(Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 }));
  });
  m.press(pl.loyalty.rulesSave);
  await flush();
  m.press(pl.loyalty.rulesSave);
  await flush();
  expect(m.render().some((item) => item.message === pl.loyalty.conflict)).toBe(true);
  await flush();
  expect(m.paths.filter((path) => path === 'program')).toHaveLength(4);
  expect(versions).toEqual([4, 4]);
  expect(resetDraft).not.toHaveBeenCalled();
});

it.each([200, 409])('ignores a late %i after Back', async (status) => {
  let finish!: () => void;
  const m = await mount('loyalty', (_, init) =>
    init.method === 'PUT'
      ? new Promise((resolve) => {
          finish = () => resolve(Response.json({ ...program, version: 5 }, { status }));
        })
      : undefined,
  );
  m.press(pl.loyalty.rulesSave);
  await flush();
  m.press(pl.loyalty.back);
  m.changed.mockClear();
  finish();
  await flush();
  expect(m.changed).not.toHaveBeenCalled();
  expect(resetDraft).not.toHaveBeenCalled();
});
