import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React, { Children, isValidElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { FormField } from '../src/formFields';
import { DICTIONARIES } from '../src/i18n';
import { MenuBookingLink } from '../src/screens/BookingLinkScreen';
import { BusinessMenu, type MenuDestination } from '../src/screens/BusinessMenu';
import { ReportPeriodForm } from '../src/screens/ReportPeriodForm';
import { Button, Pressable } from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/tabPage', () => ({ useTabPage: () => true }));
jest.mock('../src/screens/BookingLinkScreen', () => ({ MenuBookingLink: () => null }));

afterEach(() => {
  jest.restoreAllMocks();
});

function controls<P>(node: ReactNode, type: React.JSXElementConstructor<P>) {
  return Children.toArray(node).flatMap(function visit(child): P[] {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    if (child.type === type) return [child.props as P];
    return Children.toArray(child.props.children).flatMap(visit);
  });
}

describe.each(['pl', 'en', 'uk', 'ru'] as const)('business screens (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const management: Row[] = [
    'team',
    'services',
    'guard',
    'settings',
    'messages',
    'waitlist',
    'reviews',
    'happy',
    'vouchers',
    'loyalty',
    'reports',
    'orders',
  ];
  const labels = {
    team: t.businessMenu.teamAndHours,
    schedule: t.schedule.open,
    shop: t.shop.open,
    services: t.services.open,
    guard: t.guard.open,
    history: t.history.open,
    settings: t.navigation.settings,
    messages: t.messages.open,
    waitlist: t.waitlist.title,
    myClients: t.mySpace.myClients,
    myWaitlist: t.mySpace.myWaitlist,
    myLink: t.mySpace.myLink,
    reviews: t.reviews.open,
    happy: t.happyHours.open,
    vouchers: t.vouchers.open,
    loyalty: t.loyalty.open,
    reports: t.reports.open,
    orders: t.businessMenu.orders.title,
    profile: t.profile.open,
    changeSalon: t.changeSalon,
  };
  type Row = keyof typeof labels;
  const own: Row[] = ['myClients', 'myWaitlist', 'myLink'];
  type Scenario = {
    role: 'owner' | 'manager' | 'staff';
    permissions?: Parameters<typeof businessMenuAccess>[1];
    profile: boolean;
    switchSalon: boolean;
    rows: Row[];
  };
  const scenarios: Scenario[] = [
    {
      role: 'owner',
      profile: true,
      switchSalon: true,
      rows: [...management, 'history', 'profile', 'changeSalon'],
    },
    { role: 'manager', profile: false, switchSalon: false, rows: management },
    {
      role: 'staff',
      profile: true,
      switchSalon: false,
      rows: ['schedule', ...own, 'reviews', 'vouchers', 'shop', 'profile'],
    },
    {
      role: 'staff',
      profile: false,
      switchSalon: true,
      permissions: { viewOwnEarnings: true },
      rows: ['reviews', 'vouchers', 'reports', 'changeSalon'],
    },
    {
      role: 'staff',
      profile: true,
      switchSalon: true,
      permissions: { frontDesk: true, manageServices: true },
      rows: [...own, 'reviews', 'vouchers', 'shop', 'services', 'profile', 'changeSalon'],
    },
  ];
  it.each(scenarios)(
    'opens only permitted destinations for $role (#$#)',
    ({ role, profile, switchSalon, permissions, rows }) => {
      const open = jest.fn<(id: MenuDestination) => void>();
      const onSignOut = jest.fn<() => void>();
      const unread = role === 'owner' ? 101 : 0;
      const menu = BusinessMenu({
        t,
        locale,
        onLocale: jest.fn(),
        api: new BusinessApi('', { get: async () => null, set: async () => {} }),
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role,
          orgName: 'Org',
          locationName: 'Salon',
          city: 'Warsaw',
          currency: 'PLN',
        },
        salonName: 'Salon',
        access: businessMenuAccess(role, permissions),
        hasProfile: profile,
        canChangeSalon: switchSalon,
        unread,
        open,
        onSignOut,
      });
      const buttons = controls(menu, Pressable);
      const bell = unread ? t.notifications.open + ' (99+)' : t.notifications.open;
      expect(buttons.map((b) => b.accessibilityLabel).sort()).toEqual(
        [bell, ...rows.map((id) => labels[id])].sort(),
      );
      for (const button of buttons) {
        expect(button.accessibilityRole).toBe('button');
        expect(button.accessibilityLabel).toMatch(/\S/);
        const destination =
          button.accessibilityLabel === bell
            ? 'bell'
            : rows.find((id) => labels[id] === button.accessibilityLabel);
        open.mockClear();
        button.onPress!({} as Parameters<NonNullable<typeof button.onPress>>[0]);
        expect(open.mock.calls).toEqual([[destination]]);
      }
      const links = controls(menu, MenuBookingLink);
      expect(links).toHaveLength(role === 'staff' ? 0 : 1);
      if (links.length) {
        links[0]!.onOpen();
        expect(open).toHaveBeenLastCalledWith('link');
      }
      controls(menu, Button)
        .find((b) => b.label === t.signOut)!
        .onPress();
      expect(onSignOut).toHaveBeenCalledTimes(1);
    },
  );

  it('flags a reversed period on the end field and accepts a corrected single day', () => {
    const initial = { from: '2028-02-01', to: '2028-02-28' };
    const apply = jest.fn();
    const state: unknown[] = [];
    let cursor = 0;
    jest.spyOn(React, 'useState').mockImplementation(<S>(value?: S | (() => S)) => {
      const index = cursor++;
      if (index === state.length) state.push(value);
      return [
        state[index] as S,
        (next: unknown) => {
          state[index] = typeof next === 'function' ? next(state[index]) : next;
        },
      ];
    });
    function render() {
      cursor = 0;
      const form = ReportPeriodForm({ initial, t, apply });
      const fields = controls(form, FormField);
      expect(fields.map((f) => f.accessibilityLabel)).toEqual([t.schedule.from, t.schedule.to]);
      const [submit] = controls(form, Button);
      expect(submit!.label).toBe(t.reports.showReport);
      return { from: fields[0]!, to: fields[1]!, submit: submit!.onPress };
    }
    render().from.onChangeText!('2028-02-29');
    const reversed = render();
    expect(reversed.to.error).toBeUndefined();
    reversed.submit();
    expect(apply).not.toHaveBeenCalled();
    const invalid = render();
    expect(invalid.from.error).toBeUndefined();
    expect(invalid.to.error).toBe(t.reports.badRange);
    expect(invalid.to.submitAttempt).toBe(1);
    invalid.to.onChangeText!(' 2028-02-29 ');
    const corrected = render();
    expect(corrected.to.error).toBeUndefined();
    corrected.submit();
    expect(apply.mock.calls).toEqual([[{ from: '2028-02-29', to: '2028-02-29' }]]);
  });
});
