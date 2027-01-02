import { describe, expect, it } from 'vitest';
import {
  ApiError,
  BusinessApi,
  type Availability,
  type ServiceList,
  type StaffList,
} from '../src/api';
import {
  activeServices,
  checkNewClient,
  createProblem,
  freeTimes,
  localToInstant,
  cancelReason,
  mayMoveOrCancel,
  mayAddVisits,
  mayInColumn,
  mayBookAgain,
  maySearchClients,
  newAppointmentBody,
  parseTime,
  presetFromVisit,
  staffForService,
  walkInDays,
  type MyRights,
} from '../src/newVisit';

const permissions = (over: Partial<MyRights['permissions']> = {}): MyRights['permissions'] => ({
  createOwnAppointments: true,
  changeOwnAppointments: true,
  bookOutsideHours: false,
  blockOwnTime: true,
  viewClientContacts: false,
  viewClientHistory: true,
  viewClientNotes: false,
  editClientNotes: false,
  viewAllAppointments: false,
  manageAllAppointments: false,
  viewOwnEarnings: false,
  manageShop: false,
  manageServices: false,
  manageTeam: false,
  viewReports: false,
  manageSettings: false,
  frontDesk: false,
  sellVouchers: false,
  ...over,
});
const owner: MyRights = { role: 'owner', access: 'owner', permissions: permissions() };
const manager: MyRights = { role: 'manager', access: 'manager', permissions: permissions() };
const specialist = (over: Partial<MyRights['permissions']> = {}): MyRights => ({
  role: 'staff',
  access: 'specialist',
  permissions: permissions(over),
});

const member = (id: string, serviceIds: string[], sortOrder: number, active = true) =>
  ({ id, displayName: id, serviceIds, sortOrder, active }) as unknown as StaffList[number];
const team: StaffList = [
  member('ola', ['cut', 'beard'], 2),
  member('kasia', ['cut'], 1),
  member('gone', ['cut'], 0, false),
];

describe('who may add visits', () => {
  it('an owner or manager always; a specialist with the right, only as one of the specialists', () => {
    expect(mayAddVisits(owner, null)).toBe(true);
    expect(mayAddVisits(manager, null)).toBe(true);
    expect(mayAddVisits(specialist(), 'kasia')).toBe(true);
    expect(mayAddVisits(specialist(), null)).toBe(false);
    expect(mayAddVisits(specialist({ createOwnAppointments: false }), 'kasia')).toBe(false);
    expect(
      mayAddVisits(
        specialist({ createOwnAppointments: false, manageAllAppointments: true }),
        'kasia',
      ),
    ).toBe(true);
  });

  it("in each column: own visits by the own right, a colleague's only when managing all", () => {
    for (const right of ['createOwnAppointments', 'changeOwnAppointments'] as const) {
      const may = (me: MyRights | null, mine: string | null, column: string) =>
        mayInColumn(me, mine, column, right);
      expect(may(null, 'kasia', 'kasia')).toBe(false);
      expect(may(owner, null, 'ola')).toBe(true);
      expect(may(specialist({ viewAllAppointments: true }), 'kasia', 'kasia')).toBe(true);
      expect(may(specialist({ viewAllAppointments: true }), 'kasia', 'ola')).toBe(false);
      expect(may(specialist({ [right]: false }), 'kasia', 'kasia')).toBe(false);
      expect(may(specialist({ manageAllAppointments: true }), 'kasia', 'ola')).toBe(true);
      expect(may(specialist({ manageAllAppointments: true }), null, 'ola')).toBe(true);
      expect(may(specialist(), null, 'ola')).toBe(false);
    }
  });

  it('only the owner and managers look clients up in the base', () => {
    expect(maySearchClients(owner)).toBe(true);
    expect(maySearchClients(manager)).toBe(true);
    expect(maySearchClients(specialist({ viewClientContacts: true }))).toBe(false);
  });

  it('a specialist books only for themselves, unless they manage all visits', () => {
    expect(staffForService(team, 'cut', owner, null).map((s) => s.id)).toEqual(['kasia', 'ola']);
    expect(staffForService(team, 'beard', manager, null).map((s) => s.id)).toEqual(['ola']);
    expect(staffForService(team, 'cut', specialist(), 'kasia').map((s) => s.id)).toEqual(['kasia']);
    expect(staffForService(team, 'beard', specialist(), 'kasia')).toEqual([]);
    expect(
      staffForService(team, 'cut', specialist({ manageAllAppointments: true }), 'kasia'),
    ).toHaveLength(2);
  });
});

