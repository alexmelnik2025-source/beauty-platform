import { errorText } from './errors';
import { ApiError, type CancellationGuard, type GuardedClients } from './api';
import { formatPrice, type DayLocale } from './day';
import { fill, type Dictionary } from './i18n';

/**
 * "Ochrona przed odwołaniami" in the business app (task 207; in the cabinet — task 161): the
 * owner or a manager sees the salon's rules, switches the protection on or off and lifts a
 * client's mark. Task 349: the rules themselves and "what then" are changed here too. No React
 * Native here — tested in Vitest (test/guard.test.ts).
 */

export type MarkedClient = GuardedClients['items'][number];
const DEFAULT_WINDOW_HOURS = 30 * 24; // Same default as the cancellation guard service.

/** Managers and owners always have settings access. Staff need the section grant. */
export function mayManageGuard(
  role: 'owner' | 'manager' | 'staff',
  manageSettings = false,
): boolean {
  return role === 'owner' || role === 'manager' || (role === 'staff' && manageSettings === true);
}

/** Switching on needs at least one rule (the server refuses it otherwise). */
export function hasRule(settings: CancellationGuard): boolean {
  if (!settings) return false;
  return (
    settings.maxChanges != null || settings.lateCancelMinutes != null || settings.maxNoShows != null
  );
}

/** The settings as they are, only switched on or off. */
export function guardToSave(settings: CancellationGuard, enabled: boolean): CancellationGuard {
  return { ...settings, enabled };
}

/** One line per rule that is set: "3 odwołania lub przeniesienia w ciągu 30 dni"… */
export function ruleLines(settings: CancellationGuard, t: Dictionary): string[] {
  const g = t.guard;
  const lines: string[] = [];
  if (settings.maxChanges != null) {
    const windowHours = settings.windowHours ?? DEFAULT_WINDOW_HOURS;
    const days = windowHours % 24 === 0;
    lines.push(
      fill(days ? g.ruleChangesDays : g.ruleChangesHours, {
        n: String(settings.maxChanges),
        period: String(days ? windowHours / 24 : windowHours),
      }),
    );
  }
  if (settings.lateCancelMinutes != null) {
    lines.push(fill(g.ruleLate, { min: String(settings.lateCancelMinutes) }));
  }
  if (settings.maxNoShows != null) {
    lines.push(fill(g.ruleNoShows, { n: String(settings.maxNoShows) }));
  }
  return lines;
}

/** "Co wtedy: Tylko telefonicznie". */
export function actionLine(action: CancellationGuard['action'], t: Dictionary): string {
  return fill(t.guard.then, { action: t.guard.actions[action] });
}

/** Why the client is marked: "nieobecności: 2 · Nieodbyte wizyty: 180,00 zł". */
export function clientReasons(
  client: MarkedClient,
  currency: string,
  t: Dictionary,
  locale: DayLocale,
): string {
  const c = t.clients.guard;
  const parts: string[] = [];
  if (client.rule === 'approval' || client.rule === 'phone_only' || client.rule === 'prepay') {
    parts.push(c.rules[client.rule]);
  }
  if (client.reasons.includes('changes')) {
    parts.push(fill(c.reasonChanges, { n: String(client.changes) }));
  }
  if (client.reasons.includes('late_cancel')) {
    parts.push(fill(c.reasonLate, { n: String(client.lateCancellations) }));
  }
  if (client.reasons.includes('no_shows')) {
    parts.push(fill(c.reasonNoShows, { n: String(client.noShows) }));
  }
  if (client.noShowAmountGrosze > 0) {
    parts.push(fill(c.owes, { sum: formatPrice(client.noShowAmountGrosze, currency, locale) }));
  }
  return parts.join(' · ');
}

export const GUARD_ACTIONS: CancellationGuard['action'][] = ['approval', 'phone_only', 'prepay'];

/** Task 349: "Zmień zasady" — every rule keeps its number even while it is switched off. */
export interface GuardForm {
  changesOn: boolean;
  changes: string;
  windowDays: string;
  lateOn: boolean;
  lateMinutes: string;
  noShowsOn: boolean;
  noShows: string;
  action: CancellationGuard['action'];
}

