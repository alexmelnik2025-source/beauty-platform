import { dateFormatter } from './dateFormatter';
import { readTimeout, screenRead } from './network';
import { moneyLocale } from './money';
import type { CustomerDetail, CustomerList, LoyaltyAccount, PermissionCatalog } from './api';
import type { DayLocale } from './day';

/** Client list and client card of the business app — plain functions, tested with Vitest. */

const INTL_LOCALE = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
  lt: 'lt-LT',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
} as const;

export function clientInitials(name: string | null | undefined): string {
  if (typeof name !== 'string') return '';
  const words = name
    .normalize('NFC')
    .trim()
    .split(/\s+/u)
    .flatMap((word) => word.match(/\p{L}/u)?.[0] ?? []);
  const initials = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return initials.join('').toLocaleUpperCase();
}

export function clientSearchText(input: string): string {
  const text = input.trim().normalize('NFC');
  // Pasted phone numbers can contain typographic hyphens or dashes.
  const compact = text.replace(/[\s()\u2010-\u2014-]/g, '');
  return /^\+?\d+$/.test(compact) ? compact : text;
}

export function appendClients(current: CustomerList, page: CustomerList): CustomerList {
  const positions = new Map(current.map((client, index) => [client.id, index]));
  const result = [...current];
  for (const client of page) {
    const index = positions.get(client.id);
    if (index !== undefined) {
      const previous = result[index]!;
      // An unversioned row can still hide fields, but cannot supersede a known version.
      if (
        Number.isFinite(client.version) &&
        (!Number.isFinite(previous.version) || client.version > previous.version)
      )
        result[index] = client;
      else if (!Number.isFinite(client.version) || client.version === previous.version) {
        // Permissions may change without a card edit. Keep redactions across overlapping pages.
        const hidden = (['phone', 'email', 'birthday', 'note', 'tags'] as const).filter(
          (key) => client[key] == null && previous[key] != null,
        );
        if (hidden.length) {
          const updated = { ...previous };
          for (const key of hidden) updated[key] = null;
          result[index] = updated;
        }
      }
      continue;
    }
    positions.set(client.id, result.length);
    result.push(client);
  }
  return result;
}

/**
 * May this person change a client's note and tags? Owners and managers may;
 * a specialist needs both "sees notes" and "edits notes" (the server checks the same).
 */
export function canEditNotes(me: PermissionCatalog['me']): boolean {
  if (me?.role === 'owner' || me?.role === 'manager') return true;
  return (
    me?.role === 'staff' &&
    me.permissions?.viewClientNotes === true &&
    me.permissions?.editClientNotes === true
  );
}

/** "vip, stały klient , vip" → ['vip', 'stały klient']: up to 10 tags of up to 30 characters. */
export function parseTags(input: string): string[] {
  const tags = input
    .split(',')
    // The API counts UTF-16 units. Drop a surrogate left at the cut so the tag stays readable.
    .map((tag) =>
      tag
        .trim()
        .slice(0, 30)
        .replace(/[\uD800-\uDBFF]$/u, ''),
    )
    .filter((tag) => tag.length > 0);
  return [...new Set(tags)].slice(0, 10);
}

/**
 * Task 226: the salon's labels the client does not have yet, to add with one tap — so the same
 * label is not typed in two ways ("broda" / "Broda"). In the order given (most used first).
 */
export function suggestTags(input: string, known: string[], max = 8): string[] {
  const current = parseTags(input);
  if (current.length >= 10) return [];
  const seen = new Set(current.map((tag) => tag.toLocaleLowerCase()));
  const suggestions: string[] = [];
  for (const tag of known) {
    if (typeof tag !== 'string') continue;
    const label = tag.trim();
    const key = label.toLocaleLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    suggestions.push(label);
  }
  return suggestions.slice(0, Math.max(0, max));
}

/** "vip" + "broda" → "vip, broda" (the field stays as the person typed it otherwise). */
export function addTag(input: string, tag: string): string {
  const current = parseTags(input);
  if (current.length >= 10) return input;
  return [...current, tag].join(', ');
}

export type ClientVisit = CustomerDetail['visits'][number];

/** Visits of the card in this salon: upcoming first (soonest first), then past (newest first). */
export function splitVisits(
  visits: ClientVisit[],
  locationId: string,
  now = new Date(),
): { upcoming: ClientVisit[]; past: ClientVisit[] } {
  const upcoming: ClientVisit[] = [];
  const past: ClientVisit[] = [];
  const cutoff = now.getTime();
  for (const visit of visits) {
    if (visit.locationId !== locationId) continue;
    if (visit.status === 'confirmed' && Date.parse(visit.start) >= cutoff) upcoming.push(visit);
    else past.push(visit);
  }
  upcoming.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  past.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  return { upcoming, past };
}

/** How many visits the client completed in this salon (shown as "visits: 7"). */
export function completedCount(visits: ClientVisit[], locationId: string): number {
  return visits.filter((v) => v.locationId === locationId && v.status === 'completed').length;
}

/** "12.11.2026, 14:30" in the salon's time zone. */
export function visitWhen(iso: string, timeZone: string, locale: DayLocale): string {
  const instant = Date.parse(iso);
  if (!Number.isFinite(instant)) return '—';
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(instant));
}

