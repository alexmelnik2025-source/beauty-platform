import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type ReferralSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { referralWords } from '../src/referralWords';
import { ReferralScreen } from '../src/screens/ReferralScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
  useRef: vi.fn(),
  useContext: () => null,
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));

const saved = {
  version: 0,
  enabled: true,
  friendPercent: 15,
  rewardGrosze: 2000,
  loyaltyEnabled: true,
  currency: 'PLN',
  friendsCame: 0,
  bonusesGivenGrosze: 0,
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type Control = { label?: string; onPress?: () => void; children?: ReactNode };
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

function setup() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'referral');
  const write = vi.spyOn(api, 'saveReferral');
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
  const refs: { current: unknown }[] = [];
  let i = 0,
    r = 0;
  let previous: React.DependencyList | undefined;
  let cleanup: ReturnType<React.EffectCallback>;
  vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
    const index = i++;
    if (index === state.length) state.push(initial);
    return [
      state[index],
      (value) => {
        state[index] = typeof value === 'function' ? value(state[index]) : value;
      },
    ];
  });
  vi.mocked(useRef).mockImplementation((initial: unknown) => (refs[r++] ??= { current: initial }));
  // Run the read effect when its dependencies change. Skip the native back handler.
  vi.mocked(useEffect).mockImplementation((effect, deps) => {
    if (!deps || deps.every((value, k) => value === previous?.[k])) return;
    cleanup?.();
    previous = deps;
    cleanup = effect();
  });
  function render() {
    i = r = 0;
    const { action, children, error } = ReferralScreen({
      api,
      t: pl,
      locale: 'pl',
      salon,
      onBack: vi.fn(),
    }).props;
    return {
      save: controls(action)[0]?.onPress,
      retry: controls(children).find((c) => c.label === pl.retry)?.onPress,
      message: controls(error)[0]?.children,
    };
  }
  return { render, read, write };
}

it.each([
  {},
  { ...saved, currency: 42 },
  { ...saved, friendsCame: {} },
  { ...saved, version: undefined },
  { ...saved, enabled: null },
  { ...saved, loyaltyEnabled: 'false' },
])('offers a fresh read for incomplete settings %#', async (response) => {
  const { render, read } = setup();
  read.mockResolvedValueOnce(response as ReferralSettings).mockResolvedValueOnce(saved);
  render();
  await flush();
  const screen = render();
  expect(screen.save).toBeUndefined();
  expect(screen.retry).toBeDefined();
  screen.retry!();
  render();
  await flush();
  expect(render().save).toBeDefined();
});

it.each([{}, { ...saved, rewardGrosze: undefined }])(
  'keeps the form on an incomplete save response %#',
  async (response) => {
    const { render, read, write } = setup();
    read.mockResolvedValue(saved);
    write.mockResolvedValue(response as ReferralSettings);
    render();
    await flush();
    await render().save!();
    expect(render().message).toBeTruthy();
    expect(render().message).not.toBe(referralWords.pl.saved);
    expect(render().save).toBeDefined();
  },
);

it.each(['VERSION_CONFLICT', 'REFERRAL_NEEDS_LOYALTY'])(
  'blocks stale writes during reload after %s and lets the user retry a failed read',
  async (code) => {
    const { render, read, write } = setup();
    read
      .mockResolvedValueOnce(saved)
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce({ ...saved, version: 2 });
    write
      .mockRejectedValueOnce(new ApiError(409, '', code))
      .mockResolvedValue({ ...saved, version: 3 });
    render();
    await flush();
    await render().save!();
    expect(render().save).toBeUndefined();
    await flush();
    render().retry!();
    render();
    await flush();
    const fresh = render();
    expect(fresh.message).toBe(
      code === 'VERSION_CONFLICT' ? referralWords.pl.changed : referralWords.pl.needsLoyalty,
    );
    await Promise.all([fresh.save!(), fresh.save!()]);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith('org', expect.objectContaining({ version: 2 }));
  },
);
