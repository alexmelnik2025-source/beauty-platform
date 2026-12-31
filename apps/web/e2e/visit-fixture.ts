import type { Appointment, Calendar } from '@beauty/api-client';
import { checkedJson } from './mock-response';

export function salonVisit(date: string): Appointment {
  const end = date + 'T11:30:00Z';
  return {
    id: 'visit',
    locationId: 'loc',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end,
    blockedUntil: end,
    durationMinutes: 30,
    bufferMinutes: 0,
    service: { id: 'cut', name: 'Strzyżenie' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'ewa', name: 'Ewa Testowa', phone: null, email: null, birthdayToday: false },
    source: 'online',
    status: 'confirmed',
    staffChosenByClient: false,
    firstVisit: false,
    note: null,
    wishes: { mood: null, drink: null, note: null },
    holdExpiresAt: null,
    awaitingApproval: false,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    priceGrosze: null,
    discountGrosze: null,
    coupons: [],
    tierDiscount: null,
    paidAt: null,
    paymentMethod: null,
    tipGrosze: 0,
    createdAt: date + 'T07:00:00Z',
  };
}

export function visitCalendar(visit: Appointment): Calendar {
  return checkedJson('Calendar', {
    from: visit.date,
    to: visit.date,
    location: {
      id: visit.locationId,
      name: 'Studio DR',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      slotStepMinutes: 15,
    },
    staff: [],
    timeOff: [],
    blocks: [],
    appointments: [visit],
  });
}
