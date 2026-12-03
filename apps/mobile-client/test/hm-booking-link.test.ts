import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { parseDeepLink } from '../src/deepLink';
import { loadSalon } from '../src/screens/OpenBooking';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const service = 'ad16899c-f9d2-48e9-83bf-678f915e38da';
const staff = '850e4ebb-60f6-4953-94d2-96df44186aa7';
const parameters = '?service=' + service + '&staff=' + staff;

it.each(['studio%2fother', '%E2%84%AA', 'x'.repeat(81)])(
  'rejects invalid salon slug %s even with valid booking parameters',
  (slug) => {
    expect(parseDeepLink('beauty-client://b/' + slug + parameters)).toBeNull();
  },
);

it('keeps the preset and allows a fresh read after an obsolete salon link returns 404', async () => {
  const link = parseDeepLink('beauty-client://b/Studio' + parameters);
  expect(link).toEqual({ slug: 'studio', preset: { serviceId: service, staffId: staff } });
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: { code: 'NOT_FOUND' } }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ slug: 'studio' }));
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() }, transport);
  const first = loadSalon(api, link!.slug);
  expect(loadSalon(api, link!.slug)).toBe(first);
  await expect(first).rejects.toMatchObject({ status: 404 });
  await expect(loadSalon(api, link!.slug)).resolves.toEqual({ slug: 'studio' });
  expect(transport.mock.calls.map(([url]) => url)).toEqual(
    Array(2).fill('/v1/public/locations/studio'),
  );
});
