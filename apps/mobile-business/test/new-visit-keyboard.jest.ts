import { expect, test } from '@jest/globals';
import { clientFieldProblem } from '../src/newVisit';

test.each(['name', 'phone', 'email'] as const)(
  '%s stays clear before saving and after editing',
  (field) => {
    expect(clientFieldProblem(0, field)).toBeNull();
    expect(clientFieldProblem(1, 'time')).toBeNull();
    expect(clientFieldProblem(1, field)).toEqual({ field, problem: field });
    expect(clientFieldProblem(1, null)).toBeNull();
  },
);

test('saving without a client flags only the name', () => {
  expect(clientFieldProblem(0, 'client')).toBeNull();
  expect(clientFieldProblem(1, 'client')).toEqual({ field: 'name', problem: 'client' });
});
