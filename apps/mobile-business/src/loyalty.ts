import type { EarnRows, EarnService } from './earnRules';
import { moneyLocale } from './money';
import type {
  LoyaltyAccount,
  LoyaltyProgram,
  LoyaltyProgramSave,
  LoyaltyReward,
  LoyaltyTransaction,
  NewLoyaltyReward,
} from './api';
import { formatPrice, type DayLocale } from './day';
import { fill, type Dictionary } from './i18n';

/**
 * "Program lojalnościowy" in the business app (task 206; in the cabinet — task 10b): the owner or
 * a manager switches the program on or off, sees and changes the rewards and the latest
 * operations. The detailed rules (points per amount, expiry, tiers, bonus rules) stay in the
 * cabinet. No React Native here — tested in Vitest (test/loyalty.test.ts).
 */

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

/** Owners and managers only (the API says the same: staff never create stamps or points). */
export function mayManageLoyalty(role: 'owner' | 'manager' | 'staff'): boolean {
  return role !== 'staff';
}

/** The settings as they are, only switched on or off (the server wants all of them back). */
export function programToSave(program: LoyaltyProgram, enabled: boolean): LoyaltyProgramSave {
  return {
    version: program.version,
    enabled,
    mode: program.mode,
    stampsPerVisit: program.stampsPerVisit,
    pointsPerUnit: program.pointsPerUnit,
    spendUnitGrosze: program.spendUnitGrosze,
    minSpendGrosze: program.minSpendGrosze,
    pointsValidityDays: program.pointsValidityDays,
    maxDiscountPercent: program.maxDiscountPercent,
    allowStacking: program.allowStacking,
    marketplaceEnabled: program.marketplaceEnabled,
  };
}

/** "1 pieczątka za opłaconą wizytę" or "10 pkt za każde 50,00 zł". */
export function programRule(
  program: LoyaltyProgram,
  t: Dictionary,
  locale: DayLocale,
  currency: string,
): string {
  const l = t.loyalty;
  if (program.mode === 'stamps') {
    return fill(l.ruleStamps, { count: String(program.stampsPerVisit) });
  }
  return fill(l.rulePoints, {
    count: String(program.pointsPerUnit),
    amount: formatPrice(program.spendUnitGrosze, currency, locale),
  });
}

/** "Zniżka 20%" or "Gratis: Strzyżenie" (a service of another salon has no name here). */
export function rewardLabel(
  reward: Pick<LoyaltyReward, 'kind' | 'discountPercent' | 'freeServiceId'>,
  services: Map<string, string>,
  t: Dictionary,
): string {
  const l = t.loyalty;
  if (reward.kind === 'discount_percent') {
    return fill(l.discountLabel, { percent: String(reward.discountPercent ?? 0) });
  }
  const name = (reward.freeServiceId && services.get(reward.freeServiceId)) || l.otherService;
  return fill(l.freeLabel, { service: name });
}

/** "pieczątki: 5" or "pkt: 100". */
export function costText(cost: number, mode: LoyaltyProgram['mode'], t: Dictionary): string {
  return fill(mode === 'stamps' ? t.loyalty.stampsCount : t.loyalty.pointsCount, {
    count: String(cost),
  });
}

/** Cheaper rewards first, as clients see them. */
export function sortedRewards(rewards: LoyaltyReward[]): LoyaltyReward[] {
  return [...rewards]
    .filter((r) => r.archivedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.cost - b.cost || a.name.localeCompare(b.name));
}

export interface RewardForm {
  name: string;
  kind: NewLoyaltyReward['kind'];
  percent: string;
  serviceId: string | null;
  cost: string;
}

export const EMPTY_REWARD: RewardForm = {
  name: '',
  kind: 'discount_percent',
  percent: '',
  serviceId: null,
  cost: '',
};

export type RewardProblem = 'name' | 'percent' | 'service' | 'cost';

/** Checks the "Dodaj nagrodę" form; the limits are the server's. */
export function newReward(
  form: RewardForm,
): { ok: true; reward: NewLoyaltyReward } | { ok: false; problem: RewardProblem } {
  const name = form.name.trim();
  if (name.length < 1 || name.length > 80) return { ok: false, problem: 'name' };
  let discountPercent: number | null = null;
  let freeServiceId: string | null = null;
  if (form.kind === 'discount_percent') {
    const percent = whole(form.percent.trim().replace(/%$/, ''), 1, 100);
    if (percent === null) {
      return { ok: false, problem: 'percent' };
    }
    discountPercent = percent;
  } else {
    if (!form.serviceId) return { ok: false, problem: 'service' };
    freeServiceId = form.serviceId;
  }
  const cost = whole(form.cost, 1, 100_000);
  if (cost === null) {
    return { ok: false, problem: 'cost' };
  }
  return { ok: true, reward: { name, kind: form.kind, discountPercent, freeServiceId, cost } };
}

