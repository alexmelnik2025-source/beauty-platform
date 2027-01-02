import { ApiError, type ClientApi, type ClientAppointment, type Locale } from './api';
import { isNetworkError } from './errors';
import { parseInstant } from './format';
import { withNetworkTimeout } from './withNetworkTimeout';

/**
 * The signed-in client's upcoming visits, read once for the start screen and "My visits" and kept
 * on the phone for the times without internet. Only what the list and a visit's screen show is
 * kept: no session, photos, coupons' codes, wishes or notes. No React Native here — tested in
 * Vitest (test/visit-memory.test.ts).
 */
type Kept = Pick<
  ClientAppointment,
  | 'id'
  | 'status'
  | 'start'
  | 'end'
  | 'date'
  | 'time'
  | 'timezone'
  | 'currency'
  | 'discountGrosze'
  | 'reservedBonusGrosze'
  | 'paidBonusGrosze'
  | 'awaitingApproval'
  | 'changeableUntil'
  | 'canChange'
  | 'service'
  | 'staff'
  | 'salon'
>;
export type SavedVisit = Kept & {
  /** Products put aside, once the visit's screen has read them; undefined = not known. */
  productsGrosze?: number;
};

export type MemoryPerson = { id: string; locale: Locale };
type Copy = { v: number; person: MemoryPerson; readAt: number; visits: SavedVisit[] };

/** A copy of another format is ignored, never converted. */
const VERSION = 1;
/** The nearest ones: a few kilobytes on the phone. */
export const KEPT_VISITS = 10;
const FRESH_MS = 30_000;

/** Where the copy lives (visitCopyStore.ts on a phone). Reading never throws. */
export interface CopyStore {
  get(): Promise<string | null>;
  set(text: string): Promise<void>;
  clear(): Promise<void>;
}

export type VisitsSnapshot = {
  /** null = not known yet, or the server refused and only an unconfirmed copy was there. */
  visits: SavedVisit[] | null;
  /** When the server was last asked successfully. */
  readAt: number;
  /** The last request did not reach the server. */
  offline: boolean;
  /** The server has answered in this session; before that the visits are only the copy. */
  confirmed: boolean;
  /** Grows when the visits have to be read again. */
  version: number;
};

/** The request got no answer at all: an answer of the server is never "no internet". */
export function noConnection(error: unknown): boolean {
  return isNetworkError(error) && !(error instanceof ApiError);
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const amount = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : undefined);

/** Picks the kept fields; null for a visit without the essentials. */
function savedVisit(value: unknown): SavedVisit | null {
  const v = value as SavedVisit | null;
  if (!v || typeof v !== 'object' || !text(v.id) || v.status !== 'confirmed') return null;
  const { service, staff, salon } = v;
  if (!text(service?.name) || !staff || !text(salon?.name)) return null;
  if (![v.start, v.end].every((at) => Number.isFinite(parseInstant(at)))) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text(v.date)) || !/^\d{2}:\d{2}$/.test(text(v.time))) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: v.timezone || 'unknown' });
  } catch {
    return null;
  }
  return {
    id: v.id,
    status: v.status,
    start: v.start,
    end: v.end,
    date: v.date,
    time: v.time,
    timezone: v.timezone,
    currency: text(v.currency),
    discountGrosze: amount(v.discountGrosze) ?? 0,
    reservedBonusGrosze: amount(v.reservedBonusGrosze),
    paidBonusGrosze: amount(v.paidBonusGrosze),
    awaitingApproval: v.awaitingApproval === true,
    changeableUntil: text(v.changeableUntil),
    canChange: v.canChange === true,
    service: {
      id: text(service.id),
      name: service.name,
      durationMinutes: amount(service.durationMinutes) ?? 0,
      priceGrosze: service.priceGrosze,
    },
    staff: { id: text(staff.id), displayName: text(staff.displayName) },
    salon: {
      name: salon.name,
      slug: text(salon.slug),
      addressLine: text(salon.addressLine),
      city: text(salon.city),
      postalCode: text(salon.postalCode),
      state: text(salon.state) || null,
      phone: text(salon.phone) || null,
    },
    productsGrosze: amount(v.productsGrosze),
  };
}

