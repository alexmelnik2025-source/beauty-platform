import { describe, expect, it } from 'vitest';
import { BusinessApi } from '../src/api';
import { clientSearchText } from '../src/clients';
import { displayPhone, normalizePhone } from '../src/phone';

describe('salon customer phone search', () => {
  it.each([
    ['+48 512-345-678', '+48512345678', '+48512345678'],
    ['512345678', '512345678', '+48512345678'],
    ['48 123-45-67', '481234567', '+48481234567'],
    ['+39 06 1234-5678', '+390612345678', '+390612345678'],
  ])('searches by typed and displayed number for %s', async (input, typedQuery, saved) => {
    const queries: (string | null)[] = [];
    const api = new BusinessApi(
      'https://api.test',
      { get: async () => 'test-refresh-token-123456', set: async () => undefined },
      async (url) => {
        if (String(url).endsWith('/auth/refresh'))
          return Response.json({
            accessToken: 'test',
            expiresIn: 900,
            refreshToken: 'test-refresh-token-654321',
          });
        queries.push(new URL(String(url)).searchParams.get('search'));
        return new Response('[]');
      },
    );

    const phone = normalizePhone(input, '48');
    expect(phone).toBe(saved);
    await api.customers('salon', clientSearchText(input));
    await api.customers('salon', clientSearchText(displayPhone(phone)));
    expect(queries).toEqual([typedQuery, saved]);
  });
});
