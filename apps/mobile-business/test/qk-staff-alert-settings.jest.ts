import { expect, it, jest } from '@jest/globals';
import React, { Children, createElement, isValidElement, type ReactNode } from 'react';
import { ApiError, BusinessApi, type StaffAlertSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { StaffAlertSettingsSection } from '../src/screens/StaffAlertSettingsSection';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';
import { Button, ErrorText, Pressable } from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/NoticeDayScreen', () => ({}));
jest.mock('../src/screens/VisitScreen', () => ({}));
jest.mock('../src/screens/MyShopScreen', () => ({}));
jest.mock('../src/screens/ShopSettingsScreen', () => ({}));

const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner' as const,
  currency: 'PLN',
  city: '',
  locationName: 'Salon',
  orgName: 'Org',
};
const store = { get: async () => null, set: async () => {} };
const words = alertSettingsWords.pl;
const server: StaffAlertSettings = {
  version: 3,
  morningSummary: false,
  unclosedVisits: true,
  syncFailure: false,
  lowStock: true,
  shopOrders: true,
  newReviews: true,
  awaitingApproval: true,
  awaitingApprovalHours: 4,
  tillDifferenceGrosze: 500,
  monthlySummary: true,
  masterStatement: false,
  noShowRebookOffer: false,
};

it.each(['owner', 'manager', 'staff'] as const)(
  'shows salon settings for the intended role (%s)',
  (role) => {
    const { renderToStaticMarkup } = jest.requireActual<{
      renderToStaticMarkup(node: ReactNode): string;
    }>('react-dom/server');
    const html = renderToStaticMarkup(
      createElement(NotificationsScreen, {
        api: new BusinessApi('', store),
        locale: 'pl',
        t: pl,
        salon: { ...salon, role },
        timeZone: 'Europe/Warsaw',
        canChange: true,
        onBack: jest.fn(),
      }),
    );
    expect(html.includes(words.title)).toBe(role !== 'staff');
  },
);

function elements<P>(node: ReactNode, type: React.JSXElementConstructor<P>) {
  return Children.toArray(node).flatMap(function visit(child): React.ReactElement<P>[] {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    if (child.type === type) return [child as React.ReactElement<P>];
    return Children.toArray(child.props.children).flatMap(visit);
  });
}

function mountSettings(api: BusinessApi, currency = salon.currency) {
  const lock = jest.spyOn(React, 'useRef').mockReturnValue({ current: false });
  const state: unknown[] = [];
  let cursor = 0;
  const hook = jest.spyOn(React, 'useState').mockImplementation(<S>(initial?: S | (() => S)) => {
    const i = cursor++;
    if (i === state.length) state.push(initial);
    return [
      state[i] as S,
      (next: unknown) => {
        state[i] = typeof next === 'function' ? next(state[i]) : next;
      },
    ];
  });
  function render() {
    cursor = 0;
    const tree = StaffAlertSettingsSection({
      api,
      salon: { ...salon, currency },
      t: pl,
      locale: 'pl',
    });
    return {
      button: (label: string) => elements(tree, Button).find((b) => b.props.label === label)!.props,
      toggle: (label: string) =>
        elements(tree, Pressable).find((b) => b.props.accessibilityLabel === label)!.props,
      errors: elements(tree, ErrorText).map((e) => e.props.children),
    };
  }
  return {
    render,
    restore() {
      lock.mockRestore();
      hook.mockRestore();
    },
  };
}

it.each([
  ['12.5 zł', '20 zł'],
  ['7 godz.', '4 godz.'],
])('keeps the original custom value %s available while editing', async (original, preset) => {
  const api = new BusinessApi('', store);
  jest
    .spyOn(api, 'getStaffAlertSettings')
    .mockResolvedValue({ ...server, awaitingApprovalHours: 7, tillDifferenceGrosze: 1250 });
  const { render, restore } = mountSettings(api);
  try {
    await render().button(words.title).onPress();
    expect(render().button(original).selected).toBe(true);
    await render().button(preset).onPress();
    await render().button(original).onPress();
    expect(render().button(original).selected).toBe(true);
  } finally {
    restore();
  }
});

