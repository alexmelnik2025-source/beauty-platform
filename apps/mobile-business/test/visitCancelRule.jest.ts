import { expect, it } from '@jest/globals';
import { cancelRequiresOwner } from '../src/visitCancelRule';

// Warsaw changes from summer to winter time during this visit's cancellation window.
const start = Date.parse('2026-10-24T18:00:00+02:00');
const deadline = Date.parse('2026-10-25T05:00:00+01:00');
it.each(['staff', 'manager'] as const)('limits %s at exactly twelve elapsed hours', (role) => {
  expect(cancelRequiresOwner(start, role, deadline - 1)).toBe(false);
  expect(cancelRequiresOwner(start, role, deadline)).toBe(true);
  expect(cancelRequiresOwner(start, role, deadline + 1)).toBe(true);
});
it('allows the owner to cancel after the deadline', () => {
  expect(cancelRequiresOwner(start, 'owner', deadline + 1)).toBe(false);
});
