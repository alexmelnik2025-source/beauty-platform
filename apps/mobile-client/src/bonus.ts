import type { ClientLoyaltyCard, Locale } from './api';
import { formatInstant, formatPrice, LOCALE_TAGS } from './format';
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
  const money = formatPrice(Math.round(amount * 100), currency, locale);
  return signed && amount > 0 ? '+' + money : money;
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
  const end = Date.parse(expiresAt);
  return formatDate(Number.isFinite(end) ? new Date(end - 1).toISOString() : expiresAt, locale);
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
          amount: formatPrice(tier.next.missing, card.currency ?? 'PLN', locale),
        });
  return { title, detail };
}

type Extra = ClientLoyaltyCard['bonuses'][number];

/** "×2 +1" — what a salon's bonus rule adds to a paid visit (task 19). */
export function extraBadge(b: Extra, locale: Locale, currency = 'PLN'): string {
  return [
    b.multiplier > 1 ? `×${b.multiplier}` : '',
    b.extraPoints > 0 ? bonusMoney(b.extraPoints, locale, true, currency) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** "pon., wt., śr. · u: Kasia · gdy wracasz w ciągu 21 dni" — when the rule applies. */
export function extraText(t: Dictionary, b: Extra, locale: Locale): string {
  // 2023-01-02 was a Monday: ISO weekday n is that date + n − 1 days.
  const day = (n: number) =>
    new Intl.DateTimeFormat(LOCALE_TAGS[locale], { weekday: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2023, 0, 1 + n)),
    );
  return [
    b.weekdays.map(day).join(', '),
    b.staffNames.length ? fill(t.bonuses.extraAt, { names: b.staffNames.join(', ') }) : '',
    b.withinDays ? fill(t.bonuses.extraWithin, { days: String(b.withinDays) }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
