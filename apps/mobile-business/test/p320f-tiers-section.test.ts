import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Locale, type LoyaltyTiers } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { OfflineError } from '../src/network';
import { TiersSection } from '../src/screens/TiersSection';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityValue?: { text: string };
  accessibilityHint?: string;
  accessibilityRole?: string;
  children?: ReactNode;
  style?: ViewStyle;
  value?: string;
  busy?: boolean;
  onPress(): void | Promise<void>;
  onChangeText(value: string): void;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: container,
  Text: control,
  TextInput: control,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/ui', async () => ({
  // No banner above the section here, so the section shows the error itself.
  BusinessNetworkContext: (await vi.importActual<typeof import('react')>('react')).createContext(
    null,
  ),
  colors: {},
  Card: container,
  Pressable: control,
  Button: control,
  ErrorText: control,
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(async () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const empty: LoyaltyTiers = { basis: 'visits', periodDays: 365, tiers: [] };
const tier = { id: '1', name: 'W'.repeat(40), threshold: 5, discountPercent: 100 };
const saved = { ...empty, tiers: [tier] };
function setup(locale: Locale = 'pl') {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'loyaltyTiers').mockResolvedValue(empty);
  const write = vi.spyOn(api, 'saveLoyaltyTiers').mockResolvedValue(saved);
  const salon = {
    orgId: 'a',
    locationId: 'loc',
    orgName: 'Studio',
    locationName: 'Salon',
    city: '',
    role: 'owner' as const,
    currency: 'PLN',
  };
  const t = DICTIONARIES[locale];
  const show = (open = true, choice = salon) =>
    act(async () => {
      root.render(
        createElement(TiersSection, { open, onOpen: vi.fn(), api, t, locale, salon: choice }),
      );
    });
  return { show, read, write, salon, t, l: t.loyalty };
}
const find = (label: string) =>
  [...controls].find((c) => (c.accessibilityLabel ?? c.label) === label);
const visible = (text: string) => [...controls].some((c) => c.children === text);
const press = (label: string) =>
  act(async () => {
    await find(label)!.onPress();
  });
const change = (label: string, value: string) => act(() => find(label)!.onChangeText(value));

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  it(`validates a new tier and retries a single offline save in ${locale}`, async () => {
    const { show, write, t, l } = setup(locale);
    await show();
    expect(visible(l.tiersNone)).toBe(true);
    await press(l.tierAdd);
    const n = { n: '1' };
    const threshold = fill(l.tierThresholdVisits, n);
    change(fill(l.tierName, n), tier.name);
    change(fill(l.tierDiscount, n), '100');
    for (const value of ['', '-1', '1,5', '100000001']) {
      change(threshold, value);
      await press(l.tiersSave);
      expect(find(threshold)).toMatchObject({
        'aria-invalid': true,
        accessibilityHint: fill(l.tiersProblem.threshold, n),
      });
    }
    expect(write).not.toHaveBeenCalled();
    change(threshold, '5');
    expect(find(threshold)).toMatchObject({ 'aria-invalid': false });
    write.mockRejectedValueOnce(new OfflineError());
    const save = find(l.tiersSave)!;
    await act(async () => {
      await Promise.all([save.onPress(), save.onPress()]);
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(visible(t.offline.title)).toBe(true);
    expect(find(threshold)?.value).toBe('5');
    await press(l.tiersSave);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith('a', {
      ...empty,
      tiers: [{ name: tier.name, threshold: 5, discountPercent: 100 }],
    });
    expect(visible(l.tiersSaved)).toBe(true);
    expect(visible(t.offline.title)).toBe(false);
    const label = [tier.name, fill(l.tierFromVisits, { count: '5' }), '−100%'].join(' · ');
    expect(label).not.toMatch(/undefined|[{}]/);
    expect(find(label)?.accessibilityRole).toBe('button');
    expect(StyleSheet.flatten(find(label)!.style)?.flexDirection).toBe('column');
  });

  it(`announces tier counts in ${locale}`, async () => {
    const { show, read, l, salon } = setup(locale);
    for (const count of [0, 1, 2, 5]) {
      read.mockResolvedValueOnce({
        ...empty,
        tiers: Array.from({ length: count }, (_, i) => ({ ...tier, id: String(i), threshold: i })),
      });
      await show(false, { ...salon, orgId: String(count) });
      const form = count === 1 ? 'one' : count === 2 && locale !== 'en' ? 'few' : 'other';
      const word = l.counts.tiers[form];
      expect(word).toMatch(/\S/);
      expect(find(l.tiers)?.accessibilityValue?.text).toBe(count + ' ' + word);
    }
  });
}

it('offers a retry instead of editing an incomplete response', async () => {
  const { show, read, t, l } = setup();
  read.mockResolvedValueOnce({ ...empty, tiers: [{ id: 'x' }] } as LoyaltyTiers);
  await show();
  expect(find(l.tiersSave)).toBeUndefined();
  await press(t.day.refresh);
  expect(visible(l.tiersNone)).toBe(true);
});

it('isolates a pending save and its late response when switching salons', async () => {
  const { show, write, salon, l } = setup();
  let resolve!: (data: LoyaltyTiers) => void;
  write.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await show();
  change(l.tierPeriod, '90');
  act(() => {
    void find(l.tiersSave)!.onPress();
  });
  expect(find(l.tiersSave)?.busy).toBe(true);
  await show(true, { ...salon, orgId: 'b' });
  expect(find(l.tiersSave)?.busy).toBe(false);
  change(l.tierPeriod, '60');
  await act(async () => resolve(saved));
  expect(visible(l.tiersSaved)).toBe(false);
  expect(find(l.tierPeriod)?.value).toBe('60');
  expect(visible(l.tiersNone)).toBe(true);
});

it('keeps the draft when the save response lacks the tier list', async () => {
  const { show, write, t, l } = setup();
  write.mockResolvedValueOnce({ basis: 'visits', periodDays: 90 } as LoyaltyTiers);
  await show();
  change(l.tierPeriod, '90');
  await press(l.tiersSave);
  expect(visible(t.error.generic)).toBe(true);
  expect(visible(l.tiersSaved)).toBe(false);
  expect(find(l.tierPeriod)?.value).toBe('90');
});

it('ignores a late read after the next salon has loaded', async () => {
  const { show, read, salon, l } = setup();
  let resolve!: (data: LoyaltyTiers) => void;
  read.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await show();
  await show(true, { ...salon, orgId: 'b' });
  expect(visible(l.tiersNone)).toBe(true);
  await act(async () => resolve(saved));
  expect(visible(l.tiersNone)).toBe(true);
});
