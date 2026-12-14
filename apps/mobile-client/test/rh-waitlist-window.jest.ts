import { expect, it } from '@jest/globals';
import { ClientApi } from '../src/api';

it.each([{}, { windowFrom: '23:30', windowTo: '24:00' }])(
  'sends the signed-in waitlist choice in salon time (%j)',
  async (window) => {
    const body = {
      name: 'Anna',
      date: '2026-12-15',
      serviceId: 'cut',
      locale: 'pl' as const,
      ...window,
    };
    let sent: unknown;
    const api = new ClientApi(
      'https://api.test',
      { get: async () => 'session', set: async () => {} },
      async (url, init) => {
        if (init?.method === 'GET') return Response.json({ locale: 'pl' });
        expect(url).toBe('https://api.test/v1/client/waitlist/locations/studio');
        sent = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify({ date: body.date, status: 'waiting', alreadyWaiting: false }),
        );
      },
    );
    await api.restore();
    await api.joinWaitlist('studio', body);
    expect(sent).toEqual({ ...body, acceptTerms: true });
  },
);
