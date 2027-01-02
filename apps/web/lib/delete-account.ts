import type { AccountDeletion } from '@beauty/api-client';
import type { DeleteAccountWords } from './i18n/deleteAccount';
import { fill, type Locale } from './i18n/languages';
import { formatPrice } from './time';
import { clockText, salonTag } from './us';

/** What the "Delete account" page says (the client app says the same: src/screens/deleteAccount.ts). */

/** A visit before and after the deletion; `customerName` is said only before it. */
type Visit = Omit<AccountDeletion['visits'][number], 'customerName'>;
export type DeletionRow = { key: string; title: string; lines: string[]; code?: string };

/** A salon in the USA writes its visits the American way: "January 22", "2:00 PM". */
const visitTag = (tag: string, timezone: string) => salonTag(tag.slice(0, 2) as Locale, timezone);

const visitDate = ({ start, timezone }: Pick<Visit, 'start' | 'timezone'>, tag: string) =>
  new Intl.DateTimeFormat(visitTag(tag, timezone), {
    timeZone: timezone,
    day: 'numeric',
    month: 'long',
  }).format(new Date(start));

const visitTime = ({ start, timezone }: Visit, tag: string) =>
  clockText(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(start)),
    visitTag(tag, timezone),
  );

/** "25,00 zł + $12.00": amounts of different currencies are never added up. */
function total(items: { amountGrosze: number; currency: string }[], tag: string): string {
  const sums = new Map<string, number>();
  for (const { amountGrosze, currency } of items)
    sums.set(currency, (sums.get(currency) ?? 0) + amountGrosze);
  return [...sums].map(([currency, sum]) => formatPrice(sum, currency, tag)).join(' + ');
}

export function deletionText(data: AccountDeletion, w: DeleteAccountWords, tag: string) {
  const { bonuses, coupons, vouchers, visits, orders, products, voucherOrders, waitlist } = data;
  const lists = [bonuses, coupons, vouchers, visits, orders, products, voucherOrders, waitlist];
  // With one salon its name says nothing new.
  const several = new Set(lists.flatMap((list) => list.map((i) => i.salonName))).size > 1;
  const at = (text: string, salonName: string) => (several ? `${text} · ${salonName}` : text);

  const money: DeletionRow[] = [];
  if (bonuses.length)
    money.push({
      key: 'bonuses',
      title: fill(w.bonusesLost, { amount: total(bonuses, tag) }),
      lines: [
        ...(several
          ? bonuses.map((b) => `${b.salonName}: ${formatPrice(b.amountGrosze, b.currency, tag)}`)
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
      title: fill(w.voucherKept, { amount: formatPrice(v.balanceGrosze, v.currency, tag) }),
      lines: several ? [v.salonName] : [],
      code: v.code.replace(/[\s-]/g, '').replace(/(.{4})(?=.)/g, '$1 '),
    });

  const cancelled = [
    ...visits.map((v) =>
      at(
        [`${v.serviceName} · ${visitDate(v, tag)}, ${visitTime(v, tag)}`, v.customerName]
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
        fill(w.voucherOrder, { amount: formatPrice(o.amountGrosze, o.currency, tag) }),
        o.salonName,
      ),
    ),
    ...waitlist.map((e) => {
      const date = visitDate({ start: `${e.date}T12:00:00Z`, timezone: 'UTC' }, tag);
      return at(fill(w.waitlist, { name: `${e.serviceName} · ${date}` }), e.salonName);
    }),
  ];

  const details: DeletionRow[] = [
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
export function deletedText(visits: Visit[], w: DeleteAccountWords, tag: string): string[] {
  const [first] = visits;
  if (!first) return [];
  const dates = [...new Set(visits.map((v) => visitDate(v, tag)))].join(', ');
  return [
    visits.length === 1
      ? fill(w.visitCancelled, { date: dates })
      : fill(w.visitsCancelled, { dates }),
    visits.every((v) => v.salonName === first.salonName) ? w.salonTold : w.salonsTold,
  ];
}
