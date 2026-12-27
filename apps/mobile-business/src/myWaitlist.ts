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
  if (!windowFrom || !windowTo) return times;
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  return times.filter(
    ({ time }) =>
      minutes(time) >= minutes(windowFrom) && minutes(time) + durationMinutes <= minutes(windowTo),
  );
}

/** Whether the specialist can take the client now. */
export const canTake = (client: Pick<WaitingClient, 'status' | 'needsPhone'>) =>
  (client.status === 'waiting' || client.status === 'notified') && !client.needsPhone;
