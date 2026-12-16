import { expect, it, jest } from '@jest/globals';
import { ClientApi } from '../src/api';
import { saveSummaryPreference } from '../src/visitSummaryPreference';

it.each([true, false])('rolls back to %s and saves the same change on retry', async (previous) => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const save = jest
    .spyOn(api, 'setReceiveVisitSummary')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({
      id: 'ti',
      email: 'ti@example.test',
      locale: 'pl',
      receiveVisitSummary: !previous,
    });
  const update = jest.fn();
  const toggle = () => saveSummaryPreference(api, previous, !previous, update);
  await expect(toggle()).rejects.toThrow('offline');
  expect(update.mock.calls).toEqual([[!previous], [previous]]);
  await toggle();
  expect(save.mock.calls).toEqual([[!previous], [!previous]]);
  expect(update.mock.calls).toEqual([[!previous], [previous], [!previous]]);
});