describe('services and times', () => {
  it('lists services still offered, in the salon order', () => {
    const service = (
      id: string,
      sortOrder: number,
      active: boolean,
      staffIds: string[],
      durationMinutes = 30,
    ) =>
      ({
        id,
        name: id,
        sortOrder,
        active,
        staffIds,
        durationMinutes,
      }) as unknown as ServiceList[number];
    const list = [
      service('beard', 2, true, ['ola']),
      service('cut', 1, true, ['kasia']),
      service('zero', 0, true, ['ola'], 0),
      service('hidden', 0, false, ['kasia']),
      service('nobody', 0, true, []),
    ];
    expect(activeServices(list).map((s) => s.id)).toEqual(['cut', 'beard']);
  });

  it('offers no service when the salon has none', () => {
    expect(activeServices([])).toEqual([]);
  });

  const overnight: Availability = {
    timezone: 'Europe/Warsaw',
    serviceId: 'cut',
    durationMinutes: 90,
    slots: [
      {
        date: '2026-12-31',
        time: '23:45',
        start: '2026-12-31T22:45:00Z',
        staffIds: ['ola'],
        discountPercent: null,
      },
      {
        date: '2027-01-01',
        time: '00:15',
        start: '2026-12-31T23:15:00Z',
        staffIds: ['ola'],
        discountPercent: null,
      },
    ],
  };

  it('lists a service crossing midnight under its local start day', () => {
    expect(freeTimes(overnight, 'ola', '2026-12-31')).toEqual([
      { time: '23:45', start: '2026-12-31T22:45:00Z' },
    ]);
    expect(freeTimes(overnight, 'ola', '2027-01-01')).toEqual([
      { time: '00:15', start: '2026-12-31T23:15:00Z' },
    ]);
  });

  it('offers no start time for a service with zero duration, even if slots were returned', () => {
    expect(freeTimes({ ...overnight, durationMinutes: 0 }, 'ola', '2026-12-31')).toEqual([]);
  });

  it('handles a competing visit booked after a slot crossing midnight was offered', async () => {
    const [slot] = freeTimes(overnight, 'ola', '2026-12-31');
    const body = newAppointmentBody({
      start: slot!.start,
      serviceId: overnight.serviceId,
      staffId: 'ola',
      client: { id: 'c1' },
      locale: 'pl',
      note: '',
      walkIn: null,
    });
    const api = new BusinessApi(
      'https://api.test',
      {
        get: async () => 'refresh',
        set: async () => undefined,
      },
      async (url, init) => {
        if (url.endsWith('/auth/refresh')) {
          return Response.json({ accessToken: 'access', refreshToken: 'refresh', expiresIn: 900 });
        }
        expect(init?.method).toBe('POST');
        expect(url).toMatch(/\/appointments$/);
        expect(JSON.parse(String(init?.body))).toEqual({
          start: '2026-12-31T22:45:00Z',
          serviceId: 'cut',
          staffId: 'ola',
          customerId: 'c1',
        });
        return Response.json(
          { error: { code: 'SLOT_TAKEN', message: 'This time is already booked' } },
          { status: 409 },
        );
      },
    );
    await expect(api.createAppointment('o1', 'l1', body).catch(createProblem)).resolves.toBe(
      'taken',
    );
  });

  it.each([null, {}, { slots: [] }, { slots: {} }])(
    'returns no times without a slot list (%j)',
    (response) => {
      expect(freeTimes(response as Availability, 'ola', '2026-12-31')).toEqual([]);
    },
  );

  it('keeps bookable times when other slots in the response are damaged', () => {
    const slot = overnight.slots[0]!;
    const slots = [
      null,
      { ...slot, staffIds: 'ola' },
      { ...slot, time: '24:15' },
      { ...slot, start: 'invalid' },
      slot,
    ] as Availability['slots'];
    expect(freeTimes({ ...overnight, slots }, 'ola', slot.date)).toEqual([
      { time: slot.time, start: slot.start },
    ]);
  });

  it('free times of one specialist on one day, in order', () => {
    const availability: Availability = {
      timezone: 'Europe/Warsaw',
      serviceId: 'cut',
      durationMinutes: 30,
      slots: [
        {
          start: '2026-11-05T09:30:00Z',
          date: '2026-11-05',
          time: '10:30',
          staffIds: ['ola'],
          discountPercent: null,
        },
        {
          start: '2026-11-05T08:00:00Z',
          date: '2026-11-05',
          time: '09:00',
          staffIds: ['kasia', 'ola'],
          discountPercent: null,
        },
        {
          start: '2026-11-06T08:00:00Z',
          date: '2026-11-06',
          time: '09:00',
          staffIds: ['ola'],
          discountPercent: null,
        },
      ],
    };
    expect(freeTimes(availability, 'ola', '2026-11-05')).toEqual([
      { time: '09:00', start: '2026-11-05T08:00:00Z' },
      { time: '10:30', start: '2026-11-05T09:30:00Z' },
    ]);
    expect(freeTimes(availability, 'kasia', '2026-11-06')).toEqual([]);
  });
});