/** The form of the saved settings (the cabinet's defaults for rules never set). */
export function guardForm(settings: CancellationGuard): GuardForm {
  return {
    changesOn: settings.maxChanges != null,
    changes: String(settings.maxChanges ?? 3),
    windowDays: String(
      Math.max(1, Math.round((settings.windowHours ?? DEFAULT_WINDOW_HOURS) / 24)),
    ),
    lateOn: settings.lateCancelMinutes != null,
    lateMinutes: String(settings.lateCancelMinutes ?? 120),
    noShowsOn: settings.maxNoShows != null,
    noShows: String(settings.maxNoShows ?? 2),
    action: settings.action,
  };
}

/** A whole number in [min, max] as typed, or null. */
function whole(value: string, min: number, max: number): number | null {
  const v = value.trim();
  if (!/^\d{1,6}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}

export type GuardProblem = 'changes' | 'windowDays' | 'lateMinutes' | 'noShows' | 'needRule';

const ruleFields = new Map<string, GuardProblem>([
  ['maxChanges', 'changes'],
  ['windowHours', 'windowDays'],
  ['lateCancelMinutes', 'lateMinutes'],
  ['maxNoShows', 'noShows'],
]);

export function guardFieldProblems(details: readonly { path: string }[]): GuardProblem[] {
  const fields = new Set<GuardProblem>();
  for (const { path } of details) {
    const field = ruleFields.get(path);
    if (field) fields.add(field);
  }
  return [...fields];
}

/**
 * Checks the form (the server's limits) and returns the whole settings for `PUT`. A period typed
 * as the same number of days keeps a period the cabinet saved in hours (e.g. 36 h).
 */
export function guardRulesToSave(
  settings: CancellationGuard,
  form: GuardForm,
): { ok: true; save: CancellationGuard } | { ok: false; problem: GuardProblem } {
  let maxChanges: number | null = null;
  let windowHours = settings.windowHours ?? DEFAULT_WINDOW_HOURS;
  if (form.changesOn) {
    maxChanges = whole(form.changes, 1, 50);
    if (maxChanges === null) return { ok: false, problem: 'changes' };
    const days = whole(form.windowDays, 1, 365);
    if (days === null) return { ok: false, problem: 'windowDays' };
    if (days !== Math.max(1, Math.round(windowHours / 24))) windowHours = days * 24;
  }
  let lateCancelMinutes: number | null = null;
  if (form.lateOn) {
    lateCancelMinutes = whole(form.lateMinutes, 1, 60 * 24 * 7);
    if (lateCancelMinutes === null) return { ok: false, problem: 'lateMinutes' };
  }
  let maxNoShows: number | null = null;
  if (form.noShowsOn) {
    maxNoShows = whole(form.noShows, 1, 20);
    if (maxNoShows === null) return { ok: false, problem: 'noShows' };
  }
  const save: CancellationGuard = {
    ...settings,
    maxChanges,
    windowHours,
    lateCancelMinutes,
    maxNoShows,
    action: form.action,
  };
  if (save.enabled && !hasRule(save)) return { ok: false, problem: 'needRule' };
  return { ok: true, save };
}

// A dropped response, an unreadable 2xx body or a server failure can follow a committed write.
export function unconfirmedWrite(error: unknown) {
  return (
    !(error instanceof ApiError) ||
    error.status < 400 ||
    error.status === 408 ||
    error.status >= 500
  );
}

/** One action the server may have done already, and the Idempotency-Key it was sent with. */
export interface PendingRequest {
  request: string;
  key: string;
}

/** The key of the unfinished request when it is sent again as it was, otherwise a new one. */
export function pendingRequest(
  previous: PendingRequest | null | undefined,
  prefix: string,
  content: unknown,
): PendingRequest {
  const request = JSON.stringify(content);
  if (previous?.request === request) return previous;
  const random = () => Math.random().toString(36).slice(2);
  return { request, key: `${prefix}-${Date.now().toString(36)}-${random()}-${random()}` };
}

// OfflineBanner already announces the first sentence. Keep the retry instruction at the action.
export function writeErrorText(error: unknown, t: Dictionary) {
  return errorText(error, t) || t.error.network.replace(/^[^.]+\.\s+/, '');
}

export function alreadyReleased(list: GuardedClients, id: string, previous: string | null) {
  const client = list.items.find((item) => item.customerId === id);
  if (!client) return true;
  if (!client.releasedAt) return false;
  const released = Date.parse(client.releasedAt);
  return Number.isFinite(released) && (previous === null || released > Date.parse(previous));
}
