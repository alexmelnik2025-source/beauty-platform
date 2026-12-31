import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { bookedVisitApi } from '../src/bookedVisit';
import { marketCardLink, parseDeepLink } from '../src/deepLink';
import { saveSummaryPreference } from '../src/visitSummaryPreference';

vi.mock('../src/config', () => ({ WEB_URL: 'https://booking.example' }));

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

it('reopens the salon without carrying over ambiguous or unrelated parameters', () => {
  const base = 'beauty-client://b/Studio';
  const link = base + '?staff=' + id + '&service=bad&%73ervice=' + id + '&extra=1#service=' + id;
  const expected = { slug: 'studio', preset: { staffId: id } };
  expect(parseDeepLink(link)).toEqual(expected);
  expect(parseDeepLink(base + '?staff=%ZZ&service=')).toEqual({ slug: 'studio' });
  expect(parseDeepLink(link)).toEqual(expected);
  expect(parseDeepLink(base + '/%ZZ?staff=' + id)).toBeNull();
});

it('takes the product only from the path on every open', () => {
  const base = 'https://booking.example/market/products/';
  const link = base + id.toUpperCase() + '?country=invalid&id=other&service=' + id;
  expect(marketCardLink(link)).toBe(id);
  expect(marketCardLink(base + '?id=' + id)).toBeUndefined();
  expect(parseDeepLink(link)).toBeNull();
  expect(marketCardLink(link)).toBe(id);
});

async function openVisit() {
  const request = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(async () => Response.json({ locale: 'pl' }));
  const api = new ClientApi('', { get: async () => 'session', set: async () => {} }, request);
  await api.restore();
  const ended = vi.fn();
  return { api, request, ended, visit: bookedVisitApi(api, 'link', ended) };
}

it('does not report a new session as ended when old visit and promo requests fail', async () => {
  const { api, request, ended, visit } = await openVisit();
  const read = Promise.withResolvers<Response>();
  const promo = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(read.promise).mockReturnValueOnce(promo.promise);
  const pending = visit.appointment('visit');
  const applying = visit.applyPromo('visit', 'WINTER');
  await api.restore();
  const reopened = bookedVisitApi(api, 'link', ended);
  request.mockResolvedValueOnce(Response.json({ id: 'visit' }));
  read.resolve(new Response(null, { status: 401 }));
  await expect(pending).resolves.toEqual({ id: 'visit' });
  promo.resolve(new Response(null, { status: 401 }));
  await expect(applying).rejects.toMatchObject({ status: 401 });
  expect(reopened.canUsePromo()).toBe(true);
  expect(ended).not.toHaveBeenCalled();
});

it('reports expiry only once for two concurrent reads of the visit', async () => {
  const { request, ended, visit } = await openVisit();
  request
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  await Promise.all([visit.appointment('visit'), visit.appointment('visit')]);
  expect(ended).toHaveBeenCalledOnce();
});

it('ignores a late empty preference reply after reopening and retries an incomplete reply', async () => {
  const { api, request } = await openVisit();
  const stale = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(stale.promise);
  const update = vi.fn();
  const save = () => saveSummaryPreference(api, true, false, update);
  const pending = save();
  await api.restore();
  request
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ receiveVisitSummary: false, extra: true }));
  await expect(save()).rejects.toMatchObject({ status: 502 });
  await save();
  stale.resolve(Response.json(null));
  await expect(pending).rejects.toMatchObject({ status: 502 });
  expect(update.mock.calls).toEqual([[false], [false], [true], [false]]);
});