/** "Naliczenie za wizytę · Jan Kowalski". */
export function operationTitle(entry: LoyaltyTransaction, t: Dictionary): string {
  const type = t.loyalty.types[entry.type] ?? entry.type;
  const name = entry.customer?.name;
  return name ? `${type} · ${name}` : type;
}

/** "+1 · saldo: 3 · 5 lis 2026, 14:05" — the time in the salon's time zone. */
export function operationLine(
  entry: LoyaltyTransaction,
  t: Dictionary,
  locale: DayLocale,
  timeZone: string,
  currency = 'PLN',
): string {
  const money = loyaltyFormatter(currency, locale, 2).format;
  const parts: string[] = [];
  if (Number.isFinite(entry.points)) {
    parts.push(`${entry.points > 0 ? '+' : ''}${money(entry.points)}`);
  }
  if (Number.isFinite(entry.balanceAfter)) {
    parts.push(fill(t.loyalty.balanceAfter, { count: money(entry.balanceAfter) }));
  }
  // A partial response must not turn a missing date into 1970 or use the device zone.
  if (entry.createdAt && timeZone) {
    try {
      parts.push(
        new Intl.DateTimeFormat(INTL_LOCALE[locale], {
          timeZone,
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(entry.createdAt)),
      );
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return parts.join(' · ');
}

/**
 * Task 344: "Zasady programu" in the business app — the kind of program and how much a paid visit
 * earns, as typed. Amounts in the salon's currency ("50" or "50,50"), empty validity = no limit.
 */
export interface RulesForm {
  mode: LoyaltyProgram['mode'];
  stampsPerVisit: string;
  pointsPerUnit: string;
  spendUnit: string;
  minSpend: string;
  validityDays: string;
  maxDiscountPercent: string;
  allowStacking: boolean;
}

export type RulesProblem =
  | 'stampsPerVisit'
  | 'pointsPerUnit'
  | 'spendUnit'
  | 'minSpend'
  | 'validityDays'
  | 'maxDiscountPercent';

/** "12,50" for a form field; whole amounts stay short. */
export const money = (grosze: number) =>
  grosze % 100 === 0 ? String(grosze / 100) : (grosze / 100).toFixed(2).replace('.', ',');

export function rulesForm(program: LoyaltyProgram): RulesForm {
  return {
    mode: program.mode,
    stampsPerVisit: String(program.stampsPerVisit),
    pointsPerUnit: String(program.pointsPerUnit),
    spendUnit: money(program.spendUnitGrosze),
    minSpend: money(program.minSpendGrosze),
    validityDays: program.pointsValidityDays === null ? '' : String(program.pointsValidityDays),
    maxDiscountPercent: String(program.maxDiscountPercent),
    allowStacking: program.allowStacking,
  };
}

/** A whole number within the server's limits, or null. */
function whole(text: string, min: number, max: number): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

/** "50" or "50,50" → 5050 grosze; null when it is not an amount. */
function grosze(text: string, min: number): number | null {
  const t = text.trim().replace(',', '.');
  // Spaces can separate thousands, never individual digits or fractional parts.
  if (!/^(?:\d{1,6}|\d{1,3}[ \u00a0\u202f]\d{3})(?:\.\d{1,2})?$/.test(t)) return null;
  const n = Math.round(Number(t.replace(/\s/, '')) * 100);
  return n >= min && n <= 10_000_000 ? n : null;
}

/**
 * Checks the form and returns the whole settings for the server (the switch, the marketplace
 * mark and the version stay as read). The fields of the other kind keep their saved values.
 */
export function rulesToSave(
  program: LoyaltyProgram,
  form: RulesForm,
): { ok: true; save: LoyaltyProgramSave } | { ok: false; problem: RulesProblem } {
  const save = programToSave(program, program.enabled);
  save.mode = form.mode;
  if (form.mode === 'stamps') {
    const stamps = whole(form.stampsPerVisit, 0, 100);
    if (stamps === null) return { ok: false, problem: 'stampsPerVisit' };
    save.stampsPerVisit = stamps;
  } else {
    const points = whole(form.pointsPerUnit, 0, 100_000);
    if (points === null) return { ok: false, problem: 'pointsPerUnit' };
    const unit = grosze(form.spendUnit, 1);
    if (unit === null) return { ok: false, problem: 'spendUnit' };
    save.pointsPerUnit = points;
    save.spendUnitGrosze = unit;
    if (form.validityDays.trim() === '') {
      save.pointsValidityDays = null;
    } else {
      const days = whole(form.validityDays, 1, 3650);
      if (days === null) return { ok: false, problem: 'validityDays' };
      save.pointsValidityDays = days;
    }
  }
  const min = form.minSpend.trim() === '' ? 0 : grosze(form.minSpend, 0);
  if (min === null) return { ok: false, problem: 'minSpend' };
  save.minSpendGrosze = min;
  const max = whole(form.maxDiscountPercent, 0, 100);
  if (max === null) return { ok: false, problem: 'maxDiscountPercent' };
  save.maxDiscountPercent = max;
  save.allowStacking = form.allowStacking;
  return { ok: true, save };
}

export function cashbackForm(program: LoyaltyProgram) {
  return {
    enabled: program.enabled,
    cashback: String(program.cashbackPercent ?? 5),
    months: program.validityMonths === null ? '' : String(program.validityMonths ?? 12),
    minBalance: String((program.minimumBalanceGrosze ?? 2000) / 100),
    spendCap: String(program.spendPercent ?? 30),
    spendServices: program.spendServices ?? true,
    spendProducts: program.spendProducts ?? true,
    spendServiceIds: program.spendServiceIds ?? [],
    spendProductIds: program.spendProductIds ?? [],
  };
}

export type CashbackForm = ReturnType<typeof cashbackForm>;

export function cashbackToSave(form: CashbackForm, version: number) {
  const cashbackPercent = whole(form.cashback, 0, 50);
  const spendPercent = whole(form.spendCap, 0, 100);
  const minimumBalanceGrosze = grosze(form.minBalance, 0);
  const validityMonths = whole(form.months, 1, 1200);
  if (cashbackPercent === null) return { field: 'cashback' } as const;
  if (spendPercent === null) return { field: 'spendCap' } as const;
  if (minimumBalanceGrosze === null) return { field: 'minBalance' } as const;
  if (validityMonths === null && form.months.trim()) return { field: 'months' } as const;
  return {
    body: {
      version,
      enabled: form.enabled,
      cashbackPercent,
      validityMonths,
      minimumBalanceGrosze,
      spendPercent,
      spendServices: form.spendServices,
      spendProducts: form.spendProducts,
      spendServiceIds: form.spendServiceIds,
      spendProductIds: form.spendProductIds,
    },
  };
}

export interface EarnGroup {
  /** null is the inherited rate, even if an explicit group has the same percentage. */
  rate: number | null;
  services: EarnService[];
}

export function earnGroups(services: EarnService[], overrides: EarnRows): EarnGroup[] {
  const groups = new Map<number | null, EarnService[]>([[null, []]]);
  for (const service of services) {
    const value = overrides[service.id];
    const rate = value ? Number(value) : null;
    const items = groups.get(rate) ?? [];
    items.push(service);
    groups.set(rate, items);
  }
  return Array.from(groups, ([rate, services]) => ({ rate, services })).sort(
    (a, b) => (b.rate ?? 0.5) - (a.rate ?? 0.5),
  );
}

/** Only replace membership in the edited group. Moving to an existing rate merges the groups. */
export function replaceEarnGroup(
  overrides: EarnRows,
  previous: number | null,
  rate: string,
  ids: string[],
): EarnRows {
  const next = { ...overrides };
  if (previous !== null) {
    for (const [id, value] of Object.entries(next)) {
      if (value && Number(value) === previous) delete next[id];
    }
  }
  for (const id of ids) next[id] = rate;
  return next;
}

function loyaltyFormatter(currency: string, locale: DayLocale, minimumFractionDigits: number) {
  return new Intl.NumberFormat(moneyLocale(currency, INTL_LOCALE[locale]), {
    style: 'currency',
    currency,
    minimumFractionDigits,
    maximumFractionDigits: 2,
  });
}

export function loyaltyMoney(value: number, currency: string, locale: DayLocale) {
  return loyaltyFormatter(currency, locale, 0).format(value);
}

/**
 * The program has one set of numbers for every currency of the company's branches, not converted
 * (owner 01.01.2027): "20 zł / 20 €", "zł / EUR".
 */
export const inCurrencies = (
  currencies: readonly string[],
  text: (currency: string) => string,
): string => currencies.map(text).join(' / ');

type Balances = Pick<
  LoyaltyAccount,
  'currency' | 'balance' | 'lifetimeEarned' | 'transactions' | 'accounts'
>;

/** The client's balance in the currency of the branch now open; the others are only shown. */
export function accountIn<A extends Balances>(account: A, currency: string | undefined): A {
  if (!currency || !Array.isArray(account?.accounts)) return account;
  const own = account.accounts.find((a) => a.currency === currency);
  return {
    ...account,
    ...(own ?? { currency, balance: 0, lifetimeEarned: 0, transactions: [] }),
  };
}
