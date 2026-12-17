import { expect, it, jest } from '@jest/globals';
import { ClientApi } from '../src/api';
import { loadSalon } from '../src/screens/OpenBooking';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

it('allows one fresh salon request after a timeout even if the old response arrives during retry', async () => {
  jest.useFakeTimers();
  try {
    let finish!: (response: Response) => void;
    const stalled = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const transport = jest
      .fn<typeof fetch>()
      .mockReturnValueOnce(stalled)
      .mockResolvedValueOnce(Response.json({ slug: 'studio', name: 'New' }));
    const api = new ClientApi('', { get: async () => null, set: async () => {} }, transport);
    const timeout = expect(loadSalon(api, 'studio')).rejects.toThrow('Network request timed out');
    await jest.advanceTimersByTimeAsync(30_000);
    await timeout;
    const retry = loadSalon(api, 'studio');
    finish(Response.json({ slug: 'studio', name: 'Old' }));
    expect(loadSalon(api, 'studio')).toBe(retry);
    await expect(retry).resolves.toMatchObject({ name: 'New' });
    expect(transport).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});
