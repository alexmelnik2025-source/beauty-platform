import { expect, it, vi } from 'vitest';
import { BusinessApi, Upload } from '../src/api';

it('sends authenticated binary photos, encoded metadata and ordered ids; accepts empty 204 replies', async () => {
  const request = vi
    .fn<(url: string, init?: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ accessToken: 'access' }))
    .mockImplementation(async () => new Response(null, { status: 204 }));
  const api = new BusinessApi(
    'https://api.test',
    { get: async () => 'refresh', set: async () => {} },
    request,
  );
  await api.restore();
  const file = new Upload(new Blob(['picture']), 'image/jpeg');
  await api.saveServiceImage('org', 'loc', 'cut', file);
  await api.saveServiceImage('org', 'loc', 'cut', null);
  await api.addWork('org', 'loc', 'artist', 'Bob & fale', 'cut', file);
  await api.removeWork('org', 'loc', 'artist', 'work');
  await api.orderSalonPhotos('org', 'loc', ['b', 'a']);
  const calls = request.mock.calls.slice(1).map(([url, init]) => ({ url: new URL(url), init }));
  expect(calls.map((c) => [c.init?.method, c.url.pathname.split('/photos/')[1]])).toEqual([
    ['PUT', 'services/cut'],
    ['DELETE', 'services/cut'],
    ['POST', 'portfolio/artist'],
    ['DELETE', 'portfolio/artist/work'],
    ['PUT', 'order'],
  ]);
  expect(calls[0]?.init?.body).toBe(file.file);
  expect(calls[2]?.init?.body).toBe(file.file);
  expect(Object.fromEntries(calls[2]!.url.searchParams)).toEqual({
    caption: 'Bob & fale',
    serviceId: 'cut',
  });
  expect(JSON.parse(String(calls[4]?.init?.body))).toEqual({ ids: ['b', 'a'] });
  for (const call of calls)
    expect(new Headers(call.init?.headers).get('authorization')).toBe('Bearer access');
});
