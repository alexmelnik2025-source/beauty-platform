import { expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { visitChangeRetry } from '../src/screens/VisitScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/WishPhotosPicker', () => ({ VisitPhotos: () => null }));

it.each([
  [new TypeError('Connection lost'), 'network'],
  [Object.assign(new Error('Body read interrupted'), { name: 'AbortError' }), 'network'],
  [new ApiError(504, 'Gateway timeout'), 'network'],
  [new ApiError(409, 'Still processing', 'REQUEST_IN_PROGRESS'), 'pending'],
  [new ApiError(409, 'Another client booked this time', 'SLOT_TAKEN'), null],
  [new ApiError(409, 'Deadline passed', 'TOO_LATE_TO_CHANGE'), null],
  [new ApiError(422, 'Invalid start', 'VALIDATION_ERROR'), null],
] as const)('classifies a visit change after %s', (error, retry) => {
  expect(visitChangeRetry(error)).toBe(retry);
});
