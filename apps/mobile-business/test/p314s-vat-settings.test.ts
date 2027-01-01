import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, VatSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { VatSettingsScreen } from '../src/screens/VatSettingsScreen';

const { reset } = vi.hoisted(() => ({ reset: vi.fn() }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useEffectEvent: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
  useState: vi.fn(),
}));
vi.mock('../src/formDrafts', () => ({
  useFormDraft: () => [{ serviceVatPercent: '7,5' }, vi.fn(), reset],
}));
vi.mock('../src/screens/HistoryScreen', () => ({ withNetworkTimeout: (p: unknown) => p }));
vi.mock('../src/screens/ProductSalesSection', () => ({ inventoryCache: { clear: vi.fn() } }));
vi.mock('../src/screens/DayNetSummary', () => ({ Rows: 'Rows' }));

const settings: VatSettings = {
  configured: true,
  vatPayer: true,
  serviceVatPercent: 0,
  productVatPercent: 100,
  serviceCommissionBase: 'net',
  productCommissionBase: 'gross',
  firstDay: false,
};
type Control = {
  children?: ReactNode;
  label?: string;
  onPress?: () => Promise<void>;
  onSave?: () => Promise<boolean>;
  error?: string;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

function mount(...responses: unknown[]) {
  reset.mockClear();
  const authed = vi.fn(async () => responses.shift());
  const state: unknown[] = [];
  let index = 0;
  vi.mocked(useState).mockImplementation(
    (initial?: unknown): [unknown, (value: unknown) => void] => {
      const i = index++;
      if (i === state.length) state.push(initial);
      return [
        state[i],
        (value) => {
          state[i] = typeof value === 'function' ? value(state[i]) : value;
        },
      ];
    },
  );
  const props = {
    api: { authed } as unknown as BusinessApi,
    locale: 'pl',
    t: pl,
    backLabel: '',
    onBack: vi.fn(),
    salon: {
      orgId: 'org',
      locationId: 'loc',
      role: 'owner',
      orgName: 'Org',
      locationName: 'Salon',
      city: '',
      currency: 'PLN',
    },
  } as const;
  function render() {
    index = 0;
    return controls(VatSettingsScreen(props));
  }
  async function load() {
    vi.mocked(useEffect).mockImplementationOnce((effect) => {
      effect();
    });
    render();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return render();
  }
  return { load, render, authed };
}

it.each([
  null,
  {},
  { ...settings, firstDay: undefined },
  { ...settings, productVatPercent: 101 },
  { ...settings, serviceCommissionBase: 'other' },
  { ...settings, vatPayer: 'false' },
])('allows retry after invalid GET %j', async (reply) => {
  const { load } = mount(reply, settings);
  const failed = await load();
  expect(failed.find((c) => c.label === pl.salon.save)).toBeUndefined();
  const retry = failed.find((c) => c.label === pl.retry);
  expect(retry).toBeDefined();
  retry!.onPress!();
  expect((await load()).some((c) => c.label === pl.salon.save)).toBe(true);
});

it.each([null, { vatPayer: true }, settings])(
  'keeps the draft until PUT confirms the rate, after %j',
  async (reply) => {
    const { load, render, authed } = mount(settings, reply, {
      ...settings,
      serviceVatPercent: 7.5,
    });
    const save = (items: Control[]) => items.find((c) => c.label === pl.salon.save)!.onSave!();
    await save(await load());
    expect(reset).not.toHaveBeenCalled();
    const failed = render();
    expect(failed.some((c) => c.children === pl.salon.saved)).toBe(false);
    expect(failed.some((c) => c.error === pl.error.generic)).toBe(true);
    await save(failed);
    expect(authed.mock.calls[2]).toEqual(authed.mock.calls[1]);
    expect(reset).toHaveBeenCalledOnce();
    expect(render().some((c) => c.children === pl.salon.saved)).toBe(true);
  },
);
