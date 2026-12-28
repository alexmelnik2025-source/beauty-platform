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
  location?: unknown;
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
  shopFulfillment: ['pickup_at_salon'],
  shopPaused: false,
  shopReservationDays: 14,
};

it.each([
  ['null', null],
  ['empty object', {}],
  ['array', []],
  ['unknown delivery method', { ...valid, shopFulfillment: ['unknown'] }],
  ['different location', { ...valid, id: 'other' }],
  ['different organization', { ...valid, organizationId: 'other' }],
  ['invalid delivery list', { ...valid, shopFulfillment: {} }],
  ['invalid pause flag', { ...valid, shopPaused: 'false' }],
])('offers retry for %s and enables editing after recovery', async (_, body) => {
  const render = mount(body);
  const failed = await render();
  expect(failed.map((item) => item.children)).toContain(pl.error.generic);
  expect(failed.some((item) => item.location)).toBe(false);
  failed.find((item) => item.label === pl.retry)!.onPress!();
  const recovered = await render();
  expect(recovered.find((item) => item.location)).toMatchObject({ location: valid, canEdit: true });
  expect(recovered.some((item) => item.label === pl.retry)).toBe(false);
});

it('accepts versioned shipping settings without salon metadata', async () => {
  const shipping = {
    version: 1,
    shopFulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 1000,
  };
  const items = await mount(shipping)();
  expect(items.find((item) => item.location)).toMatchObject({ location: shipping, canEdit: true });
});

it('does not allow writes without the location version', async () => {
  const partial = { ...valid, version: undefined };
  const items = await mount(partial)();
  expect(items.find((item) => item.location)).toMatchObject({ location: partial, canEdit: false });
});

function mount(body: unknown) {
  const location = vi.fn().mockResolvedValueOnce(body).mockResolvedValueOnce(valid);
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
  function render() {
    index = 0;
    return controls(
      ShopSettingsScreen({
        api,
        locale: 'pl',
        t: pl,
        canEdit: true,
        onBack: vi.fn(),
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role: 'manager',
          orgName: 'Org',
          locationName: 'Salon',
          city: '',
          currency: 'PLN',
        },
      }),
    );
  }
  return async () => {
    render();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return render();
  };
}
