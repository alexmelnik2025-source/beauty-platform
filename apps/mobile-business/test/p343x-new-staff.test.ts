import {
  act,
  Children,
  createElement,
  isValidElement,
  type ComponentProps,
  type ElementType,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { effectivePermissions } from '../../api/src/organizations/permissions';
import { BusinessApi, parseContact } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { CalendarGrid } from '../src/CalendarGrid';
import { pl } from '../src/locales/pl';
import { mayInColumn } from '../src/newVisit';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { CalendarScope } from '../src/screens/CalendarScope';
import { DayScreen } from '../src/screens/DayScreen';
import { inviteBody } from '../src/team';

let page: ReactNode;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  View: ({ children }: { children: ReactNode }) => children,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('expo-camera', () => ({}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/calendarNavigation', () => ({ useCalendarJump: vi.fn() }));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual('../src/ui')),
  BusinessTabBar: () => null,
  NewVisitButton: () => null,
}));
vi.mock('../src/BusinessTabPager', () => ({
  BusinessTabPager: ({ children }: { children: { calendar: ReactNode } }) => {
    page = children.calendar;
    return null;
  },
}));

// Run the screen's real effects and updates, stopping at the pager before native layout.
type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T18:14:50Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function find<T extends ElementType>(type: T, node: ReactNode): ComponentProps<T> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (child.type === type) return child.props as ComponentProps<T>;
    const nested = find(type, child.props.children);
    if (nested) return nested;
  }
}

const date = '2026-12-31';
const orgPath = '/v1/organizations/org';
const locationPath = orgPath + '/locations/salon';
const location = {
  id: 'salon',
  name: 'Salon',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  city: 'Warsaw',
  slotStepMinutes: 15,
};

async function inviteSpecialist() {
  const form = inviteBody(
    { email: ' Anna@Example.test ', phone: '' },
    {
      role: 'staff',
      staffMemberId: 'new',
      locationId: location.id,
      dial: '+48',
      locale: 'pl',
    },
  );
  if (!form.ok) throw new Error(form.problem);
  const owner = new BusinessApi(
    '',
    { get: async () => 'saved', set: vi.fn() },
    async (path, init) => {
      if (path === '/v1/auth/refresh') return Response.json({ accessToken: 'owner' });
      expect(path).toBe(orgPath + '/invitations');
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer owner');
      const body = JSON.parse(String(init?.body));
      expect(body).toEqual({
        email: 'anna@example.test',
        role: 'staff',
        locationIds: ['salon'],
        staffMemberId: 'new',
        locale: 'pl',
      });
      return Response.json({ ...body, id: 'invite', status: 'pending' });
    },
  );
  expect(await owner.restore()).toBe(true);
  return owner.invite('org', form.body);
}

