import { expect, it, vi } from 'vitest';
import { appointmentFromPush, bonusesFromPush, waitlistEntryFromPush } from '../src/push';

vi.mock('react-native', () => ({}));
vi.mock('expo-secure-store', () => ({}));

/** Owner 26.12.2026: the push of the birthday gift opens "Moje bonusy". */
it('opens "My bonuses" for a birthday gift push, with the salon when the push names it', () => {
  expect(bonusesFromPush({ type: 'birthday_gift', organizationId: ' org-1 ' })).toBe('org-1');
  expect(bonusesFromPush({ type: 'birthday_gift' })).toBe('');
  expect(bonusesFromPush({ type: 'birthday_gift', organizationId: 7 })).toBe('');
  for (const data of [
    null,
    undefined,
    7,
    'birthday_gift',
    {},
    { organizationId: 'org-1' },
    { type: 'waitlist_offer', organizationId: 'org-1' },
    { type: 'client_reminder', appointmentId: 'visit-1' },
  ])
    expect(bonusesFromPush(data)).toBeNull();
});

it('a birthday gift push is neither a visit nor a waiting-list offer', () => {
  const gift = { type: 'birthday_gift', organizationId: 'org-1' };
  expect(appointmentFromPush(gift)).toBeNull();
  expect(waitlistEntryFromPush(gift)).toBeNull();
  // The pushes of visits keep opening the visit.
  expect(bonusesFromPush({ type: 'client_confirmation', appointmentId: 'visit-1' })).toBeNull();
  expect(appointmentFromPush({ type: 'client_confirmation', appointmentId: 'visit-1' })).toBe(
    'visit-1',
  );
});
