import { Children, isValidElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type StaffAlertSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { StaffAlertSettingsSection } from '../src/screens/StaffAlertSettingsSection';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useRef: (current: unknown) => ({ current }),
}));

const words = alertSettingsWords.pl;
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
type Control = { label?: string; selected?: boolean; onPress?: () => void; children?: ReactNode };
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

function setup() {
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
    return controls(StaffAlertSettingsSection({ api, salon, t: pl, locale: 'pl' }));
  }
  const button = (label: string) => render().find((item) => item.label === label);
  const press = (label: string) => button(label)!.onPress!();
  return { read, write, render, button, press };
}

it.each([
  null,
  {},
  { ...server, version: undefined },
  { ...server, lowStock: 'false' },
  { ...server, awaitingApprovalHours: null },
  { ...server, tillDifferenceGrosze: undefined },
])('offers retry instead of an unusable alert form %#', async (response) => {
  const { read, press, button, render } = setup();
  read.mockResolvedValueOnce(response as StaffAlertSettings);
  await press(words.title);
  expect(render().some((item) => item.children === pl.error.network)).toBe(true);
  expect(button(words.save)).toBeUndefined();
  await press(pl.retry);
  expect(button('0 zł')?.selected).toBe(true);
});

it('only starts one read on a double retry after a network failure', async () => {
  const { read, press, button } = setup();
  read.mockRejectedValueOnce(new Error('offline'));
  await press(words.title);
  const retry = button(pl.retry)!.onPress!;
  await Promise.all([retry(), retry()]);
  expect(read).toHaveBeenCalledTimes(2);
});

it.each(['save', 'conflict'])('keeps edits after an incomplete %s response', async (step) => {
  const { read, write, press, button, render } = setup();
  await press(words.title);
  press('20 zł');
  if (step === 'conflict') {
    write.mockRejectedValueOnce(new ApiError(409, 'conflict'));
    read.mockResolvedValueOnce({} as StaffAlertSettings);
  } else {
    write.mockResolvedValueOnce({} as StaffAlertSettings);
  }
  await press(words.save);
  expect(render().some((item) => item.children === words.saved)).toBe(false);
  expect(button('20 zł')?.selected).toBe(true);
  read.mockResolvedValueOnce({ ...server, version: 2 });
  await press(pl.day.refresh);
  write.mockResolvedValueOnce({ ...server, version: 3, tillDifferenceGrosze: 2000 });
  await press(words.save);
  expect(write).toHaveBeenLastCalledWith('org', 'loc', { version: 2, tillDifferenceGrosze: 2000 });
  expect(render().some((item) => item.children === words.saved)).toBe(true);
});

it('only exposes switches returned by a partial settings endpoint', async () => {
  const { read, press, render, button } = setup();
  read.mockResolvedValueOnce({
    version: 1,
    morningSummary: true,
    lowStock: false,
    tillDifferenceGrosze: 500,
    awaitingApprovalHours: 1,
  } as StaffAlertSettings);
  await press(words.title);
  expect(button('5 zł')?.selected).toBe(true);
  expect(
    render().filter((item) => 'accessibilityRole' in item && item.accessibilityRole === 'switch'),
  ).toHaveLength(2);
});
