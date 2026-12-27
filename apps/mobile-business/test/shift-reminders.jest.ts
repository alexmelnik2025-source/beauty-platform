import { expect, it } from '@jest/globals';
import { DICTIONARIES, fill } from '../src/i18n';
import { noticeDestination, type Notice } from '../src/notifications';

it('opens the day of the shift for both staff and management, including the next morning', () => {
  for (const kind of ['end', 'repeat', 'morning', 'manager'] as const) {
    const n: Notice = {
      type: 'settlement.reminder',
      appointmentId: null,
      organizationId: 'org',
      read: false,
      id: 'id',
      createdAt: '2026-12-18T07:00:00Z',
      data: {
        locationId: 'loc',
        date: '2026-12-17',
        time: '08:00',
        staffName: 'Ola',
        shift: { staffId: 's', missing: 0, kind },
      },
    };
    expect(noticeDestination(n, false)).toEqual({ screen: 'settlement', date: '2026-12-17' });
  }
});

it('names the unsettled date, the specialist and both ways out in every business locale', () => {
  for (const { reminder: w } of Object.values(DICTIONARIES)) {
    expect(fill(w.day, { date: '17 grudnia' })).toContain('17 grudnia');
    expect(fill(w.strip, { date: '17.12' })).toContain('17.12');
    expect(fill(w.unlock, { name: 'Ola' })).toContain('Ola');
    expect(fill(w.missing, { n: '3' })).toContain('3');
    expect(w.now).not.toEqual(w.later);
    expect(w.mark).not.toEqual(w.markAll);
  }
});