/** Finished visits are dropped, the nearest comes first. */
function ahead(visits: SavedVisit[], now = Date.now()): SavedVisit[] {
  return visits
    .filter((visit) => parseInstant(visit.end) > now)
    .sort((a, b) => parseInstant(a.start) - parseInstant(b.start))
    .slice(0, KEPT_VISITS);
}

/** The nearest visit that has not ended; an ongoing one counts. */
export function nearestVisit(visits: SavedVisit[] | null, now = Date.now()): SavedVisit | null {
  return visits?.find((visit) => parseInstant(visit.end) > now) ?? null;
}

/** null for a damaged copy and for one of another format. */
export function parseCopy(raw: string | null): Copy | null {
  try {
    const copy = JSON.parse(raw ?? 'null') as Copy | null;
    if (copy?.v !== VERSION || !text(copy.person?.id) || !text(copy.person.locale)) return null;
    if (!Number.isFinite(copy.readAt) || copy.readAt <= 0 || !Array.isArray(copy.visits))
      return null;
    const visits = copy.visits.map(savedVisit);
    if (visits.includes(null)) return null;
    return {
      v: VERSION,
      person: { id: copy.person.id, locale: copy.person.locale },
      readAt: copy.readAt,
      visits: ahead(visits as SavedVisit[]),
    };
  } catch {
    return null;
  }
}

/** A saved visit for the list, which shows visits of the server: everything not kept is off. */
export function listedVisit(visit: SavedVisit): ClientAppointment {
  const { productsGrosze: _, ...kept } = visit;
  return {
    ...kept,
    wishes: { mood: null, drink: null, note: null },
    wishQuestions: { mood: false, drinks: [], note: false },
    canChangeWishes: false,
    bookAgain: null,
    coupons: [],
    canRate: false,
  };
}

export type VisitMemory = ReturnType<typeof createVisitMemory>;

export const NO_VISITS: VisitsSnapshot = {
  visits: null,
  readAt: 0,
  offline: false,
  confirmed: false,
  version: 0,
};

