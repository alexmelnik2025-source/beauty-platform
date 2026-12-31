import { readTimeout, screenRead } from './network';
import type {
  NewService,
  StaffList,
  ServiceCategoryList,
  ServiceChange,
  ServiceList,
  StaffPrices,
} from './api';

/**
 * "Usługi" in the business app (task 93): the price list by category, and the owner's quick
 * changes — price, duration, bookable online. No React Native here — tested in Vitest
 * (test/services.test.ts). The server checks the rights and the values again.
 */

export type Service = ServiceList[number];
export interface ServiceGroup {
  /** Task 255: the category's id; null = services without a category (shown last). */
  id: string | null;
  /** null = services without a category (shown last). */
  name: string | null;
  services: Service[];
}

// A missing position must not make two known positions compare as equal.
const position = (order: number) => (Number.isFinite(order) ? order : Number.MAX_SAFE_INTEGER);

/** The salon's order; equal ones keep the server's (older first), as on the booking page. */
const byOrder = (a: Service, b: Service) => position(a.sortOrder) - position(b.sortOrder);

// A partial response may omit a label. Keep unnamed rows after named ties.
function compareNames(a: string, b: string, locale?: string) {
  if (!a || !b) return Number(!a) - Number(!b);
  return a.localeCompare(b, locale);
}

/** Categories in the salon's order (as the server sorts them: place, then name). */
export const byCategoryOrder = (a: ServiceCategoryList[number], b: ServiceCategoryList[number]) =>
  position(a.sortOrder) - position(b.sortOrder) || compareNames(a.name, b.name, 'pl');

/** Categories in the salon's order; empty categories are left out. */
export function priceList(services: ServiceList, categories: ServiceCategoryList): ServiceGroup[] {
  const groups = categoryChoices(categories).map((category): ServiceGroup => ({
    id: category.id,
    name: category.name,
    services: [],
  }));
  const byId = new Map(groups.map((group) => [group.id, group]));
  const other: ServiceGroup = { id: null, name: null, services: [] };
  for (const service of services ?? []) {
    if (!service) continue;
    (byId.get(service.categoryId) ?? other).services.push(service);
  }
  groups.push(other);
  for (const group of groups) group.services.sort(byOrder);
  return groups.filter((group) => group.services.length > 0);
}

/** Keep the original positions for reorder actions when a search hides neighbours. */
export function visibleServiceGroups(
  groups: ServiceGroup[],
  query: string,
  activeOnly: boolean,
  pinnedIds: readonly (string | null | undefined)[],
) {
  const search = query.trim().toLocaleLowerCase();
  return groups.flatMap((group, groupIndex) => {
    const rows = group.services.flatMap((service, index) => {
      const matches =
        (!activeOnly || service.active) &&
        (!search || service.name?.toLocaleLowerCase().includes(search));
      return matches || pinnedIds.includes(service.id) ? [{ service, index }] : [];
    });
    return rows.length ? [{ group, groupIndex, rows }] : [];
  });
}

/**
 * Task 253: the whole order after moving one service a place up (-1) or down (+1) within its
 * category — the server takes every service of the salon once. null at the edge of the category.
 */
export function movedOrder(groups: ServiceGroup[], id: string, step: -1 | 1): string[] | null {
  const group = groups.find((g) => g.services.some((s) => s.id === id));
  if (!group) return null;
  const index = group.services.findIndex((s) => s.id === id);
  const target = index + step;
  if (target < 0 || target >= group.services.length) return null;
  return groups.flatMap((g) => {
    const ids = g.services.map((s) => s.id);
    if (g !== group) return ids;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    return ids;
  });
}

/**
 * Task 255: the order of every category after moving one a place up (-1) or down (+1) among
 * the ones on the screen — the server takes every category of the salon once (also the empty
 * ones the screen leaves out). null at the edge.
 */
export function movedCategoryOrder(
  categories: ServiceCategoryList,
  groups: ServiceGroup[],
  id: string,
  step: -1 | 1,
): string[] | null {
  const shown = groups.flatMap((g) => (g.id ? [g.id] : []));
  const index = shown.indexOf(id);
  const other = index < 0 ? undefined : shown[index + step];
  if (!other) return null;
  return categoryChoices(categories).map((c) => (c.id === id ? other : c.id === other ? id : c.id));
}

/** Why clients cannot book the service online, if they cannot. */
export function bookingProblem(service: Service): 'hidden' | 'nobody' | null {
  if (!service.active) return 'hidden';
  if (!service.staffIds?.length) return 'nobody';
  return null;
}

