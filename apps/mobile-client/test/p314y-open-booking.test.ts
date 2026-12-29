import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { loadSalon } from '../src/screens/OpenBooking';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it.each([
  ['204', new Response(null, { status: 204 })],
  ['null', Response.json(null)],
  ['missing slug', Response.json({})],
  ['blank slug', Response.json({ slug: ' ' })],
])('rejects a salon response with %s and allows a fresh booking request', async (_, response) => {
  const salon = { slug: 'studio', services: [], staff: [], categories: [] };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce(Response.json(salon));
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() }, transport);

  await expect(loadSalon(api, 'studio')).rejects.toMatchObject({ status: 502 });
  await expect(loadSalon(api, 'studio')).resolves.toEqual(salon);
  expect(transport).toHaveBeenCalledTimes(2);
});
