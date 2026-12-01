import { expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { inviteError } from '../src/team';

it('selects the first rejected contact field and keeps unrelated validation at form level', () => {
  const invalid = (...paths: string[]) =>
    new ApiError(
      400,
      'Invalid request',
      'VALIDATION_ERROR',
      paths.map((path) => ({ path, message: 'invalid' })),
    );
  expect(inviteError(invalid('role', 'email', 'phone'))).toBe('email');
  expect(inviteError(invalid('locationIds.0'))).toBe('other');
});