export function createVisitMemory(api: ClientApi, store: CopyStore) {
  const listeners = new Set<() => void>();
  let state = NO_VISITS;
  let owner: MemoryPerson | null = null;
  /** Answers asked for before a change or a sign-out are not written over it. */
  let epoch = 0;
  let reading: Promise<Awaited<ReturnType<ClientApi['appointments']>>> | null = null;
  let stale = true;
  /** The last answer as it came, for whoever needs it again at once. */
  let last: ReturnType<ClientApi['appointments']> | null = null;
  let loaded: Promise<Copy | null> | null = null;

  function update(next: Partial<VisitsSnapshot>) {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  }

  function persist() {
    if (!owner || !state.confirmed || !state.visits) return;
    const copy: Copy = { v: VERSION, person: owner, readAt: state.readAt, visits: state.visits };
    void store.set(JSON.stringify(copy));
  }

  const load = () => (loaded ??= store.get().then(parseCopy));

  function forget() {
    epoch++;
    owner = null;
    reading = null;
    stale = true;
    last = null;
    loaded = Promise.resolve(null);
    update({ ...NO_VISITS, version: state.version + 1 });
    return store.clear();
  }

  function failed(error: unknown) {
    if (!owner) return;
    if (noConnection(error)) update({ offline: true });
    // A gateway that is down for a moment does not take away what is already on the screen.
    else if (state.offline && isNetworkError(error)) return;
    else update({ offline: false, ...(!state.confirmed && { visits: null }) });
  }

  const isStale = () => stale || Date.now() - state.readAt > FRESH_MS;

  /** Asks the server; every successful answer replaces the copy. */
  function read() {
    if (reading) return reading;
    const version = epoch;
    const session = api.sessionId;
    const current = () => version === epoch && session === api.sessionId;
    const request = withNetworkTimeout(api.appointments('upcoming')).then(
      (answer) => {
        if (!current()) return answer;
        reading = null;
        if (!owner || !Array.isArray(answer?.items)) return answer;
        const products = new Map(state.visits?.map((v) => [v.id, v.productsGrosze]));
        const visits = answer.items
          .map(savedVisit)
          .filter((visit) => visit !== null)
          .map((visit) => ({ ...visit, productsGrosze: products.get(visit.id) }));
        stale = false;
        last = Promise.resolve(answer);
        update({ visits: ahead(visits), readAt: Date.now(), offline: false, confirmed: true });
        persist();
        return answer;
      },
      (error: unknown) => {
        if (current()) {
          reading = null;
          failed(error);
        }
        throw error;
      },
    );
    reading = request;
    return request;
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => state,
    /** Reads the phone's copy early, while the session is being checked. */
    load,

    /** The server confirmed who is signed in. Another person's copy is erased. */
    async own(person: MemoryPerson) {
      if (!person.id) return;
      if (owner && owner.id !== person.id) void forget();
      const before = owner;
      owner = { id: person.id, locale: person.locale };
      if (before?.id === person.id) return;
      const version = epoch;
      const copy = await load();
      if (version !== epoch || state.confirmed) return;
      if (copy && copy.person.id !== person.id) void store.clear();
      else if (copy && !state.visits) update({ visits: copy.visits, readAt: copy.readAt });
    },

    /** The session could not be checked without internet: whose copy to show, if there is one. */
    async openOffline(): Promise<MemoryPerson | null> {
      const version = epoch;
      const copy = await load();
      if (version !== epoch) return null;
      if (owner && state.visits) return owner;
      if (!copy || (owner && owner.id !== copy.person.id)) return null;
      owner = copy.person;
      update({ visits: copy.visits, readAt: copy.readAt, offline: true });
      return owner;
    },

    read,
    /** The answer of a moment ago, or a new one. */
    latest: () => (last && !isStale() && !state.offline ? last : read()),
    isStale,
    failed,

    /** A visit was booked, moved or cancelled here: shown at once, and read again. */
    changed(visit?: ClientAppointment) {
      epoch++;
      reading = null;
      stale = true;
      let { visits } = state;
      if (visit && visits) {
        const before = visits.find((v) => v.id === visit.id);
        const next = savedVisit({ ...visit, productsGrosze: before?.productsGrosze });
        visits = ahead([...visits.filter((v) => v.id !== visit.id), ...(next ? [next] : [])]);
      }
      update({ visits, version: state.version + 1 });
      if (visit) persist();
    },

    /** What the products put aside for a visit cost, as its screen has just read it. */
    products(id: string, grosze: number) {
      const { visits } = state;
      if (!visits?.some((v) => v.id === id && v.productsGrosze !== grosze)) return;
      update({
        visits: visits.map((v) => (v.id === id ? { ...v, productsGrosze: grosze } : v)),
      });
      persist();
    },

    /** Products were added or taken back elsewhere: the sums have to be read again. */
    productsChanged() {
      if (!state.visits?.some((v) => v.productsGrosze !== undefined)) return;
      update({ visits: state.visits.map((v) => ({ ...v, productsGrosze: undefined })) });
      persist();
    },

    /** Signed out, the session ended, the account is gone. */
    forget,
  };
}

const memories = new WeakMap<object, VisitMemory>();

/** The screens find the app's memory by its API client; without one they only ask the server. */
export function attachVisitMemory(api: ClientApi, store: CopyStore): VisitMemory {
  const memory = createVisitMemory(api, store);
  memories.set(api, memory);
  return memory;
}

export const visitMemory = (api: ClientApi): VisitMemory | undefined => memories.get(api);
