import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { formFailure } from '../src/errors';
import { DICTIONARIES } from '../src/i18n';

it.each([
  [500, '{"error":{"code":"UNKNOWN","message":"internal detail"}}', 'generic'],
  [404, '{"error":{"code":42}}', 'notFound'],
  [429, '{"error":', 'tooMany'],
  [502, '', 'network'],
] as const)(
  'uses localized feedback for HTTP %i with an unrecognized response',
  async (status, body, key) => {
    const api = new ClientApi(
      'https://app.example.com',
      { get: vi.fn(), set: vi.fn() },
      async () => new Response(body, { status }),
    );
    const error: unknown = await api
      .requestCode('anna@example.com', 'pl')
      .catch((reason: unknown) => reason);
    const retry = vi.fn();
    for (const t of Object.values(DICTIONARIES)) {
      const message = t.error[key];
      expect(message.trim()).not.toBe('');
      expect(formFailure(error, t, retry)).toEqual(
        key === 'network' ? { message, retry } : { message },
      );
    }
  },
);
