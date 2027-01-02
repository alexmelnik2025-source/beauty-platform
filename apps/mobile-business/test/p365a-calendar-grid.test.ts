import { createElement, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, type ViewProps, type ViewStyle, type ScrollViewProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarGrid } from '../src/CalendarGrid';
import { colors } from '../src/colors';
import { DICTIONARIES } from '../src/i18n';

const styles = new Map<string, ViewStyle>();
const scroll = vi.fn<(props: ScrollViewProps) => void>();
vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
    View: (props: ViewProps) => {
      if (props.testID?.startsWith('calendar-'))
        styles.set(props.testID, StyleSheet.flatten(props.style) ?? {});
      return createElement(web.View, props);
    },
    ScrollView: (props: ScrollViewProps) => {
      if (props.testID === 'calendar-columns') scroll(props);
      return createElement(web.ScrollView, props);
    },
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.pl;
const date = '2097-01-03';
type Person = Calendar['staff'][number];
function person(id: string, start = '09:00', end = '17:00'): Person {
  return { id, displayName: 'Stylist ' + id, days: [{ date, intervals: [{ start, end }] }] };
}

function visit(
  staff: Person,
  id: string,
  time: string,
  finish: string,
  day = date,
): Calendar['appointments'][number] {
  const start = day + 'T' + time + ':00+01:00';
  const end = date + 'T' + finish + ':00+01:00';
  return {
    id,
    start,
    end,
    blockedUntil: end,
    staff,
    service: { id: 'cut', name: 'Strzyżenie' },
    status: 'confirmed',
    date: day,
    time,
    locationId: 'salon',
    source: 'manual',
    customer: null,
    priceGrosze: null,
    discountGrosze: null,
    coupons: [],
    tierDiscount: null,
    staffChosenByClient: false,
    firstVisit: true,
    durationMinutes: (Date.parse(end) - Date.parse(start)) / 60000,
    bufferMinutes: 0,
    note: null,
    wishes: { mood: null, drink: null, note: null },
    holdExpiresAt: null,
    awaitingApproval: false,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    paidAt: null,
    paymentMethod: null,
    tipGrosze: 0,
    version: 1,
    createdAt: start,
  };
}

function grid(
  staff: Person[],
  appointments: Calendar['appointments'] = [],
  role: 'owner' | 'manager' | 'staff' = 'owner',
  options: Partial<Pick<ComponentProps<typeof CalendarGrid>, 'dayVisits' | 'mine' | 'rights'>> = {},
) {
  styles.clear();
  scroll.mockClear();
  return renderToStaticMarkup(
    createElement(CalendarGrid, {
      t,
      date,
      calendar: {
        from: date,
        to: date,
        location: {
          id: 'salon',
          name: 'Salon',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          slotStepMinutes: 15,
        },
        staff,
        appointments,
        blocks: [],
        timeOff: [],
      },
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'salon',
        locationName: 'Salon',
        role,
        currency: 'PLN',
        city: 'Warsaw',
      },
      api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
      filter: null,
      mine: null,
      targets: staff.map(({ id }) => ({ staffId: id })),
      rights: null,
      ...options,
      onAction: vi.fn(),
      onVisit: vi.fn(),
      refresh: vi.fn(),
      lock: vi.fn(),
    }),
  );
}

