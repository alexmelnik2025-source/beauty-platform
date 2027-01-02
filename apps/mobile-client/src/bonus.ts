import type { ClientLoyaltyCard, Locale } from './api';
import { formatInstant, formatPrice, LOCALE_TAGS, parseInstant } from './format';
import { fill, type Dictionary } from './i18n';

type Reward = ClientLoyaltyCard['rewards'][number];
type Coupon = ClientLoyaltyCard['coupons'][number];

/** Balances and ledger entries use major units of the salon currency. */
export function bonusMoney(
  amount: number,
  locale: Locale,
  signed = false,
  currency = 'PLN',
): string {
  if (!Number.isFinite(amount)) return '—';
  // Shift the decimal point before rounding: 1.005 * 100 falls just below 100.5.
  const absolute = Math.abs(amount);
  if (absolute > Number.MAX_SAFE_INTEGER / 100) return '—';
  const hundredths = absolute < 0.005 ? 0 : Math.sign(amount) * Math.round(Number(`${absolute}e2`));
  const money = formatPrice(hundredths === 0 ? 0 : hundredths, currency, locale);
  return signed && hundredths > 0 && money !== '—' ? '+' + money : money;
}

type Listed = NonNullable<ClientLoyaltyCard['accounts']>[number];
/** `missing`: how much more until they can be used; absent when the server did not say. */
export type BonusAccount = Omit<Listed, 'missing'> & { missing?: number };

/**
 * The client's balances in a salon, one per currency of its branches (owner 01.01.2027), the main
 * one first. They are never added up. A server that does not list them yet says only the main one.
 */
export function bonusAccounts(card: ClientLoyaltyCard): BonusAccount[] {
  const listed = Array.isArray(card.accounts) ? card.accounts.filter((a) => a?.currency) : [];
  if (listed.length) return listed;
  const { currency, balance, lifetimeEarned, history } = card;
  return [{ currency, balance, lifetimeEarned, history, missing: card.spending?.missing }];
}

/** "Zniżka 25%" / "Gratis: Broda". */
export function rewardText(
  t: Dictionary,
  r: Pick<Reward | Coupon, 'kind' | 'discountPercent' | 'freeServiceName'>,
): string {
  return r.kind === 'discount_percent'
    ? fill(t.bonuses.discountLabel, {
        percent: String(Math.min(100, Math.max(0, r.discountPercent ?? 0))),
      })
    : fill(t.bonuses.freeLabel, { service: r.freeServiceName ?? '' });
}

/** "4 lis 2026" — dates of coupons and history. */
export function formatDate(iso: string, locale: Locale): string {
  return formatInstant(iso, locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * The last day a coupon works. A coupon that ends at midnight (the birthday gift: "valid through
 * 23 January" ends as 24 January begins) names the day before, as its email and push do.
 */
export function couponLastDay(expiresAt: string, locale: Locale): string {
  const end = parseInstant(expiresAt);
  return Number.isFinite(end) ? formatDate(new Date(end - 1).toISOString(), locale) : '—';
}

/** The client's tier at the salon (task 10e): its name and how far the next one is; null = no tiers. */
export function tierText(
  t: Dictionary,
  card: ClientLoyaltyCard,
  locale: Locale,
): { title: string; detail: string } | null {
  const tier = card.tier;
  if (!tier) return null;
  const title = tier.current
    ? fill(t.bonuses.tier, { name: tier.current.name })
    : t.bonuses.tierNone;
  const detail = !tier.next
    ? t.bonuses.tierTop
    : tier.basis === 'visits'
      ? fill(t.bonuses.tierNextVisits, { name: tier.next.name, count: String(tier.next.missing) })
      : fill(t.bonuses.tierNextSpend, {
          name: tier.next.name,
          amount: formatPrice(tier.next.missing, tier.currency ?? card.currency ?? 'PLN', locale),
        });
  return { title, detail };
}

/** 15 → "×1,5": how many more bonuses a tier gives. */
export const timesText = (tenths: number, locale: Locale): string =>
  `×${new Intl.NumberFormat(LOCALE_TAGS[locale], { maximumFractionDigits: 1 }).format(tenths / 10)}`;

/** Bonuses for a visit in a tier, in whole units, counted as the server does (always down). */
export const tierEarns = (price: number, cashbackPercent: number, tenths: number): number =>
  Math.floor((Math.floor(price * cashbackPercent) * tenths) / 10) / 100;

type Extra = ClientLoyaltyCard['bonuses'][number];

/** "×2 +1", "+20 zł / +20 €" — what a salon's bonus rule adds to a paid visit (task 19). */
export function extraBadge(b: Extra, locale: Locale, ...currencies: string[]): string {
  const sums = currencies.length ? currencies : ['PLN'];
  return [
    b.multiplier > 1 ? `×${b.multiplier}` : '',
    b.extraPoints > 0
      ? sums.map((currency) => bonusMoney(b.extraPoints, locale, true, currency)).join(' / ')
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** "pon., wt., śr. · u: Kasia · gdy wracasz w ciągu 21 dni" — when the rule applies. */
export function extraText(t: Dictionary, b: Extra, locale: Locale): string {
  const weekdays = Array.isArray(b.weekdays)
    ? b.weekdays.filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
    : [];
  const staff = Array.isArray(b.staffNames) ? b.staffNames : [];
  // 2023-01-02 was a Monday: ISO weekday n is that date + n − 1 days.
  const day = (n: number) =>
    new Intl.DateTimeFormat(LOCALE_TAGS[locale], { weekday: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2023, 0, 1 + n)),
    );
  return [
    weekdays.map(day).join(', '),
    staff.length ? fill(t.bonuses.extraAt, { names: staff.join(', ') }) : '',
    b.withinDays ? fill(t.bonuses.extraWithin, { days: String(b.withinDays) }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export type HistoryFilter = 'all' | 'received' | 'spent';

/** The history by month, in its order: "Grudzień", with the year when it is not this one. */
export function historyMonths<R extends { entry: { createdAt: string } }>(
  rows: R[],
  locale: Locale,
  now = new Date(),
): { month: string; rows: R[] }[] {
  const months: { key: string; month: string; rows: R[] }[] = [];
  for (const row of rows) {
    const date = new Date(parseInstant(row.entry.createdAt));
    const valid = !Number.isNaN(date.getTime());
    const key = valid ? `${date.getFullYear()}-${date.getMonth()}` : '';
    if (months.at(-1)?.key !== key) {
      const name = valid
        ? new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
            month: 'long',
            ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
          }).format(date)
        : '—';
      months.push({
        key,
        month: name.charAt(0).toLocaleUpperCase(LOCALE_TAGS[locale]) + name.slice(1),
        rows: [],
      });
    }
    months.at(-1)!.rows.push(row);
  }
  return months.map(({ month, rows }) => ({ month, rows }));
}

/** What is open over the list of salons: a salon's card, the history of its bonuses, or the client's tier. */
export type WalletPage = { organizationId: string; history?: boolean; level?: boolean };

/** Salons whose card can be shown. */
export function walletSalons(items: ClientLoyaltyCard[]): ClientLoyaltyCard[] {
  return Array.isArray(items)
    ? items.filter(
        (card) =>
          card?.organization?.id &&
          typeof card.organization.name === 'string' &&
          card.organization.name.trim(),
      )
    : [];
}