describe('a walk-in entered afterwards', () => {
  it('turns the salon-local time into an instant, in winter and in summer', () => {
    expect(localToInstant('2026-11-03', '14:35', 'Europe/Warsaw')).toBe('2026-11-03T13:35:00.000Z');
    expect(localToInstant('2026-07-03', '14:35', 'Europe/Warsaw')).toBe('2026-07-03T12:35:00.000Z');
    expect(localToInstant('2026-11-03', '09:00', 'Europe/Istanbul')).toBe(
      '2026-11-03T06:00:00.000Z',
    );
    expect(localToInstant('2026-11-03', '00:05', 'Europe/Kyiv')).toBe('2026-11-02T22:05:00.000Z');
  });

  it('reads the time as people type it, on a 5-minute mark', () => {
    expect(parseTime('14:35')).toBe('14:35');
    expect(parseTime(' 9.05 ')).toBe('09:05');
    expect(parseTime('0930')).toBe('09:30');
    expect(parseTime('14:33')).toBeNull();
    expect(parseTime('24:00')).toBeNull();
    expect(parseTime('pół do')).toBeNull();
  });

  it('may be from today or yesterday', () => {
    expect(walkInDays('2026-11-01')).toEqual(['2026-11-01', '2026-10-31']);
  });
});

describe('the client', () => {
  it('checks a new client before asking the server; the salon’s country code is added', () => {
    expect(
      checkNewClient({ name: '  Jan   Nowak ', phone: '600 100 200', email: '' }, '48'),
    ).toEqual({
      ok: true,
      customer: { name: 'Jan Nowak', phone: '+48600100200' },
    });
    expect(
      checkNewClient({ name: 'Ayşe', phone: '0532 123 45 67', email: 'Ayse@Example.com ' }, '90'),
    ).toEqual({
      ok: true,
      customer: { name: 'Ayşe', phone: '+905321234567', email: 'ayse@example.com' },
    });
    expect(checkNewClient({ name: 'J', phone: '600100200', email: '' }, '48')).toEqual({
      ok: false,
      problem: 'name',
    });
    expect(checkNewClient({ name: 'Jan', phone: '12', email: '' }, '48')).toEqual({
      ok: false,
      problem: 'phone',
    });
    expect(checkNewClient({ name: 'Jan', phone: '600100200', email: 'jan@' }, '48')).toEqual({
      ok: false,
      problem: 'email',
    });
  });

  it('checks the 100-character name limit after trimming', () => {
    const name = 'Ł'.repeat(99) + 'Я';
    const form = { name: '  ' + name + '  ', phone: '600100200', email: '' };
    expect(checkNewClient(form, '48')).toEqual({
      ok: true,
      customer: { name, phone: '+48600100200' },
    });
    expect(checkNewClient({ ...form, name: name + 'я' }, '48')).toEqual({
      ok: false,
      problem: 'name',
    });
  });

  it('sends an existing client by id, a new one with the language; a walk-in as "came"', () => {
    const base = { serviceId: 'cut', staffId: 'kasia', start: '2026-11-05T08:00:00Z' };
    expect(
      newAppointmentBody({ ...base, client: { id: 'c1' }, locale: 'uk', note: ' ', walkIn: null }),
    ).toEqual({ ...base, customerId: 'c1' });
    expect(
      newAppointmentBody({
        ...base,
        client: { name: 'Jan', phone: '+48600100200' },
        locale: 'uk',
        note: ' Broda też ',
        walkIn: { paid: true },
      }),
    ).toEqual({
      ...base,
      customer: { name: 'Jan', phone: '+48600100200', locale: 'uk' },
      note: 'Broda też',
      alreadyHappened: true,
      paid: true,
    });
    expect(
      newAppointmentBody({
        ...base,
        client: { id: 'c1' },
        locale: 'pl',
        note: '',
        walkIn: { paid: false },
      }),
    ).toEqual({ ...base, customerId: 'c1', alreadyHappened: true });
  });

  it('skips confirmation only for the selected future visit, including an existing client', () => {
    const input = {
      serviceId: 'cut',
      staffId: 'kasia',
      start: '2027-01-05T08:00:00Z',
      client: { id: 'c1' },
      locale: 'pl' as const,
      note: '',
      skipConfirmation: true,
    };
    expect(newAppointmentBody({ ...input, walkIn: null })).toMatchObject({
      customerId: 'c1',
      skipConfirmation: true,
    });
    expect(newAppointmentBody({ ...input, walkIn: { paid: false } })).not.toHaveProperty(
      'skipConfirmation',
    );
  });

  it('explains what the server said', () => {
    expect(createProblem(new ApiError(409, 'x', 'SLOT_TAKEN'))).toBe('taken');
    expect(createProblem(new ApiError(409, 'x', 'OUTSIDE_WORKING_HOURS'))).toBe('outsideHours');
    expect(createProblem(new ApiError(400, 'x', 'IN_THE_PAST'))).toBe('past');
    expect(createProblem(new ApiError(400, 'x', 'TOO_LONG_AGO'))).toBe('tooLongAgo');
    expect(createProblem(new ApiError(400, 'x', 'NOT_STARTED'))).toBe('notStarted');
    expect(createProblem(new ApiError(403, 'x', 'FORBIDDEN'))).toBe('forbidden');
    expect(createProblem(new ApiError(500, 'x'))).toBe('other');
    expect(createProblem(new TypeError('offline'))).toBe('other');
  });
});

