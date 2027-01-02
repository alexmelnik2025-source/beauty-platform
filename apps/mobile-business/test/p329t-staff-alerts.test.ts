import { Children, isValidElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type StaffAlertSettings } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { en } from '../src/locales/en';
import { ru } from '../src/locales/ru';
import { uk } from '../src/locales/uk';
import { pl } from '../src/locales/pl';
import { StaffAlertSettingsSection } from '../src/screens/StaffAlertSettingsSection';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useRef: (current: unknown) => ({ current }),
}));

const server: StaffAlertSettings = {
  version: 0,
  morningSummary: false,
  unclosedVisits: true,
  syncFailure: false,
  lowStock: true,
  shopOrders: true,
  newReviews: true,
  awaitingApproval: true,
  awaitingApprovalHours: 4,
  tillDifferenceGrosze: 0,
  monthlySummary: true,
  masterStatement: false,
  noShowRebookOffer: false,
};
type Control = {
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityHint?: string;
  accessibilityState?: { checked?: boolean };
  label?: string;
  selected?: boolean;
  onPress?: () => void;
  children?: ReactNode;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

function setup(locale: keyof typeof alertSettingsWords = 'pl') {
  const words = alertSettingsWords[locale];
  const t = { ...DICTIONARIES, pl, en, uk, ru }[locale];
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'getStaffAlertSettings').mockResolvedValue(server);
  const write = vi.spyOn(api, 'saveStaffAlertSettings');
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
        state[slot] = typeof value === 'function' ? value(state[slot]) : value;
      },
    ];
  });
  function render() {
    index = 0;
    return controls(StaffAlertSettingsSection({ api, salon, t, locale }));
  }
  const button = (label: string) =>
    render().find((item) => (item.label ?? item.accessibilityLabel) === label);
  const press = (label: string) => button(label)!.onPress!();
  return {
    read,
    write,
    render,
    button,
    press,
    words,
    shows: (text: string) => render().some((item) => item.children === text),
  };
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'announces switch states and the rebooking hint in %s',
  async (locale) => {
    const { press, words, button, render } = setup(locale);
    await press(words.title);
    const switches = render().filter((item) => item.accessibilityRole === 'switch');
    expect(switches).toHaveLength(10);
    expect(button(words.newReviews)?.accessibilityState?.checked).toBe(true);
    press(words.newReviews);
    expect(button(words.newReviews)?.accessibilityState?.checked).toBe(false);
    for (const item of switches) expect(item.accessibilityLabel?.trim()).toBeTruthy();
    expect(button(words.noShowRebookOffer)?.accessibilityHint).toBe(words.noShowRebookOfferHint);
    expect(button(words.noShowRebookOffer)?.accessibilityState?.checked).toBe(false);
    press(words.noShowRebookOffer);
    expect(button(words.noShowRebookOffer)?.accessibilityState?.checked).toBe(true);
  },
);

it('keeps unconfirmed changes when a successful response only reflects part of the draft', async () => {
  const { press, button, words, read, write, shows } = setup();
  const partial = { ...server, version: 1, morningSummary: true };
  write.mockResolvedValueOnce(partial);
  await press(words.title);
  press(words.morningSummary);
  press('20 zł');
  await press(words.save);
  expect(shows(words.saved)).toBe(false);
  expect(button('20 zł')?.selected).toBe(true);
  read.mockResolvedValueOnce({ ...partial, version: 2, lowStock: false });
  await press(pl.day.refresh);
  expect(shows(words.conflict)).toBe(true);
  expect(button(words.lowStock)?.accessibilityState?.checked).toBe(false);
  write.mockResolvedValueOnce({
    ...partial,
    version: 3,
    lowStock: false,
    tillDifferenceGrosze: 2000,
  });
  await press(words.save);
  expect(write).toHaveBeenLastCalledWith('org', 'loc', { version: 2, tillDifferenceGrosze: 2000 });
  expect(shows(words.saved)).toBe(true);
});

it('shows a retry when validation names a switch absent from the form', async () => {
  const { press, button, words, read, write } = setup();
  read.mockResolvedValueOnce({ ...server, shopOrders: undefined } as unknown as StaffAlertSettings);
  write.mockRejectedValueOnce(
    new ApiError(400, 'invalid', 'VALIDATION_ERROR', [{ path: 'shopOrders', message: 'invalid' }]),
  );
  await press(words.title);
  expect(button(words.shopOrders)).toBeUndefined();
  press(words.lowStock);
  await press(words.save);
  expect(button(pl.retry)).toBeDefined();
  expect(button(words.lowStock)?.accessibilityState?.checked).toBe(false);
});

it('reconciles a lost reply on conflict without repeating a confirmed write', async () => {
  const { press, button, words, read, write, shows } = setup();
  await press(words.title);
  press('10 zł');
  write
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new ApiError(409, 'conflict'));
  await press(words.save);
  expect(shows(pl.error.network)).toBe(true);
  read.mockResolvedValueOnce({ ...server, version: 1, tillDifferenceGrosze: 1000 });
  const retry = button(pl.retry)!.onPress!;
  await Promise.all([retry(), retry()]);
  expect(write).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(2);
  expect(shows(words.conflict)).toBe(false);
  expect(shows(words.saved)).toBe(true);
});