export type ClientCoupon = LoyaltyAccount['coupons'][number];

/**
 * The bonus part of the card: null when the client has nothing in the program yet
 * (no stamps or points ever, no coupons, the salon has no tiers).
 */
export function bonusSummary(
  account: LoyaltyAccount,
  now = new Date(),
): {
  mode: LoyaltyAccount['mode'];
  balance: number;
  tier: string | null;
  coupons: ClientCoupon[];
} | null {
  const coupons = account.coupons.filter(
    (c) =>
      c.status === 'active' && (c.expiresAt === null || Date.parse(c.expiresAt) > now.getTime()),
  );
  const tier = account.tier?.current
    ? `${account.tier.current.name}${account.tier.current.discountPercent > 0 ? ` · −${account.tier.current.discountPercent}%` : ''}`
    : null;
  if (account.lifetimeEarned === 0 && account.balance === 0 && coupons.length === 0 && !tier) {
    return null;
  }
  return { mode: account.mode, balance: account.balance, tier, coupons };
}

const clientDate = dateFormatter({ day: '2-digit', month: '2-digit', year: 'numeric' });
const salonMonthDay = dateFormatter({ month: '2-digit', day: '2-digit' });
const birthdayDate = dateFormatter({ day: 'numeric', month: 'long' });

/** "do 31.12.2026" — the last day of a coupon, in the salon's time zone. */
export function dateIn(iso: string, timeZone: string, locale: DayLocale): string {
  const instant = Date.parse(iso);
  if (!Number.isFinite(instant)) return '—';
  return clientDate(INTL_LOCALE[locale], timeZone).format(new Date(instant));
}

/**
 * Task 240: "MM-DD" (no year) → "15 marca", or "dziś" when it is today in the salon's time zone.
 */
export function birthdayText(
  birthday: string,
  locale: DayLocale,
  todayWord: string,
  timeZone: string,
  now = new Date(),
): string {
  const [month, day] = typeof birthday === 'string' ? birthday.split('-') : [];
  if (!day || !month || parseBirthday(day, month) !== birthday) return '—';
  const today = salonMonthDay('en-CA', timeZone).format(now);
  if (birthday === today) return todayWord;
  return birthdayDate(INTL_LOCALE[locale], 'UTC').format(
    new Date(Date.UTC(2000, Number(month) - 1, Number(day))),
  );
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Task 241: day and month typed in the card → "MM-DD"; both empty → null (remove);
 * anything else (one of them empty, 31.02, letters) → undefined (refuse).
 */
export function parseBirthday(day: string, month: string): string | null | undefined {
  const d = day.trim();
  const m = month.trim();
  if (!d && !m) return null;
  if (!/^\d{1,2}$/.test(d) || !/^\d{1,2}$/.test(m)) return undefined;
  const dn = Number(d);
  const mn = Number(m);
  if (mn < 1 || mn > 12 || dn < 1 || dn > DAYS_IN_MONTH[mn - 1]!) return undefined;
  return `${String(mn).padStart(2, '0')}-${String(dn).padStart(2, '0')}`;
}

/**
 * Task 425: "Kupione produkty" — the total the client spent on products ("150,00 zł + 20,00 €")
 * and how many pieces they bought, from the server's per-currency totals.
 */
export function productsTotal(
  products: CustomerDetail['products'],
  locale: DayLocale,
): { amount: string; pieces: number } {
  return {
    amount: products.totals
      .map((p) =>
        new Intl.NumberFormat(moneyLocale(p.currency, INTL_LOCALE[locale]), {
          style: 'currency',
          currency: p.currency,
        }).format(p.amountGrosze / 100),
      )
      .join(' + '),
    pieces: products.totals.reduce((sum, p) => sum + p.quantity, 0),
  };
}

// One independent read per slot. Keep the timed-out signal alive for the
// banner until retry, replacement or navigation cancels it.
export class ClientRead {
  private current?: AbortController;
  private pending = false;

  cancel = () => {
    this.current?.abort();
  };

  async request<T>(read: (signal: AbortSignal) => Promise<T>, retry: () => void): Promise<T> {
    // A superseded search may still finish. Ignore its result and stop it
    // at its original deadline. A failed request loses its retry immediately.
    if (!this.pending) this.cancel();
    const controller = screenRead(retry);
    this.pending = true;
    this.current = controller;
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Client read cancelled')), {
        once: true,
      });
      timer = setTimeout(() => {
        if (controller !== this.current) controller.abort();
        else reject(readTimeout(signal));
      }, 15_000);
    });
    try {
      return await Promise.race([read(signal), cancelled]);
    } finally {
      clearTimeout(timer);
      if (controller === this.current) this.pending = false;
      else controller.abort();
    }
  }

  run<T>(
    read: (signal: AbortSignal) => Promise<T>,
    apply: (result: T) => void,
    fail?: (error: unknown) => void,
  ) {
    const start = () => {
      const result = this.request(read, start);
      const controller = this.current;
      result.then(
        (value) => {
          if (controller === this.current && !controller?.signal.aborted) apply(value);
        },
        (error) => {
          if (controller === this.current && !controller?.signal.aborted) fail?.(error);
        },
      );
    };
    start();
  }
}