/** "1 h 20 min", "45 min", "2 h" — units from the dictionary. */
export function durationText(minutes: number, units: { h: string; min: string }): string {
  if (!Number.isFinite(minutes)) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} ${units.min}`;
  return m === 0 ? `${h} ${units.h}` : `${h} ${units.h} ${m} ${units.min}`;
}

const durationInput = (minutes: number) => (Number.isFinite(minutes) ? String(minutes) : '');

/** 9050 → "90,50", 9000 → "90" — for the price field. */
export function priceInput(hundredths: number): string {
  if (!Number.isFinite(hundredths)) return '';
  const whole = Math.floor(hundredths / 100);
  const cents = hundredths % 100;
  return cents === 0 ? String(whole) : `${whole},${String(cents).padStart(2, '0')}`;
}

/** "90", "90,5", "90.50", "1 200" → hundredths; null when it is not a price. */
export function parsePrice(text: string): number | null {
  const price = text.trim();
  if (!/^(?:\d{1,6}|\d{1,3}[ \u00a0\u202f]\d{3})(?:[.,]\d{1,2})?$/.test(price)) return null;
  const value = Math.round(Number(price.replace(/\s/g, '').replace(',', '.')) * 100);
  return value <= 10_000_000 ? value : null;
}

/** Minutes in 5-minute steps, 5 to 480 (as the server allows); null otherwise. */
export function parseDuration(text: string): number | null {
  const minutes = text.trim();
  if (!/^\d+$/.test(minutes)) return null;
  const value = Number(minutes);
  if (!Number.isInteger(value) || value < 5 || value > 480 || value % 5 !== 0) return null;
  return value;
}

export type ServiceProblem = 'price' | 'duration';

/** Task 317: the break after the service, 0–120 minutes in 5-minute steps; null otherwise. */
export function parseBuffer(text: string): number | null {
  const trimmed = text.trim();
  const value = trimmed === '' ? 0 : Number(trimmed);
  if (!Number.isInteger(value) || value < 0 || value > 120 || value % 5 !== 0) return null;
  return value;
}

/** Task 314: a name of 1–100 letters, trimmed; null otherwise. */
export function serviceName(text: string): string | null {
  const name = text.trim();
  return name.length === 0 || name.length > 100 ? null : name;
}

/** Task 314: the description, trimmed; empty = none (null); false when over 500 letters. */
export function serviceDescription(text: string): string | null | false {
  const description = text.trim();
  if (description.length > 500) return false;
  return description.length === 0 ? null : description;
}

/** Only what changed (and the version that was read); `null` change = nothing to save. */
export function serviceChange(
  service: Service,
  form: {
    price: string;
    duration: string;
    active: boolean;
    categoryId?: string | null;
    /** Task 314: undefined = the form does not change the name or the description. */
    name?: string;
    description?: string;
    /** Task 317: the break after it, and whether clients may add example photos. */
    buffer?: string;
    wishPhotos?: boolean;
  },
):
  | { ok: true; change: ServiceChange | null }
  | { ok: false; problem: ServiceProblem | 'name' | 'description' | 'buffer' } {
  const name = form.name === undefined ? undefined : serviceName(form.name);
  if (name === null) return { ok: false, problem: 'name' };
  const description =
    form.description === undefined ? undefined : serviceDescription(form.description);
  if (description === false) return { ok: false, problem: 'description' };
  const price = parsePrice(form.price);
  if (price === null) return { ok: false, problem: 'price' };
  const duration = parseDuration(form.duration);
  if (duration === null) return { ok: false, problem: 'duration' };
  const buffer =
    form.buffer === undefined || (!form.buffer.trim() && !Number.isFinite(service.bufferMinutes))
      ? undefined
      : parseBuffer(form.buffer);
  if (buffer === null) return { ok: false, problem: 'buffer' };
  const change: ServiceChange = { version: service.version };
  if (name !== undefined && name !== service.name) change.name = name;
  if (description !== undefined && description !== (service.description ?? null)) {
    change.description = description;
  }
  if (price !== service.priceGrosze) change.priceGrosze = price;
  if (duration !== service.durationMinutes) change.durationMinutes = duration;
  if (form.active !== service.active) change.active = form.active;
  if (buffer !== undefined && buffer !== service.bufferMinutes) change.bufferMinutes = buffer;
  if (form.wishPhotos !== undefined && form.wishPhotos !== service.wishPhotos) {
    change.wishPhotos = form.wishPhotos;
  }
  // Task 311: another category (undefined = the form does not change it).
  if (form.categoryId !== undefined && form.categoryId !== service.categoryId) {
    change.categoryId = form.categoryId;
  }
  return { ok: true, change: Object.keys(change).length > 1 ? change : null };
}

/** Task 310: what "Duplikuj" asks for — the rest is taken from the service being copied. */
export interface CopyForm {
  name: string;
  price: string;
  duration: string;
  active: boolean;
  /** Task 311: the copy's category; null = without a category. */
  categoryId: string | null;
}

/** "Strzyżenie (kopia)" from the dictionary's template, cut to the 100 letters the server takes. */
export function copyName(template: string, name: string): string {
  return template.replace('{name}', () => name).slice(0, 100);
}

/** The form of a copy, filled as the source (the owner checks it before "Zapisz"). */
export function copyForm(source: Service, template: string): CopyForm {
  return {
    name: source.name == null ? '' : copyName(template, source.name),
    price: priceInput(source.priceGrosze),
    duration: durationInput(source.durationMinutes),
    active: source.active,
    categoryId: source.categoryId,
  };
}

/**
 * Task 310: the new service — as the source (description, break, colour, example photos, who
 * performs it) with the name, price, duration, "bookable online" and category from the form.
 */
export function serviceCopy(
  source: Service,
  form: CopyForm,
): { ok: true; service: NewService } | { ok: false; problem: ServiceProblem | 'name' } {
  const name = serviceName(form.name);
  if (name === null) return { ok: false, problem: 'name' };
  const price = parsePrice(form.price);
  if (price === null) return { ok: false, problem: 'price' };
  const duration = parseDuration(form.duration);
  if (duration === null) return { ok: false, problem: 'duration' };
  return {
    ok: true,
    service: {
      name,
      description: source.description,
      durationMinutes: duration,
      bufferMinutes: source.bufferMinutes,
      priceGrosze: price,
      active: form.active,
      categoryId: form.categoryId,
      color: source.color,
      wishPhotos: source.wishPhotos,
      staffIds: [...(source.staffIds ?? [])],
    },
  };
}

// An absent rate is neither a zero price nor an override to delete on save.
function serviceRates(rates: StaffPrices, serviceId: string) {
  return {
    prices: (rates?.prices ?? []).filter(
      (p) => p?.serviceId === serviceId && p.staffId && Number.isFinite(p.priceGrosze),
    ),
    durations: (rates?.durations ?? []).filter(
      (d) => d?.serviceId === serviceId && d.staffId && Number.isFinite(d.durationMinutes),
    ),
  };
}

/**
 * Task 310: the specialists' own prices and durations of the source, for the copy — only of
 * the specialists who perform the copy (as the cabinet's "Duplikuj", task 251).
 */
export function copiedRates(
  rates: StaffPrices,
  sourceId: string,
  staffIds: string[],
): {
  prices: { staffId: string; priceGrosze: number }[];
  durations: { staffId: string; durationMinutes: number }[];
} {
  const performs = new Set(staffIds);
  const { prices, durations } = serviceRates(rates, sourceId);
  return {
    prices: prices
      .filter((p) => performs.has(p.staffId))
      .map((p) => ({ staffId: p.staffId, priceGrosze: p.priceGrosze })),
    durations: durations
      .filter((d) => performs.has(d.staffId))
      .map((d) => ({ staffId: d.staffId, durationMinutes: d.durationMinutes })),
  };
}

/**
 * Task 311: the categories to choose from, in the salon's order (also the empty ones — a new
 * category has no services yet).
 */
export function categoryChoices(categories: ServiceCategoryList): ServiceCategoryList {
  return (categories ?? []).filter(Boolean).sort(byCategoryOrder);
}

/** Task 311: the name of a new category, trimmed; null when it is not 1–60 letters. */
export function categoryName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed.length === 0 || trimmed.length > 60 ? null : trimmed;
}

/**
 * Task 312: who can be ticked for a service — specialists who take visits, in the salon's
 * order, and anyone inactive still linked to it (so they can be unticked).
 */
export function staffChoices(staff: StaffList, staffIds: string[]): StaffList {
  return (staff ?? [])
    .filter((m) => m && (m.active || staffIds?.includes(m.id)))
    .sort(
      (a, b) =>
        position(a.sortOrder) - position(b.sortOrder) || compareNames(a.displayName, b.displayName),
    );
}

/** Task 312: the new list when the specialist was changed; null = the same people. */
export function staffChange(service: Service, staffIds: string[]): string[] | null {
  const current = service.staffIds ?? [];
  const same = staffIds.length === current.length && staffIds.every((id) => current.includes(id));
  return same ? null : staffIds;
}

/** Task 312: one specialist ticked or unticked, keeping the order of the others. */
export function toggled(staffIds: string[], id: string): string[] {
  return staffIds.includes(id) ? staffIds.filter((s) => s !== id) : [...staffIds, id];
}

/** Task 313: what "Nowa usługa" asks for. */
export interface NewServiceForm extends CopyForm {
  /** Present while the owner is entering a new category. */
  newCategoryName?: string;
  description: string;
  staffIds: string[];
  /** Task 317: the break after it (minutes, as typed) and example photos when booking. */
  buffer: string;
  wishPhotos: boolean;
}

export function editServiceForm(
  service: Service,
  fields: Partial<NewServiceForm> = {},
): NewServiceForm {
  return {
    name: service.name ?? '',
    description: service.description ?? '',
    buffer: durationInput(service.bufferMinutes),
    wishPhotos: service.wishPhotos,
    price: priceInput(service.priceGrosze),
    duration: durationInput(service.durationMinutes),
    active: service.active,
    categoryId: service.categoryId,
    staffIds: service.staffIds ?? [],
    ...fields,
  };
}

/**
 * Task 313: an empty form — 30 minutes, online, in the first category of the price list, done
 * by every specialist who takes visits (the owner unticks who does not do it).
 */
export function newServiceForm(categories: ServiceCategoryList, staff: StaffList): NewServiceForm {
  return {
    name: '',
    description: '',
    price: '',
    duration: '30',
    active: true,
    categoryId: categoryChoices(categories)[0]?.id ?? null,
    staffIds: staffChoices(staff, []).map((m) => m.id),
    buffer: '0',
    wishPhotos: false,
  };
}

/** Task 313: the new service as the server takes it (no colour yet — that is in the cabinet). */
export function newService(
  form: NewServiceForm,
):
  | { ok: true; service: NewService }
  | { ok: false; problem: ServiceProblem | 'name' | 'description' | 'buffer' } {
  const name = serviceName(form.name);
  if (name === null) return { ok: false, problem: 'name' };
  const description = serviceDescription(form.description);
  if (description === false) return { ok: false, problem: 'description' };
  const price = parsePrice(form.price);
  if (price === null) return { ok: false, problem: 'price' };
  const duration = parseDuration(form.duration);
  if (duration === null) return { ok: false, problem: 'duration' };
  const buffer = parseBuffer(form.buffer);
  if (buffer === null) return { ok: false, problem: 'buffer' };
  return {
    ok: true,
    service: {
      name,
      description,
      durationMinutes: duration,
      bufferMinutes: buffer,
      priceGrosze: price,
      active: form.active,
      categoryId: form.categoryId,
      color: null,
      wishPhotos: form.wishPhotos,
      staffIds: [...form.staffIds],
    },
  };
}

/** Task 318: a specialist's own price and duration in "Zmień", as typed; empty = the service's. */
export type RatesForm = Record<string, { price: string; duration: string }>;

/** Task 318: the own prices and durations of one service, for the form. */
export function ratesForm(
  rates: StaffPrices,
  serviceId: string,
  overrides?: Record<string, Partial<RatesForm[string]>>,
): RatesForm {
  const form: RatesForm = {};
  const row = (staffId: string) => {
    const found = form[staffId] ?? { price: '', duration: '' };
    form[staffId] = found;
    return found;
  };
  const { prices, durations } = serviceRates(rates, serviceId);
  for (const p of prices) row(p.staffId).price = priceInput(p.priceGrosze);
  for (const d of durations) row(d.staffId).duration = String(d.durationMinutes);
  for (const [staffId, fields] of Object.entries(overrides ?? {}))
    Object.assign(row(staffId), fields);
  return form;
}

const sameRows = <T extends { staffId: string }>(a: T[], b: T[], key: (row: T) => number) =>
  a.length === b.length &&
  a.every((row) => b.some((other) => other.staffId === row.staffId && key(other) === key(row)));

/**
 * Task 318: the lists to send — only of the specialists who perform the service (the server
 * takes no one else); null = the same as now. A price or a duration equal to the service's is
 * not kept as an own one.
 */
export function ratesChange(
  rates: StaffPrices,
  service: { id: string; priceGrosze: number; durationMinutes: number },
  form: RatesForm,
  staffIds: string[],
):
  | {
      ok: true;
      prices: { staffId: string; priceGrosze: number }[] | null;
      durations: { staffId: string; durationMinutes: number }[] | null;
    }
  | { ok: false; problem: 'staffPrice' | 'staffDuration'; staffId: string } {
  const prices: { staffId: string; priceGrosze: number }[] = [];
  const durations: { staffId: string; durationMinutes: number }[] = [];
  for (const staffId of staffIds) {
    const row = form[staffId];
    if (!row) continue;
    if (row.price.trim() !== '') {
      const price = parsePrice(row.price);
      if (price === null) return { ok: false, problem: 'staffPrice', staffId };
      if (price !== service.priceGrosze) prices.push({ staffId, priceGrosze: price });
    }
    if (row.duration.trim() !== '') {
      const duration = parseDuration(row.duration);
      if (duration === null) return { ok: false, problem: 'staffDuration', staffId };
      if (duration !== service.durationMinutes)
        durations.push({ staffId, durationMinutes: duration });
    }
  }
  const { prices: nowPrices, durations: nowDurations } = serviceRates(rates, service.id);
  return {
    ok: true,
    prices: sameRows(prices, nowPrices, (r) => r.priceGrosze) ? null : prices,
    durations: sameRows(durations, nowDurations, (r) => r.durationMinutes) ? null : durations,
  };
}

// Compare only the fields submitted by this editor. Other fields may have changed concurrently.
export function serviceMatches(service: Service, change: ServiceChange) {
  return Object.entries(change).every(
    ([key, value]) => key === 'version' || service[key as keyof Service] === value,
  );
}

// A stalled transport may ignore abort. Keep the screen signal alive after timeout
// so BusinessNetwork can still retry it, but never replay a save from the banner.
async function boundedRead<T>(signal: AbortSignal, read: (signal: AbortSignal) => Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: () => void;
  const deadline = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => reject(readTimeout(signal)), 15_000);
  });
  try {
    return await Promise.race([read(signal), deadline]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel!);
  }
}

export async function checkServiceRead<T>(read: (signal: AbortSignal) => Promise<T>) {
  const request = new AbortController();
  try {
    return await boundedRead(request.signal, read);
  } finally {
    request.abort();
  }
}

export class PriceListReads {
  private requests = new Map<string, AbortController>();

  async load<T>(
    key: string,
    read: (signal: AbortSignal) => Promise<T>,
    retry: () => void,
    success: (value: T) => void,
    failure: (error: unknown) => void,
    done: () => void,
  ) {
    this.requests.get(key)?.abort();
    const request = screenRead(retry);
    this.requests.set(key, request);
    try {
      const value = await boundedRead(request.signal, read);
      if (!request.signal.aborted) success(value);
    } catch (error) {
      if (!request.signal.aborted) failure(error);
    } finally {
      if (!request.signal.aborted) done();
    }
  }

  clear() {
    this.requests.forEach((request) => request.abort());
    this.requests.clear();
  }
}

export function orderedRows<T extends { id: string; sortOrder: number }>(rows: T[], ids: string[]) {
  const positions = new Map(ids.map((id, index) => [id, index]));
  return rows.map((row) => ({ ...row, sortOrder: positions.get(row.id) ?? row.sortOrder }));
}

// Only the latest complete order matters while a PUT is in flight.
export async function saveOrder<T>(
  latest: () => string[],
  write: (ids: string[]) => Promise<T>,
  read: () => Promise<T>,
  idsOf: (rows: T) => string[],
) {
  for (;;) {
    const sent = latest();
    let rows: T;
    try {
      rows = await write(sent);
    } catch (error) {
      rows = await read();
      const actual = idsOf(rows);
      const wanted = latest();
      // Each expected ID must occur exactly once before retrying a queued move.
      const remaining = new Set(wanted);
      if (actual.length !== wanted.length || actual.some((id) => !remaining.delete(id)))
        throw error;
      if (actual.every((id, i) => id === wanted[i])) return rows;
      if (sent.every((id, i) => id === wanted[i])) throw error;
      continue;
    }
    const wanted = latest();
    if (sent.every((id, i) => id === wanted[i])) return rows;
  }
}
