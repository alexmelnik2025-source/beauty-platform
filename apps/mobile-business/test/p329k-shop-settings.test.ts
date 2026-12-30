import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { ShopSettingsScreen } from '../src/screens/ShopSettingsScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useState: vi.fn(),
}));

type Props = {
  children?: ReactNode;
  label?: string;
  onPress?: () => void;
  location?: typeof valid;
  onSaved?: (saved: unknown) => void;
  onRefresh?: () => void;
  role?: string;
  canEdit?: boolean;
};
function controls(node: ReactNode): Props[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Props>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

const valid = {
  id: 'loc',
  organizationId: 'org',
  version: 1,
  shippingPriceGrosze: 0,
  shippingNote: null,
  freeShippingFromGrosze: null,
  shopLowStockAt: 0,
  shopFulfillment: ['pickup_at_salon'],
  shopPaused: false,
  shopReservationDays: 14,
};

function mount(location = vi.fn().mockResolvedValue(valid), canEdit = true) {
  const onSynced = vi.fn();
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
  let deps: readonly unknown[] | undefined;
  let cleanup: void | (() => void);
  vi.mocked(useEffect).mockImplementation((effect, next) => {
    if (deps && next?.every((value, i) => value === deps?.[i])) return;
    cleanup?.();
    deps = next;
    cleanup = effect();
  });
  const api = { location } as unknown as BusinessApi;
  function render(locationId = 'loc') {
    index = 0;
    return controls(
      ShopSettingsScreen({
        api,
        locale: 'pl',
        t: pl,
        canEdit,
        onSynced,
        onBack: vi.fn(),
        salon: {
          orgId: 'org',
          locationId,
          role: 'manager',
          orgName: 'Org',
          locationName: 'Salon',
          city: '',
          currency: 'PLN',
        },
      }),
    );
  }
  async function settle(id?: string) {
    render(id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    return render(id);
  }
  return { render, settle, onSynced };
}

const cards = (items: Props[]) => items.filter((item) => item.location);

it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  'keeps both cards read-only for version %s',
  async (version) => {
    const items = await mount(vi.fn().mockResolvedValue({ ...valid, version })).settle();
    expect(cards(items).map((item) => item.canEdit)).toEqual([false, false]);
  },
);

it.each([
  { shopReservationDays: 0 },
  { shopReservationDays: 91 },
  { shopLowStockAt: -1 },
  { shopLowStockAt: {} },
  { shippingPriceGrosze: '100' },
  { freeShippingFromGrosze: 1.5 },
  { shippingNote: {} },
])('rejects malformed settings %j and recovers on retry', async (invalid) => {
  const read = vi
    .fn()
    .mockResolvedValueOnce({ ...valid, ...invalid })
    .mockResolvedValueOnce(valid);
  const screen = mount(read);
  const failed = await screen.settle();
  expect(cards(failed)).toHaveLength(0);
  expect(failed.map((item) => item.children)).toContain(pl.error.generic);
  failed.find((item) => item.label === pl.retry)!.onPress!();
  expect(cards(await screen.settle()).map((item) => item.canEdit)).toEqual([true, true]);
});

it.each([{ organizationId: 'other' }, { shopFulfillment: {} }, { shopPaused: 'false' }])(
  'keeps confirmed settings on invalid save response %j',
  async (invalid) => {
    const screen = mount();
    cards(await screen.settle())[0]!.onSaved!({
      ...valid,
      version: 2,
      shopLowStockAt: 1,
      ...invalid,
    });
    const failed = screen.render();
    expect(cards(failed).map((item) => item.location)).toEqual([valid, valid]);
    expect(cards(failed).map((item) => item.canEdit)).toEqual([false, false]);
    expect(screen.onSynced).not.toHaveBeenCalled();
    failed.find((item) => item.label === pl.retry)!.onPress!();
    expect(cards(await screen.settle())[0]?.canEdit).toBe(true);
  },
);

it('shares saves between cards and signals only a stock threshold change', async () => {
  const screen = mount();
  const paused = { ...valid, version: 2, shopPaused: true };
  cards(await screen.settle())[1]!.onSaved!(paused);
  const items = screen.render();
  expect(items.some((item) => item.role === 'status')).toBe(true);
  expect(cards(items)[0]?.location).toEqual(paused);
  expect(screen.onSynced).not.toHaveBeenCalled();
  cards(items)[1]!.onSaved!({ ...paused, version: 3, shopLowStockAt: null });
  expect(screen.onSynced).toHaveBeenCalledTimes(1);
});

it('ignores a late refresh after switching salons and respects read-only access', async () => {
  let finish!: (value: unknown) => void;
  const late = new Promise((resolve) => {
    finish = resolve;
  });
  const next = { ...valid, id: 'next' };
  const read = vi
    .fn()
    .mockResolvedValueOnce(valid)
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce(next);
  const screen = mount(read, false);
  cards(await screen.settle())[0]!.onRefresh!();
  screen.render();
  expect(cards(screen.render('next'))).toHaveLength(0);
  expect(read.mock.calls[1]![2].aborted).toBe(true);
  finish(valid);
  const items = await screen.settle('next');
  expect(cards(items).map((item) => item.location)).toEqual([next, next]);
  expect(cards(items).map((item) => item.canEdit)).toEqual([false, false]);
});