it('resubmits an explicit correction after server validation rejects a switch', async () => {
  const api = new BusinessApi('', store);
  jest.spyOn(api, 'getStaffAlertSettings').mockResolvedValue(server);
  const save = jest
    .spyOn(api, 'saveStaffAlertSettings')
    .mockRejectedValueOnce(
      new ApiError(400, 'invalid', 'VALIDATION_ERROR', [
        { path: 'noShowRebookOffer', message: 'invalid' },
      ]),
    )
    .mockResolvedValue(server);
  const { render, restore } = mountSettings(api);
  try {
    await render().button(words.title).onPress();
    render().toggle(words.noShowRebookOffer).onPress!({} as never);
    await render().button(words.save).onPress();
    render().toggle(words.noShowRebookOffer).onPress!({} as never);
    await render().button(words.save).onPress();
    expect(save).toHaveBeenLastCalledWith('org', 'loc', { version: 3, noShowRebookOffer: false });
  } finally {
    restore();
  }
});

it('loads server values, saves the changed fields and rereads on a version conflict', async () => {
  const latest = { ...server, version: 5, lowStock: false };
  const request = jest
    .fn(async (_url: string, _init?: RequestInit) => Response.json(server))
    .mockResolvedValueOnce(Response.json({ accessToken: 'test' }))
    .mockResolvedValueOnce(Response.json(server))
    .mockResolvedValueOnce(
      Response.json({ ...server, version: 4, tillDifferenceGrosze: 1000, noShowRebookOffer: true }),
    )
    .mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json(latest));
  const api = new BusinessApi('https://api.test', store, request);
  await api.verifyCode({ email: 'a@example.com' }, '123456', 'pl');
  const { render, restore } = mountSettings(api);
  try {
    await render().button(words.title).onPress();
    expect(render().toggle(words.lowStock).accessibilityState?.checked).toBe(true);
    expect(render().toggle(words.noShowRebookOffer).accessibilityState?.checked).toBe(false);
    expect(render().button('4 godz.').selected).toBe(true);
    expect(render().button('5 zł').selected).toBe(true);
    render().toggle(words.noShowRebookOffer).onPress!({} as never);
    await render().button('10 zł').onPress();
    const submit = render().button(words.save).onPress;
    await Promise.all([submit(), submit()]);
    expect(JSON.parse(String(request.mock.calls[2]![1]!.body))).toEqual({
      version: 3,
      noShowRebookOffer: true,
      tillDifferenceGrosze: 1000,
    });
    // Undo a toggle before saving another field. A colleague has since disabled low stock.
    render().toggle(words.lowStock).onPress!({} as never);
    render().toggle(words.lowStock).onPress!({} as never);
    render().toggle(words.morningSummary).onPress!({} as never);
    await render().button(words.save).onPress();
    expect(JSON.parse(String(request.mock.calls[3]![1]!.body))).toEqual({
      version: 4,
      morningSummary: true,
    });
    expect(render().errors).toContain(words.conflict);
    expect(render().toggle(words.morningSummary).accessibilityState?.checked).toBe(true);
    expect(render().toggle(words.lowStock).accessibilityState?.checked).toBe(false);
    expect(render().button('5 zł').selected).toBe(true);
    expect(request.mock.calls.slice(1).map(([url, init]) => [url, init?.method])).toEqual(
      ['GET', 'PUT', 'PUT', 'GET'].map((method) => [
        'https://api.test/v1/organizations/org/locations/loc/staff-alert-settings',
        method,
      ]),
    );
  } finally {
    restore();
  }
});

it('labels till thresholds in the currency of the salon without converting values', async () => {
  const api = new BusinessApi('', store);
  jest.spyOn(api, 'getStaffAlertSettings').mockResolvedValue(server);
  const save = jest.spyOn(api, 'saveStaffAlertSettings').mockResolvedValue(server);
  const { render, restore } = mountSettings(api, 'EUR');
  try {
    await render().button(words.title).onPress();
    expect(render().button('5 EUR').selected).toBe(true);
    await render().button('20 EUR').onPress();
    await render().button(words.save).onPress();
    expect(save).toHaveBeenCalledWith('org', 'loc', {
      version: server.version,
      tillDifferenceGrosze: 2000,
    });
  } finally {
    restore();
  }
});
