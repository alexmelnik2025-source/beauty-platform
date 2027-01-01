import type { AccountDeletion, Locale } from '../api';
import { formatInstant, formatPrice } from '../format';
import { fill } from '../i18n';
import { spacedCode } from '../voucherBuy';
import { deleteAccountWords } from './deleteAccountWords';

/** What the "Delete account" screen says. No React Native here — tested in Vitest. */

/** A visit before and after the deletion; `customerName` is said only before it. */
type Visit = Omit<AccountDeletion['visits'][number], 'customerName'>;
type Row = { key: string; title: string; lines: string[]; code?: string };

export const visitDate = ({ start, timezone }: Visit, locale: Locale) =>
  formatInstant(start, locale, { timeZone: timezone, day: 'numeric', month: 'long' });

const visitTime = ({ start, timezone }: Visit, locale: Locale) =>
  formatInstant(start, locale, { timeZone: timezone, hour: '2-digit', minute: '2-digit' });

const day = (date: string, locale: Locale) =>
  visitDate({ start: `${date}T12:00:00Z`, timezone: 'UTC' } as Visit, locale);

/** "25 zł + $12.00": amounts of different currencies are never added up. */
function total(items: { amountGrosze: number; currency: string }[], locale: Locale): string {
  const sums = new Map<string, number>();
  for (const { amountGrosze, currency } of items)
    sums.set(currency, (sums.get(currency) ?? 0) + amountGrosze);
  return [...sums].map(([currency, sum]) => formatPrice(sum, currency, locale)).join(' + ');
}

export function deletionText(data: AccountDeletion, locale: Locale) {
  const w = deleteAccountWords[locale];
  const { bonuses, coupons, vouchers, visits, orders, products, voucherOrders, waitlist } = data;
  const names = [
    bonuses,
    coupons,
    vouchers,
    visits,
    orders,
    products,
    voucherOrders,
    waitlist,
  ].flatMap((list) => list.map((item) => item.salonName));
  // With one salon its name says nothing new.
  const several = new Set(names).size > 1;
  const at = (text: string, salonName: string) => (several ? `${text} · ${salonName}` : text);

  const money: Row[] = [];
  if (bonuses.length)
    money.push({
      key: 'bonuses',
      title: fill(w.bonusesLost, { amount: total(bonuses, locale) }),
      lines: [
        ...(several
          ? bonuses.map((b) => `${b.salonName}: ${formatPrice(b.amountGrosze, b.currency, locale)}`)
          : []),
        w.bonusesHint,
      ],
    });
  if (coupons.length)
    money.push({
      key: 'coupons',
      title: w.couponsLost,
      lines: coupons.map((c) => at(c.name, c.salonName)),
    });
  for (const v of vouchers)
    money.push({
      key: v.id,
      title: fill(w.voucherKept, { amount: formatPrice(v.balanceGrosze, v.currency, locale) }),
      lines: several ? [v.salonName] : [],
      code: spacedCode(v.code),
    });

  const cancelled = [
    ...visits.map((v) =>
      at(
        [`${v.serviceName} · ${visitDate(v, locale)}, ${visitTime(v, locale)}`, v.customerName]
          .filter(Boolean)
          .join(' · '),
        v.salonName,
      ),
    ),
    ...orders.map((o) => at(fill(w.order, { number: o.number }), o.salonName)),
    ...products.map((p) =>
      at(
        fill(w.putAside, { name: p.quantity > 1 ? `${p.name} × ${p.quantity}` : p.name }),
        p.salonName,
      ),
    ),
    ...voucherOrders.map((o) =>
      at(
        fill(w.voucherOrder, { amount: formatPrice(o.amountGrosze, o.currency, locale) }),
        o.salonName,
      ),
    ),
    ...waitlist.map((e) =>
      at(fill(w.waitlist, { name: `${e.serviceName} · ${day(e.date, locale)}` }), e.salonName),
    ),
  ];

  const details: Row[] = [
    { key: 'gone', title: w.gone, lines: [w.goneText] },
    ...(cancelled.length ? [{ key: 'cancelled', title: w.cancelled, lines: cancelled }] : []),
    { key: 'kept', title: w.kept, lines: [w.keptText, ...(data.banKept ? [w.banKept] : [])] },
  ];

  const blockers = data.blockers.map((b) =>
    b.kind === 'order_shipped'
      ? fill(w.blockedOrder, { number: b.name })
      : fill(w.blockedVisit, { name: b.name }),
  );
  return { money, details, blockers };
}

/** "The visit on 22 January is cancelled. The salon has been told." */
export function deletedText(visits: Visit[], locale: Locale): string[] {
  const w = deleteAccountWords[locale];
  const [first] = visits;
  if (!first) return [];
  const dates = [...new Set(visits.map((v) => visitDate(v, locale)))].join(', ');
  return [
    visits.length === 1
      ? fill(w.visitCancelled, { date: dates })
      : fill(w.visitsCancelled, { dates }),
    visits.every((v) => v.salonName === first.salonName) ? w.salonTold : w.salonsTold,
  ];
}
