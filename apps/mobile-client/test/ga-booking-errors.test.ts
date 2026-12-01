import { expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { afterBookingError } from '../src/booking';

it('leaves a held slot that was taken while the client entered details or a code', () => {
  expect(afterBookingError(new ApiError(409, 'taken', 'SLOT_TAKEN'), 'held')).toBe('pickTimeAgain');
});

it('keeps the hold when a confirmation with the same key is still in progress', () => {
  expect(afterBookingError(new ApiError(409, 'processing', 'REQUEST_IN_PROGRESS'), 'held')).toBe(
    'stay',
  );
});
