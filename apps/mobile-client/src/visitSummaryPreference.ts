import { ApiError, type ClientApi } from './api';

// Only the latest save for this client may roll back the optimistic value.
const latestSave = new WeakMap<ClientApi, symbol>();

export async function saveSummaryPreference(
  api: ClientApi,
  previous: boolean,
  next: boolean,
  update: (value: boolean) => void,
) {
  const session = api.sessionId;
  const request = Symbol();
  latestSave.set(api, request);
  update(next);
  try {
    const person = await api.setReceiveVisitSummary(next);
    if (person?.receiveVisitSummary !== next) {
      throw new ApiError(502, 'Invalid visit summary preference');
    }
  } catch (error) {
    if (session === api.sessionId && latestSave.get(api) === request) update(previous);
    throw error;
  }
}
