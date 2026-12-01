import { expect, it } from 'vitest';
import { replyProblem } from '../src/reviews';

it('validates the trimmed reply using the same length as the server', () => {
  expect(replyProblem(' \n ')).toBe('empty');
  const limit = '😀'.repeat(500);
  expect(replyProblem(' ' + limit + '\n')).toBeNull();
  expect(replyProblem(limit + '!')).toBe('tooLong');
});
