import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { BusinessApi } from '../src/api';
import { nextFullHour } from '../src/blocks';
import { nowMinute } from '../src/CalendarNowLine';
import { todayIn, visitActions } from '../src/day';
import { mayMoveOrCancel } from '../src/newVisit';
import { visitPrimaryAction } from '../src/screens/visitPrimaryAction';
import { forgetServerClock } from '../src/serverClock';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

const MINUTE = 60_000;
const server = Date.parse('2026-12-31T12:00:00Z');
const at = (minutes: number) => new Date(server + minutes * MINUTE).toISOString();
const visit = (minutes: number) => ({
  status: 'confirmed' as const,
  paidAt: null,
  start: at(minutes),
  end: at(minutes + 60),
  priceGrosze: 5000,
  awaitingApproval: false,
});

/** One answer of the server; `took` is how long the phone waited for it. */
async function answer(headers: Record<string, string>, { took = 0, method = 'POST' } = {}) {
  const store = { get: async () => 'refresh', set: async () => {} };
  const api = new BusinessApi('', store, async (_, init) => {
    jest.setSystemTime(Date.now() + took);
    // Reading first renews the session with a fresh answer.
    const fresh = init?.method !== method;
    return new Response(
      JSON.stringify({ accessToken: 'a', refreshToken: 'b', organizations: [] }),
      { headers: fresh ? {} : headers },
    );
  });
  if (method === 'GET') await api.me();
  else await api.requestCode({ email: 'a@b.pl' }, 'pl');
}
const date = (time = server) => ({ date: new Date(time).toUTCString() });

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'setImmediate', 'queueMicrotask', 'nextTick'] });
});
afterEach(() => {
  forgetServerClock();
  jest.useRealTimers();
});

it('offers payment by the time of the server on a phone that is 15 minutes fast', async () => {
  jest.setSystemTime(server + 15 * MINUTE);
  await answer(date());
  // The server would refuse this with NOT_STARTED.
  expect(visitPrimaryAction(visit(10), true)).toBe('upcoming');
  expect(visitActions(visit(10), true).came).toBe(false);
  expect(mayMoveOrCancel(visit(10), true)).toBe(true);
  expect(visitPrimaryAction(visit(-1), true)).toBe('payment');
  expect(nowMinute('2026-12-31', 'Europe/Warsaw')).toBe(13 * 60);
});

it('does not hold the payment back on a phone that is 15 minutes slow', async () => {
  jest.setSystemTime(server - 15 * MINUTE);
  await answer(date());
  expect(visitPrimaryAction(visit(-5), true)).toBe('payment');
});

it('opens the day of the salon, not of the wrong phone', async () => {
  const evening = Date.parse('2026-12-31T22:50:00Z');
  jest.setSystemTime(evening + 20 * MINUTE);
  await answer(date(evening));
  expect(todayIn('Europe/Warsaw')).toBe('2026-12-31');
  expect(nextFullHour('Europe/Warsaw')).toBe('23:00');
});

it('ignores small differences, late, cached and incomplete answers', async () => {
  jest.setSystemTime(server + 40_000);
  await answer(date());
  expect(visitPrimaryAction(visit(0.5), true)).toBe('payment');
  // The phone slept while waiting: the time in the answer is old.
  jest.setSystemTime(server);
  await answer(date(), { took: 60 * MINUTE });
  expect(visitPrimaryAction(visit(30), true)).toBe('payment');
  jest.setSystemTime(server);
  await answer(date(server - 60 * MINUTE), { method: 'GET' });
  await answer({});
  await answer({ date: 'yesterday' });
  expect(visitPrimaryAction(visit(-1), true)).toBe('payment');
});
