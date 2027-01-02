'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { PushToggle } from '@/components/PushToggle';
import { useSession, useSalonTag, useClock } from '@/components/Session';
import { StaffAlertSettings } from '@/components/StaffAlertSettings';
import { ErrorBox, FieldError, Spinner } from '@/components/ui';
import { can } from '@/lib/access';
import { api } from '@/lib/api';
import { errorText, fill, plural, useI18n, type Locale } from '@/lib/i18n';
import type { Dict } from '@/lib/i18n/pl';
import { formatDay, formatPrice } from '@/lib/time';
import type { Notification as Notice } from '@/lib/types';
import { isTwelveHour } from '@/lib/us';

// Cabinet links resolve against the active salon, so guard against mismatched snapshots.
function NoticeLink({
  notice,
  href,
  children,
  keepText,
}: {
  notice: Notice;
  href: string;
  children: ReactNode;
  keepText?: boolean;
}) {
  const { orgId, location } = useSession();
  if (notice.organizationId !== orgId || notice.data.locationId !== location.id) {
    return keepText ? <span className="small">{children}</span> : null;
  }
  return (
    <Link className="small" href={href}>
      {children}
    </Link>
  );
}

/** "2026-11" → "11.2026". */
const monthLabel = (month: string, tag: string) =>
  `${month.slice(5, 7)}${isTwelveHour(tag) ? '/' : '.'}${month.slice(0, 4)}`;

/** AU-C4: «Raporty» of one whole month: "from=2026-11-01&to=2026-11-30". */
function monthQuery(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `from=${month}-01&to=${month}-${String(last).padStart(2, '0')}`;
}

/**
 * Automation (owner 08.12.2026): the salon's own alerts in the feed — what the push said, and a
 * link to where to act (the day or the visit in the calendar, the shop, its Base settings).
 */
