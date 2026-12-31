import { describe, expect, it } from 'vitest';
import { safeError } from '../src/common/safe-error';

describe('safeError', () => {
  it('names the type, the code and the place, never the message', () => {
    class QueryError extends Error {
      code = 'P2002';
    }
    const text = safeError(new QueryError('Anna +48600500123\n    at secret:1:2)\nkey-123'));
    expect(text).toMatch(/^QueryError P2002\n\s+at .+safe-error\.spec\.ts:\d+:\d+/);
    for (const secret of ['Anna', '600500123', 'secret', 'key-123']) {
      expect(text).not.toContain(secret);
    }
  });

  it('does not print what was thrown when it is not an error or its fields are unusual', () => {
    expect(safeError('+48600500123')).toBe('string');
    const odd = Object.assign(new Error('x'), { code: '+48600500123', stack: 'Anna 600500123' });
    expect(safeError(odd)).toBe('Error');
  });

  it('drops the stack when the message was changed after the error was made', () => {
    const changed = new Error('Anna\n    at secret:1:2)');
    // The stack is written on the first read and keeps the message of that moment.
    expect(changed.stack).toContain('secret');
    changed.message = 'other';
    expect(safeError(changed)).toBe('Error');
  });
});
