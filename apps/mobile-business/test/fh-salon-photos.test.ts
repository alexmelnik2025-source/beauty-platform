import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { uploadErrorText } from '../src/salonPhotos';

it('explains rejected uploads and allows the same photo to be retried after losing the connection', async () => {
  const blob = new Blob(['picture'], { type: 'image/png' });
  const fetchFn = vi
    .fn<(url: string, init?: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ accessToken: 'a1', expiresIn: 900 }))
    .mockResolvedValueOnce(new Response('', { status: 413 }))
    .mockResolvedValueOnce(new Response('', { status: 415 }))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json({ id: 'saved' }, { status: 201 }));
  const api = new BusinessApi(
    'https://api.test',
    { get: async () => 'refresh', set: async () => undefined },
    fetchFn,
  );
  await api.restore();
  const upload = () => api.addSalonPhoto('org', 'location', blob, blob.type);
  const t = DICTIONARIES.pl;
  for (const message of [t.salon.photoTooLarge, t.salon.photoBadType]) {
    await expect(upload().catch((error) => uploadErrorText(error, t))).resolves.toBe(message);
  }
  await expect(upload()).rejects.toThrow();
  await expect(upload()).resolves.toMatchObject({ id: 'saved' });
  for (const [, init] of fetchFn.mock.calls.slice(1)) expect(init?.body).toBe(blob);
});