it('distinguishes owner and staff views of a day without any specialists', () => {
  const owner = grid([]);
  expect(owner).toContain(t.blocks.wholeSalon);
  expect(owner).toContain('data-testid="calendar-column-"');
  expect(owner).not.toMatch(/data-testid="(free-|calendar-visit-)/);
  const employee = grid([], [], 'staff');
  expect(employee).toContain(t.day.nobodyWorks);
  expect(employee).not.toContain('data-testid="calendar-columns"');
});

it('keeps every fully booked shift in its own scrollable column at 320px and 200% text', () => {
  const staff = Array.from({ length: 24 }, (_, i) => person(String(i)));
  const clock = (slot: number) =>
    String(9 + Math.floor(slot / 2)).padStart(2, '0') + (slot % 2 ? ':30' : ':00');
  const shifts = staff.map((p) =>
    Array.from({ length: 16 }, (_, i) => visit(p, p.id + '-' + i, clock(i), clock(i + 1))),
  );
  const html = grid(staff, shifts.flat());
  expect(scroll).toHaveBeenCalledWith(
    expect.objectContaining({ horizontal: true, scrollEnabled: true }),
  );
  expect(html).not.toContain('data-testid="free-');
  const columns = html.split('data-testid="calendar-column-').slice(1);
  expect(columns).toHaveLength(staff.length);
  staff.forEach((p, i) => {
    const column = columns[i]!;
    expect(column.startsWith(p.id + '"')).toBe(true);
    expect(column).toContain(p.displayName + ' · 09:00–17:00');
    const width = styles.get('calendar-column-' + p.id)!.width;
    expect(width).toBeGreaterThanOrEqual(160);
    expect(width).toBeLessThan(320);
    expect(
      Array.from(column.matchAll(/data-testid="calendar-visit-([^"]+)"/g), (m) => m[1]),
    ).toEqual(shifts[i]!.map((v) => v.id));
  });
});

it('shares the column across midnight and restores full width when the overlap ends', () => {
  const p = person('a', '00:00', '02:00');
  const html = grid(
    [p],
    [
      visit(p, 'morning', '00:15', '00:45'),
      visit(p, 'night', '23:45', '00:30', '2097-01-02'),
      visit(p, 'next', '00:45', '01:15'),
    ],
  );
  const width = Number(styles.get('calendar-column-a')!.width);
  const night = styles.get('calendar-visit-night')!;
  const morning = styles.get('calendar-visit-morning')!;
  expect(night).toMatchObject({ left: 0, width: width / 2 });
  expect(morning).toMatchObject({ left: width / 2, width: width / 2, height: night.height });
  expect(Number(morning.top) - Number(night.top)).toBeCloseTo(Number(night.height) / 2);
  expect(styles.get('calendar-visit-next')).toMatchObject({
    left: 0,
    width,
    top: Number(morning.top) + Number(morning.height),
  });
  expect(html).toContain(t.visit.title + ' · Strzyżenie 00:00–00:30');
  expect(html).toContain(t.visit.title + ' · Strzyżenie 00:15–00:45');
  expect(html.match(/data-testid="free-[^"]+"/g)).toEqual(['data-testid="free-01:15"']);
  expect(html).toContain(t.touch.free + ' 01:15–02:00');
});

it('marks even short no-shows and unpaid visits at 320px and 200% text', () => {
  const p = person('a');
  const html = grid(
    [p],
    [
      { ...visit(p, 'absent', '09:00', '09:15'), status: 'no_show' },
      { ...visit(p, 'unpaid', '09:15', '09:30'), status: 'completed' },
      { ...visit(p, 'paid', '09:30', '09:45'), status: 'completed', paidAt: date + 'T09:30:00Z' },
      visit(p, 'future', '09:45', '10:00'),
    ],
  );
  const cards = html.split('data-testid="calendar-visit-').slice(1);
  expect(cards).toHaveLength(4);
  expect(cards[0]).toContain('>× ');
  expect(cards[0]).toContain('09:00 · ' + t.day.walkIn);
  expect(cards[0]).toContain('aria-label="Wizyta · Strzyżenie 09:00–09:15 · Klient nie przyszedł"');
  expect(cards[1]).toContain('>! ');
  expect(cards[1]).toContain('09:15 · ' + t.day.walkIn);
  expect(cards[1]).toContain(
    'aria-label="Wizyta · Strzyżenie 09:15–09:30 · Odbyła się · Nieopłacone"',
  );
  expect(styles.get('calendar-visit-absent')).toMatchObject({
    borderStyle: 'dashed',
    borderWidth: 2,
  });
  expect(styles.get('calendar-visit-unpaid')).toMatchObject({
    borderStyle: 'solid',
    borderWidth: 2,
  });
  expect(styles.get('calendar-visit-paid')?.backgroundColor).toBe(colors.visitPaid);
  expect(styles.get('calendar-visit-future')).toMatchObject({
    borderWidth: 1,
    backgroundColor: colors.visitCard,
  });
  for (const card of cards.slice(2))
    expect(card).not.toMatch(/>[×!] |Nieopłacone|Klient nie przyszedł/);
});

it.each([
  ['manager', null, false, true],
  ['staff', 'a', false, true],
  ['staff', 'b', true, true],
  ['staff', 'b', false, false],
  ['staff', null, false, false],
] as const)(
  'announces payment only for a full visit (role %s, own %s, manage all %s)',
  (role, mine, manageAllAppointments, visible) => {
    const p = person('a');
    const appointment = { ...visit(p, 'visit', '10:00', '10:30'), status: 'completed' as const };
    const dayVisits = new Map([
      [
        'visit',
        {
          id: 'visit',
          start: '10:00',
          end: '10:30',
          status: appointment.status,
          service: appointment.service.name,
          staff: p.displayName,
          staffId: p.id,
          customer: 'Jan',
          phone: null,
          waiting: false,
          birthday: false,
        },
      ],
    ]);
    const rights = { role, permissions: { manageAllAppointments } } as ComponentProps<
      typeof CalendarGrid
    >['rights'];
    const html = grid([p], [appointment], role, { mine, rights, dayVisits });
    const label = '10:00 Jan · Strzyżenie' + (visible ? ' · Odbyła się · Nieopłacone' : '');
    expect(html).toContain('aria-label="' + label + '"');
    expect(html.includes('>! ')).toBe(visible);
    expect(styles.get('calendar-visit-visit')?.borderWidth).toBe(visible ? 2 : 1);
  },
);
