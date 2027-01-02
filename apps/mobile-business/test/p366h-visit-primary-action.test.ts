import { expect, it } from 'vitest';
import type { AppointmentDetail } from '../src/api';
import { visitPrimaryAction } from '../src/screens/visitPrimaryAction';

const now = Date.parse('2027-01-02T12:00:00Z');
const past = '2027-01-02T12:30:00+01:00';
const future = '2027-01-02T13:30:00+01:00';

type Status = AppointmentDetail['status'];
type Action = ReturnType<typeof visitPrimaryAction>;

const actions: Record<Status | 'rescheduled', [Action, Action, Action, Action]> = {
  // Future with price, future without price, past with price, past without price.
  confirmed: ['upcoming', 'upcoming', 'payment', 'arrival'],
  completed: ['payment', null, 'payment', null],
  held: [null, null, null, null],
  expired: [null, null, null, null],
  cancelled: [null, null, null, null],
  no_show: [null, null, null, null],
  // Simulate a status returned by a newer server.
  rescheduled: [null, null, null, null],
};

it.each(Object.entries(actions))(
  'selects the action for %s on both sides of the start time',
  (status, expected) => {
    const action = (start: string, priceGrosze: number | null) =>
      visitPrimaryAction({ status: status as Status, paidAt: null, start, priceGrosze }, true, now);

    expect(action(future, 7500)).toBe(expected[0]);
    expect(action(future, null)).toBe(expected[1]);
    expect(action(past, 7500)).toBe(expected[2]);
    expect(action(past, null)).toBe(expected[3]);
  },
);

it.each([past, future])(
  'hides confirmed visit actions after payment or loss of edit access (start %s)',
  (start) => {
    const visit = { status: 'confirmed', start, priceGrosze: null, paidAt: null } as const;
    expect(visitPrimaryAction({ ...visit, paidAt: past }, true, now)).toBeNull();
    expect(visitPrimaryAction(visit, false, now)).toBeNull();
  },
);
