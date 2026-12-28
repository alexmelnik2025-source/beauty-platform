import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { HappyHoursScreen } from '../src/screens/HappyHoursScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
  useRef: (current: unknown) => ({ current }),
  useId: () => 'id',
}));
vi.mock('../src/formDrafts', () => ({ useFormDraft: () => [null, vi.fn(), vi.fn()] }));

type Control = { label?: string; onPress?: () => void; children?: ReactNode };
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

it.each([
  ['happyHours', {}],
  ['happyHours', { rules: [{}] }],
  ['staff', {}],
  ['services', {}],
] as const)('allows retry after an incomplete %s response %j', async (resource, response) => {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'happyHours').mockResolvedValue({ rules: [] });
  vi.spyOn(api, 'staff').mockResolvedValue([]);
  vi.spyOn(api, 'services').mockResolvedValue([]);
  vi.mocked(api[resource]).mockResolvedValueOnce(response as never);
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Org',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const state: unknown[] = [];
  let index = 0;
  vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
    const slot = index++;
    if (slot === state.length) state.push(initial);
    return [
      state[slot],
      (value) => {
        state[slot] = value;
      },
    ];
  });
  const render = () => {
    index = 0;
    return controls(HappyHoursScreen({ api, t: pl, locale: 'pl', salon, onBack: vi.fn() }));
  };
  async function load() {
    vi.mocked(useEffect).mockClear();
    render();
    const cleanup = vi.mocked(useEffect).mock.calls[0]![0]();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const items = render();
    cleanup?.();
    return items;
  }
  const first = await load();
  const retry = first.find((item) => item.label === pl.offline.retry);
  expect(retry).toBeDefined();
  retry!.onPress!();
  const second = await load();
  expect(api[resource]).toHaveBeenCalledTimes(2);
  expect(second.some((item) => item.label === pl.offline.retry)).toBe(false);
  expect(second.some((item) => item.children === pl.happyHours.empty)).toBe(true);
});
