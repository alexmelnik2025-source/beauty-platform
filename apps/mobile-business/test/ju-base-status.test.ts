import { expect, it } from 'vitest';
import type { BaseIntegration } from '../src/api';
import { checkedBaseStatus } from '../src/baseStatus';

it.each([null, undefined, {}, { connected: 'false' }])('rejects missing Base status %j', (body) => {
  expect(() => checkedBaseStatus(body as unknown as BaseIntegration)).toThrow();
});

it('accepts a disconnected integration', () => {
  const off = { connected: false } as BaseIntegration;
  expect(checkedBaseStatus(off)).toBe(off);
});
