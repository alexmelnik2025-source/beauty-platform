import { expect, it, vi } from 'vitest';
import { ApiError, BusinessApi } from '../src/api';
import { readMessagePreview } from '../src/screens/MessagesScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it.each([{}, { subject: 'Reminder' }, { text: 'Tomorrow' }, { subject: 'Reminder', text: {} }])(
  'rejects an incomplete preview %j and accepts the retry',
  async (partial) => {
    const complete = { subject: 'Reminder', text: 'Tomorrow' };
    const send = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ accessToken: 'access', refreshToken: 'refresh' }))
      .mockResolvedValueOnce(Response.json(partial))
      .mockResolvedValueOnce(Response.json(complete));
    const api = new BusinessApi(
      'https://api.test',
      { get: async () => null, set: async () => {} },
      send,
    );
    await api.verifyCode({ email: 'owner@example.com' }, '123456', 'pl');
    const preview = () =>
      readMessagePreview(
        api.notificationPreview('org', 'loc', 'days'),
        new AbortController().signal,
      );
    await expect(preview()).rejects.toBeInstanceOf(ApiError);
    await expect(preview()).resolves.toEqual(complete);
  },
);