it.each(['restricted', 'personal choice'] as const)(
  'opens only the invited specialist’s calendar after first login (%s)',
  async (mode) => {
    const invitation = await inviteSpecialist();
    const user = { id: 'account', name: 'Anna', email: invitation.email };
    const org = { id: 'org', name: 'Company', role: invitation.role };
    const permissions = effectivePermissions(
      'staff',
      'specialist',
      null,
      mode === 'restricted' ? { viewAllAppointments: false } : {},
    );
    // Put a namesake first. Only the account linked to the invited profile owns the second column.
    const staff = [
      { id: 'other', userId: 'colleague', displayName: 'Anna', active: true },
      { id: invitation.staffMemberId, userId: user.id, displayName: 'Anna', active: true },
    ];
    const calendar = {
      from: date,
      to: date,
      location,
      staff: staff.map(({ id, displayName }) => ({ id, displayName, days: [] })),
      appointments: staff.map(({ id, displayName }) => ({
        id: 'visit-' + id,
        staff: { id, displayName },
        date,
        time: '12:00',
        start: date + 'T11:00Z',
        end: date + 'T11:30Z',
        status: 'confirmed',
        service: { name: 'Cut' },
        priceGrosze: 0,
      })),
      blocks: staff.map(({ id }) => ({ staffId: id })),
      timeOff: staff.map(({ id }) => ({ staffId: id })),
    };
    const responses: Record<string, unknown> = {
      '/v1/me': { user, organizations: [org] },
      [orgPath + '/locations']: [location],
      [orgPath + '/permissions']: { me: { role: org.role, access: 'specialist', permissions } },
      [locationPath + '/staff']: staff,
      [locationPath + '/calendar?from=' + date + '&to=' + date]: calendar,
    };
    const api = new BusinessApi('', { get: async () => null, set: vi.fn() }, async (path, init) => {
      const auth = new Headers(init?.headers).get('authorization');
      if (path === '/v1/auth/code' || path === '/v1/auth/code/verify') {
        expect(auth).toBeNull();
        expect(init?.method).toBe('POST');
        const body = JSON.parse(String(init?.body));
        expect(body).toMatchObject({ email: invitation.email, locale: 'pl' });
        if (path === '/v1/auth/code') return Response.json({ channel: 'email' });
        expect(body).toMatchObject({ code: '123456', clientType: 'mobile' });
        return Response.json({ user, accessToken: 'employee', refreshToken: 'renew' });
      }
      expect(auth).toBe('Bearer employee');
      expect(init?.method).toBe('GET');
      if (!(path in responses)) throw new Error(path);
      return Response.json(responses[path]);
    });
    const contact = parseContact(invitation.email)!;
    await expect(api.requestCode(contact, 'pl')).resolves.toMatchObject({ channel: 'email' });
    expect(api.signedIn).toBe(false);
    await api.verifyCode(contact, '123456', 'pl');
    const membership = (await api.me()).organizations[0]!;
    const salon = (await api.locations(membership.id))[0]!;
    expect(invitation.locationIds).toEqual([salon.id]);
    vi.spyOn(api, 'timeBlocks').mockResolvedValue([]);
    vi.spyOn(api, 'unreadNotifications').mockResolvedValue({ unread: 0 });
    await act(async () =>
      root.render(
        createElement(DayScreen, {
          api,
          salon: {
            orgId: membership.id,
            orgName: membership.name,
            role: membership.role,
            locationId: salon.id,
            locationName: salon.name,
            city: salon.city,
            currency: salon.currency,
          },
          timeZone: location.timezone,
          locale: 'pl',
          t: pl,
          canChangeSalon: false,
          onChangeSalon: vi.fn(),
          onSignOut: vi.fn(),
          onLocale: vi.fn(),
        }),
      ),
    );
    const grid = () => find(CalendarGrid, page)!;
    const scope = find(CalendarScope, find(CalendarHeader, page)!.scope);
    if (mode === 'personal choice') {
      expect(grid().calendar.staff.map((s) => s.id)).toEqual(['new', 'other']);
      expect(scope?.own).toBe(false);
      await act(async () => scope!.onChange(true));
    } else {
      expect(scope).toBeUndefined();
    }
    const { mine, rights, calendar: visible } = grid();
    expect(mine).toBe('new');
    expect(visible.staff.map((s) => s.id)).toEqual(['new']);
    expect(visible.appointments.map((v) => v.id)).toEqual(['visit-new']);
    expect(visible.blocks).toEqual([{ staffId: 'new' }]);
    expect(visible.timeOff).toEqual([{ staffId: 'new' }]);
    expect(rights?.role).toBe('staff');
    expect(businessMenuAccess(rights!.role, rights!.permissions)).toMatchObject({
      specialist: true,
      schedule: true,
      team: false,
      settings: false,
      reports: false,
      clients: false,
    });
    for (const action of ['createOwnAppointments', 'changeOwnAppointments'] as const) {
      expect(mayInColumn(rights, mine, 'new', action)).toBe(true);
      expect(mayInColumn(rights, mine, 'other', action)).toBe(false);
    }
  },
);