describe('move and cancel in the visit card', () => {
  const now = Date.parse('2026-11-05T10:00:00Z');
  it('only a confirmed visit that has not started, for someone who may change it', () => {
    const future = { status: 'confirmed', start: '2026-11-05T12:00:00Z' };
    expect(mayMoveOrCancel(future, true, now)).toBe(true);
    expect(mayMoveOrCancel(future, false, now)).toBe(false);
    expect(mayMoveOrCancel({ ...future, start: '2026-11-05T09:00:00Z' }, true, now)).toBe(false);
    expect(mayMoveOrCancel({ ...future, status: 'cancelled' }, true, now)).toBe(false);
    expect(mayMoveOrCancel({ ...future, status: 'completed' }, true, now)).toBe(false);
  });

  it('a reason is needed, tidied and at most 300 characters', () => {
    expect(cancelReason('   ')).toBeNull();
    expect(cancelReason('  Mistrz   chory ')).toBe('Mistrz chory');
    expect(cancelReason('x'.repeat(400))).toHaveLength(300);
  });
});

describe('"Umów ponownie" (task 223)', () => {
  const visit = {
    date: '2026-11-03',
    time: '10:30',
    status: 'completed',
    service: { id: 'svc-1' },
    staff: { id: 'staff-1' },
    customer: { id: 'cust-1', name: 'Jan Kowalski', phone: '+48600000001' },
  };

  it('keeps the client, service, specialist and time; the day is today at the earliest', () => {
    expect(presetFromVisit(visit, '2026-11-07')).toEqual({
      serviceId: 'svc-1',
      staffId: 'staff-1',
      date: '2026-11-07',
      client: { name: '', phone: '', email: '' },
      customer: { id: 'cust-1', name: 'Jan Kowalski', phone: '+48600000001' },
      time: '10:30',
    });
    expect(presetFromVisit({ ...visit, date: '2026-11-20' }, '2026-11-07')?.date).toBe(
      '2026-11-20',
    );
  });

  it('keeps the customer id for rebooking when the specialist cannot see the phone', () => {
    const customer = { ...visit.customer, phone: null };
    const preset = presetFromVisit({ ...visit, customer }, '2026-11-07');
    expect(preset?.customer).toEqual({ id: 'cust-1', name: 'Jan Kowalski', phone: null });
    expect(preset?.client).toEqual({ name: '', phone: '', email: '' });
  });

  it('is not offered for a visit without a client, a held or an expired one', () => {
    expect(presetFromVisit({ ...visit, customer: null }, '2026-11-07')).toBeNull();
    expect(mayBookAgain(visit, true)).toBe(true);
    expect(mayBookAgain(visit, false)).toBe(false);
    expect(mayBookAgain({ ...visit, customer: null }, true)).toBe(false);
    expect(mayBookAgain({ ...visit, status: 'held' }, true)).toBe(false);
    expect(mayBookAgain({ ...visit, status: 'expired' }, true)).toBe(false);
    expect(mayBookAgain({ ...visit, status: 'cancelled' }, true)).toBe(true);
  });
});
