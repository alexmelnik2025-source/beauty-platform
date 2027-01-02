import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { StaffAlertSettingsSection } from '../src/screens/StaffAlertSettingsSection';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';
import { businessSetupWords } from '../src/screens/businessSetupWords';

type Item = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean };
  selected?: boolean;
  onPress?: () => void;
  children?: ReactNode;
  nativeID?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
};
function inspect(node: ReactNode): Item[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<Item>(child) ? [child.props, ...inspect(child.props.children)] : [],
  );
}
let controls: Item[];
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Card: ({ children }: Item) => {
    controls = inspect(children);
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const words = alertSettingsWords.pl;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner' as const,
  currency: 'PLN',
  city: '',
  locationName: 'Salon',
  orgName: 'Org',
};
const settings = {
  version: 0,
  awaitingApproval: true,
  awaitingApprovalHours: 4,
  tillDifferenceGrosze: 0,
  morningSummary: false,
  unclosedVisits: true,
  syncFailure: false,
  lowStock: true,
  shopOrders: true,
  newReviews: true,
  monthlySummary: true,
  masterStatement: false,
  noShowRebookOffer: false,
};
const find = (label: string) => controls.find((c) => (c.label ?? c.accessibilityLabel) === label)!;
async function press(label: string, twice = false) {
  const tap = find(label).onPress!;
  await act(async () => {
    tap();
    if (twice) tap();
  });
}

async function open() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'getStaffAlertSettings').mockResolvedValue(settings);
  const save = vi.spyOn(api, 'saveStaffAlertSettings');
  await act(async () =>
    root.render(createElement(StaffAlertSettingsSection, { api, salon, t, locale: 'pl' })),
  );
  await press(words.title);
  return save;
}

it('drops rejected hours on a quick off/on without losing the till correction', async () => {
  const save = await open();
  save
    .mockRejectedValueOnce(
      new ApiError(400, 'invalid', 'VALIDATION_ERROR', [
        { path: 'awaitingApprovalHours', message: 'invalid' },
      ]),
    )
    .mockResolvedValue({ ...settings, version: 1, tillDifferenceGrosze: 1000 });
  await press('6 godz.');
  await press('10 zł');
  await press(words.save);
  expect(save).toHaveBeenCalledWith('org', 'loc', {
    version: 0,
    awaitingApprovalHours: 6,
    tillDifferenceGrosze: 1000,
  });
  const hours = find(words.after);
  expect(hours['aria-invalid']).toBe(true);
  expect(hours['aria-describedby']).toBeTruthy();
  expect(inspect(hours.children)).toContainEqual(
    expect.objectContaining({
      nativeID: hours['aria-describedby'],
      children: '! ' + businessSetupWords.pl.invalid,
    }),
  );
  expect(find(words.tillDifference)['aria-invalid']).toBe(false);

  await press(words.awaitingApproval, true);
  expect(find(words.awaitingApproval).accessibilityState?.checked).toBe(true);
  expect(find('4 godz.').selected).toBe(true);
  expect(find(words.after)['aria-describedby']).toBeUndefined();
  expect(find('10 zł').selected).toBe(true);
  await press(words.save);
  expect(save).toHaveBeenLastCalledWith('org', 'loc', { version: 0, tillDifferenceGrosze: 1000 });
  expect(controls.some((c) => c.children === words.saved)).toBe(true);
});

it('keeps valid hours across a double toggle and retries a failed save with the latest threshold', async () => {
  const save = await open();
  save
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ...settings, version: 1, awaitingApprovalHours: 8 });
  await press('8 godz.');
  await press(words.awaitingApproval, true);
  expect(find('8 godz.').selected).toBe(true);
  await press('20 zł');
  await press(words.save);
  expect(save).toHaveBeenCalledWith('org', 'loc', {
    version: 0,
    awaitingApprovalHours: 8,
    tillDifferenceGrosze: 2000,
  });
  expect(find(t.retry)).toBeDefined();
  expect(controls.some((c) => c.children === words.saved)).toBe(false);
  await press('0 zł');
  expect(find(t.retry)).toBeUndefined();
  await press(words.save, true);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith('org', 'loc', { version: 0, awaitingApprovalHours: 8 });
  expect(controls.some((c) => c.children === words.saved)).toBe(true);
});

it('ignores a late save failure after leaving and reopening settings', async () => {
  const save = await open();
  let reject!: (error: Error) => void;
  save.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await press('8 godz.');
  await press(words.save);
  expect(save).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  await open();
  await press('12 godz.');
  await act(async () => reject(new Error('offline')));
  expect(find(t.retry)).toBeUndefined();
  expect(find('12 godz.').selected).toBe(true);
  expect(find(words.save)).toBeDefined();
});
