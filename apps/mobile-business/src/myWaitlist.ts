import type { MyWaitlist } from './api';

/** «Ждут места ко мне»: clients waiting for the signed-in specialist. */

export type WaitingClient = MyWaitlist['items'][number];

/** The free starts inside the hours the client asked for; the whole visit must fit. */
export function timesForClient<T extends { time: string }>(
  times: T[],
  client: Pick<WaitingClient, 'windowFrom' | 'windowTo'>,
  durationMinutes: number,
): T[] {
  if (!Array.isArray(times) || !client) return [];
  const { windowFrom, windowTo } = client;
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) return [];
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  // A repeated local hour can represent two different starts on a clock change.
  const seen = new Set<number | string>();
  const validTimes = times.filter((slot) => {
    if (typeof slot?.time !== 'string' || !clock.test(slot.time)) return false;
    const start = 'start' in slot ? slot.start : undefined;
    const instant = typeof start === 'string' ? Date.parse(start) : NaN;
    const key = Number.isFinite(instant) ? instant : slot.time;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (windowFrom == null && windowTo == null) return validTimes;
  if (
    typeof windowFrom !== 'string' ||
    typeof windowTo !== 'string' ||
    !clock.test(windowFrom) ||
    (windowTo !== '24:00' && !clock.test(windowTo))
  )
    return [];
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const from = minutes(windowFrom);
  const to = minutes(windowTo);
  return validTimes.filter(
    ({ time }) => minutes(time) >= from && minutes(time) + durationMinutes <= to,
  );
}

/** Whether the specialist can take the client now. */
export const canTake = (client: Pick<WaitingClient, 'status' | 'needsPhone'>) =>
  (client?.status === 'waiting' || client?.status === 'notified') && client.needsPhone === false;
