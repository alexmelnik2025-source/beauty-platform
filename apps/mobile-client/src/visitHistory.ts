import type { ClientApi } from './api';

type Answer = ReturnType<ClientApi['appointments']>;
const freshForMs = 30_000;
const recent = new WeakMap<
  ClientApi,
  { result: Answer; session: ClientApi['sessionId']; until: number }
>();

/** The past visits; the start screen and "My visits" share one answer for half a minute. */
export function pastVisits(api: ClientApi, fresh: boolean): Answer {
  const last = recent.get(api);
  if (!fresh && last && last.session === api.sessionId && last.until > Date.now())
    return last.result;
  const result = api.appointments('past');
  recent.set(api, { result, session: api.sessionId, until: Date.now() + freshForMs });
  void result.catch(() => {
    if (recent.get(api)?.result === result) recent.delete(api);
  });
  return result;
}
