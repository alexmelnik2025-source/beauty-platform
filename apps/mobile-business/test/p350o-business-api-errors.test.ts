import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';

const origin = 'https://api.test';
const refresh = origin + '/v1/auth/refresh';
const locations = origin + '/v1/organizations/org/locations';
const expired = () => new Response(null, { status: 401 });
const renewed = () => Response.json({ accessToken: 'new-access', refreshToken: 'new-refresh' });

describe('BusinessApi recovery after an expired sign-in', () => {
  const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  let api: BusinessApi;
  let saved: string | null;

  beforeEach(async () => {
    saved = 'original-refresh';
    api = new BusinessApi(
      origin,
      {
        get: async () => saved,
        set: async (value) => {
          saved = value;
        },
      },
      fetchFn,
    );
    fetchFn.mockReset().mockResolvedValueOnce(Response.json({ accessToken: 'original-access' }));
    expect(await api.restore()).toBe(true);
    fetchFn.mockClear();
  });

  async function retryAfterFailedRefresh() {
    expect(api.signedIn).toBe(true);
    expect(saved).toBe('original-refresh');
    fetchFn
      .mockClear()
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(renewed())
      .mockResolvedValueOnce(Response.json([]));

    await expect(api.locations('org')).resolves.toEqual([]);
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([locations, refresh, locations]);
    const [first, renewal, retry] = fetchFn.mock.calls;
    expect(new Headers(first![1]?.headers).get('authorization')).toBe('Bearer original-access');
    expect(JSON.parse(String(renewal![1]?.body))).toEqual({ refreshToken: 'original-refresh' });
    expect(new Headers(retry![1]?.headers).get('authorization')).toBe('Bearer new-access');
    expect(saved).toBe('new-refresh');
  }

  it('releases both reads when a shared refresh goes offline and allows a fresh attempt', async () => {
    const offline = new TypeError('Network request failed');
    fetchFn
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(expired())
      .mockRejectedValueOnce(offline);

    const results = await Promise.allSettled([api.me(), api.locations('org')]);
    for (const result of results) {
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected') expect(result.reason).toBe(offline);
    }
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([origin + '/v1/me', locations, refresh]);
    await retryAfterFailedRefresh();
  });

  it.each([
    ['empty', null, 204],
    ['truncated', '{"accessToken":"partial",', 200],
    ['missing the access token', '{"refreshToken":"replacement"}', 200],
  ] as const)(
    'stops before replay when the refresh response is %s',
    async (_label, body, status) => {
      fetchFn
        .mockResolvedValueOnce(expired())
        .mockResolvedValueOnce(new Response(body, { status }));
      await expect(api.locations('org')).rejects.toMatchObject({ name: 'ApiError', status });
      expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([locations, refresh]);
      await retryAfterFailedRefresh();
    },
  );

  it('keeps renewed credentials without replaying a timed-out write again', async () => {
    const timeout = new DOMException('Request timed out', 'TimeoutError');
    fetchFn
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(renewed())
      .mockRejectedValueOnce(timeout);

    await expect(api.createOrganization({ name: 'Salon' })).rejects.toBe(timeout);
    const organizations = origin + '/v1/organizations';
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([organizations, refresh, organizations]);
    expect(saved).toBe('new-refresh');

    fetchFn.mockResolvedValueOnce(Response.json([]));
    await expect(api.locations('org')).resolves.toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(new Headers(fetchFn.mock.lastCall?.[1]?.headers).get('authorization')).toBe(
      'Bearer new-access',
    );
  });
});
