/**
 * The server decides by its own clock whether a visit has started. A phone with a wrong clock
 * would offer what the server then refuses, so the app counts from the time of the server.
 */
let offset = 0;

/** Answers carry whole seconds and travel for a while: a smaller difference is not an error. */
const TOLERANCE = 60_000;
/** A phone that slept while waiting gets an answer with an old time. */
const MAX_WAIT = 15_000;

export function serverNow(): number {
  return Date.now() + offset;
}

/**
 * Reads the time of a fresh answer. Never pass an answer that could come from a cache. Phones only:
 * a browser hides this header from another address, so there the time would depend on the setup.
 */
export function readServerClock(response: Response, sentAt: number) {
  if (typeof document !== 'undefined') return;
  const now = Date.now();
  const time = Date.parse(response.headers?.get('date') ?? '');
  if (!Number.isFinite(time) || now < sentAt || now - sentAt > MAX_WAIT) return;
  const difference = time - now;
  offset = Math.abs(difference) > TOLERANCE ? difference : 0;
}

export function forgetServerClock() {
  offset = 0;
}
