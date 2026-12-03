import { expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import { invalidateProductLists, visitProductLists } from '../src/shop';

it('a late read of the confirmed visit cannot restore its editable product list after cancellation', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const confirmed: VisitProducts = {
    canChange: true,
    currency: 'PLN',
    available: [],
    reservations: [],
    totalGrosze: 0,
  };
  const cancelled = { ...confirmed, canChange: false };
  let finishOpening!: (list: VisitProducts) => void;
  const read = vi
    .fn<() => Promise<VisitProducts>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOpening = resolve;
        }),
    )
    .mockResolvedValueOnce(cancelled);

  const opening = visitProductLists.read(api, 'visit', read);
  invalidateProductLists(api);
  await expect(visitProductLists.read(api, 'visit', read)).resolves.toBe(cancelled);
  finishOpening(confirmed);
  await expect(opening).resolves.toBe(confirmed);
  await expect(visitProductLists.read(api, 'visit', read)).resolves.toBe(cancelled);
  expect(read).toHaveBeenCalledTimes(2);
});
