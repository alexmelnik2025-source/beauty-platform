import type { ClientApi } from './api';

export async function saveSummaryPreference(
  api: ClientApi,
  previous: boolean,
  next: boolean,
  update: (value: boolean) => void,
) {
  update(next);
  try {
    await api.setReceiveVisitSummary(next);
  } catch (error) {
    update(previous);
    throw error;
  }
}