function AlertBody({ n, t, locale }: { n: Notice; t: Dict; locale: Locale }) {
  const w = t.notifications;
  const d = n.data;
  const tag = useSalonTag();
  const clock = useClock();
  const day = formatDay(d.date, tag, { short: true });
  const calendar = `/${locale}/app/calendar?date=${d.date}`;
  const moods = t.wishes.mood as Record<string, string>;
  const drinks = t.wishes.drink as Record<string, string>;
  if (n.type === 'summary.morning' && d.summary) {
    const s = d.summary;
    return (
      <>
        <span>
          {day} · {fill(w.visitsCount, { n: String(s.visits) })}
          {d.staffName ? '' : ` (${s.byStaff.map((r) => `${r.staffName} ${r.visits}`).join(', ')})`}
          {s.newClients ? ` · ${fill(w.newClients, { n: String(s.newClients) })}` : ''}
        </span>
        {s.wishes.map((wish) => (
          <span key={`${wish.time}-${wish.staffName}`} className="small">
            {clock(wish.time)} {wish.customerName ?? ''} ({wish.staffName}):{' '}
            {[
              wish.mood ? moods[wish.mood] : null,
              wish.drink ? (drinks[wish.drink] ?? wish.drink) : null,
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
        ))}
        {d.products?.length ? (
          <span className="small">{fill(w.prepare, { list: d.products.join(', ') })}</span>
        ) : null}
        <NoticeLink notice={n} href={calendar}>
          {w.open}
        </NoticeLink>
      </>
    );
  }
  if (n.type === 'visits.unclosed' && d.visits) {
    return (
      <>
        <span>{day}</span>
        {d.visits.map((v) => (
          <NoticeLink
            notice={n}
            key={v.appointmentId}
            keepText
            href={`${calendar}&visit=${v.appointmentId}`}
          >
            {clock(v.time)} · {v.customerName ?? ''} · {v.serviceName} · {v.staffName}
          </NoticeLink>
        ))}
        <span className="small muted">{w.unclosedHint}</span>
      </>
    );
  }
  if (n.type === 'shop.sync_failed') {
    const failures = d.failures ?? 2;
    return (
      <>
        <span>
          {fill(plural(locale, failures, w.syncFailed), {
            failures: String(failures),
            code: d.errorCode ?? '',
          })}
        </span>
        <NoticeLink notice={n} href={`/${locale}/app/shop/settings`}>
          {w.openShopSettings}
        </NoticeLink>
      </>
    );
  }
  if (n.type === 'summary.monthly' && d.monthly) {
    const m = d.monthly;
    const money = (g: number) => formatPrice(g, m.currency, tag);
    return (
      <>
        <span>
          {w.monthly.revenue}: {money(m.revenueGrosze)} · {w.monthly.ownerEarnings}:{' '}
          {money(m.ownerEarningsGrosze)}
        </span>
        <span className="small">
          {w.monthly.visits}: {m.visits} · {w.monthly.noShows}: {m.noShows}
        </span>
        {m.payouts.length ? (
          <span className="small">
            {w.monthly.payouts}:{' '}
            {m.payouts.map((p) => `${p.staffName} ${money(p.payoutGrosze)}`).join(', ')}
          </span>
        ) : null}
        <NoticeLink notice={n} href={`/${locale}/app/reports?${monthQuery(m.month)}`}>
          {w.monthly.openReports}
        </NoticeLink>
      </>
    );
  }
  if (n.type === 'statement.monthly' && d.statement) {
    const s = d.statement;
    return (
      <>
        <span>
          {w.monthly.visits}: {s.visits} · {w.monthly.payout}:{' '}
          {formatPrice(s.payoutGrosze, s.currency, tag)}
        </span>
        <NoticeLink notice={n} href={`/${locale}/app/statement?month=${s.month}`}>
          {w.monthly.openStatement}
        </NoticeLink>
      </>
    );
  }
  if (n.type === 'shop.low_stock') {
    return (
      <>
        <span>
          {d.productName} ·{' '}
          {fill(w.lowStock, { stock: String(d.stock ?? 0), threshold: String(d.threshold ?? 0) })}
        </span>
        <NoticeLink notice={n} href={`/${locale}/app/shop`}>
          {w.openShop}
        </NoticeLink>
      </>
    );
  }
  if ((n.type === 'shop.order_new' || n.type === 'shop.order_cancelled') && d.order) {
    const { number, pickup } = d.order;
    return (
      <>
        <span>
          {number} ·{' '}
          {pickup
            ? `${w.orderPickup}: ${formatDay(pickup.date, tag, { short: true })} ${clock(pickup.time)}`
            : w.orderShipping}
        </span>
        <NoticeLink notice={n} href={`/${locale}/app/shop/orders`}>
          {t.shopOrders.title}
        </NoticeLink>
      </>
    );
  }
  if (n.type === 'review.new' || n.type === 'review.private') {
    return (
      <NoticeLink notice={n} href={`/${locale}/app/reviews`}>
        {t.reviewsCabinet.title}
      </NoticeLink>
    );
  }
  if (n.type === 'voucher.order_new' && d.voucherOrder) {
    const { amountGrosze, currency } = d.voucherOrder;
    return (
      <>
        <span>
          {fill(w.voucherOrder, {
            name: d.customerName ?? '',
            amount: formatPrice(amountGrosze, currency, tag),
          })}
        </span>
        <NoticeLink notice={n} href={`/${locale}/app/vouchers`}>
          {t.vouchers.title}
        </NoticeLink>
      </>
    );
  }
  // appointment.awaiting_approval
  return (
    <>
      <span>
        {d.time ? clock(d.time) : null} · {day} · {d.serviceName} · {d.staffName}
        {d.customerName ? ` · ${d.customerName}` : ''} ·{' '}
        {fill(w.waiting, { hours: String(d.waitingHours ?? 0) })}
      </span>
      <NoticeLink
        notice={n}
        href={`${calendar}${n.appointmentId ? `&visit=${n.appointmentId}` : ''}`}
      >
        {w.openVisit}
      </NoticeLink>
    </>
  );
}

const ALERT_TYPES = new Set([
  'summary.morning',
  'visits.unclosed',
  'shop.sync_failed',
  'shop.low_stock',
  'shop.order_new',
  'shop.order_cancelled',
  'voucher.order_new',
  'review.new',
  'review.private',
  'appointment.awaiting_approval',
  'summary.monthly',
  'statement.monthly',
]);

export default function NotificationsPage() {
  const { location } = useSession();
  return <SalonNotifications key={location.id} />;
}

function SalonNotifications() {
  const { t, locale } = useI18n();
  const session = useSession();
  const {
    orgId: organizationId,
    location: { id: locationId },
  } = session;
  const tag = useSalonTag();
  const clock = useClock();
  const [items, setItems] = useState<Notice[] | null>(null);
  const [error, setError] = useState('');
  /**
   * Task 797 (owner's rule: errors where the action is): a refused "Oznacz wszystkie jako
   * przeczytane" is said right under that button. Before, the refusal was not caught at all —
   * nothing happened on the screen and the button could be pressed again and again.
   */
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState('');

  const revision = useRef(0);
  const load = useCallback(async () => {
    const request = ++revision.current;
    try {
      const result = await api<Notice[]>('/v1/me/notifications', {
        query: { limit: 100, locationId, organizationId },
      });
      if (request !== revision.current) return;
      setItems(result);
      setError('');
    } catch (err) {
      if (request === revision.current) setError(errorText(t, err));
    }
  }, [t, locationId, organizationId]);

  useEffect(() => {
    void load();
    function read() {
      setItems((items) => items?.map((item) => ({ ...item, read: true })) ?? null);
      setMarkError('');
      void load();
    }
    window.addEventListener('notifications-refresh', read);
    window.addEventListener('notifications-changed', load);
    return () => {
      window.removeEventListener('notifications-refresh', read);
      window.removeEventListener('notifications-changed', load);
    };
  }, [load]);

  async function markAll() {
    if (marking) return;
    setMarking(true);
    setMarkError('');
    try {
      await api('/v1/me/notifications/read', {
        method: 'POST',
        body: { all: true, locationId, organizationId },
      });
      window.dispatchEvent(new CustomEvent('notifications-read', { detail: locationId }));
    } catch (err) {
      setMarkError(errorText(t, err));
    } finally {
      setMarking(false);
    }
  }

  const types = t.notifications.types as Record<string, string>;

  return (
    <>
      <div className="page-head">
        <h1>{t.notifications.title}</h1>
        {items?.some((n) => !n.read) ? (
          <div className="page-head__actions">
            <button
              type="button"
              className="btn btn--quiet btn--small"
              disabled={marking}
              aria-describedby={markError ? 'notifications-mark-error' : undefined}
              onClick={() => void markAll()}
            >
              {t.notifications.markAll}
            </button>
            {markError ? (
              <span style={{ flexBasis: '100%' }}>
                <FieldError id="notifications-mark-error" text={markError} />
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="page">
        <PushToggle />
        {can(session, 'manageSettings') ? <StaffAlertSettings /> : null}
        <ErrorBox>{error}</ErrorBox>
        {items === null ? (
          error ? null : (
            <Spinner />
          )
        ) : items.length === 0 ? (
          <p className="note">{t.notifications.empty}</p>
        ) : (
          <ul className="list">
            {items.map((n) => (
              <li key={n.id} className={`notice-row${n.read ? ' is-read' : ''}`}>
                <span className="dot" aria-hidden="true" />
                <span style={{ display: 'grid', gap: 2 }}>
                  {ALERT_TYPES.has(n.type) ? (
                    <>
                      <strong>
                        {n.type === 'summary.morning' && n.data.staffName
                          ? t.notifications.mineSummary
                          : (types[n.type] ?? n.type)}
                        {n.type === 'visits.unclosed' && n.data.visits
                          ? `: ${n.data.visits.length}`
                          : ''}
                        {n.data.monthly ? ` ${monthLabel(n.data.monthly.month, tag)}` : ''}
                        {n.data.statement ? ` ${monthLabel(n.data.statement.month, tag)}` : ''}
                      </strong>
                      <AlertBody n={n} t={t} locale={locale} />
                    </>
                  ) : (
                    <>
                      <strong>
                        {types[n.type] ?? n.type}
                        {n.data.by === 'client' ? (
                          <span className="muted small"> · {t.notifications.byClient}</span>
                        ) : null}
                      </strong>
                      <span>
                        {n.data.time ? clock(n.data.time) : null} ·{' '}
                        {formatDay(n.data.date, tag, { short: true })} · {n.data.serviceName} ·{' '}
                        {n.data.staffName}
                        {n.data.customerName ? ` · ${n.data.customerName}` : ''}
                      </span>
                      <NoticeLink notice={n} href={`/${locale}/app/calendar?date=${n.data.date}`}>
                        {t.notifications.open}
                      </NoticeLink>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
