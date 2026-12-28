import type { MyWaitlist } from './api';

/** «Ждут места ко мне»: clients waiting for the signed-in specialist. */

export type WaitingClient = MyWaitlist['items'][number];

/** The free starts inside the hours the client asked for; the whole visit must fit. */
export function timesForClient<T extends { time: string }>(
  times: T[],
  client: Pick<WaitingClient, 'windowFrom' | 'windowTo'>,
  durationMinutes: number,
): T[] {
  const { windowFrom, windowTo } = client;
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) return [];
  if (windowFrom == null && windowTo == null) return times;
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (
    !windowFrom ||
    !windowTo ||
    !clock.test(windowFrom) ||
    (windowTo !== '24:00' && !clock.test(windowTo))
  )
    return [];
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const from = minutes(windowFrom);
  const to = minutes(windowTo);
  return times.filter(({ time }) => minutes(time) >= from && minutes(time) + durationMinutes <= to);
}

/** Whether the specialist can take the client now. */
export const canTake = (client: Pick<WaitingClient, 'status' | 'needsPhone'>) =>
  (client.status === 'waiting' || client.status === 'notified') && client.needsPhone === false;
