'use client';

import { useEffect, useState } from 'react';
import { useSession } from '@/components/Session';
import { ErrorBox, Spinner } from '@/components/ui';
import { can } from '@/lib/access';
import { api } from '@/lib/api';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { addDays, formatPrice, todayIn } from '@/lib/time';
import type { Staff, StaffStatement } from '@/lib/types';

function validMonth(value: string) {
  return /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/**
 * AU-C10 (owner 08.12.2026): «Moje rozliczenie» — a specialist's own numbers of a month, the
 * same as their row of «Wypłaty dla zespołu». A specialist sees only their own; whoever sees
 * «Raporty» may pick any specialist (the server checks it again).
 */
export default function StatementPage() {
  const session = useSession();
  return (
    <Statement
      key={[
        session.orgId,
        session.location.id,
        session.me.user.id,
        can(session, 'viewReports'),
      ].join('/')}
    />
  );
}

function Statement() {
  const { t, locale } = useI18n();
  const session = useSession();
  const w = t.statement;
  const tag = LOCALE_TAGS[locale];
  const base = `/v1/organizations/${session.orgId}/locations/${session.location.id}`;
  const seesAll = can(session, 'viewReports');
  const [month, setMonth] = useState(() => {
    const requested =
      typeof window === 'undefined'
        ? ''
        : (new URLSearchParams(window.location.search).get('month') ?? '');
    if (validMonth(requested)) return requested;
    const first = todayIn(session.location.timezone).slice(0, 8) + '01';
    return addDays(first, -1).slice(0, 7);
  });
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [staffId, setStaffId] = useState('');
  const [row, setRow] = useState<StaffStatement | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!seesAll) return;
    api<Staff[]>(`${base}/staff`)
      .then((list) => {
        setStaff(list);
        setStaffId(
          (current) =>
            current || list.find((s) => s.userId === session.me.user.id)?.id || list[0]?.id || '',
        );
      })
      .catch((err) => setError(errorText(t, err)));
  }, [base, seesAll, session.me.user.id, t]);

  useEffect(() => {
    let live = true;
    if (seesAll && !staffId) return;
    setRow(null);
    setError('');
    if (!validMonth(month)) return;
    api<StaffStatement>(`${base}/my-statement`, {
      query: { month, ...(seesAll ? { staffId } : {}) },
    })
      .then((next) => {
        if (live) setRow(next);
      })
      .catch((err) => {
        if (live) setError(errorText(t, err));
      });
    return () => {
      live = false;
    };
  }, [base, month, seesAll, staffId, t]);

  const money = (grosze: number) => formatPrice(grosze, row?.currency ?? 'PLN', tag);
  /** "33,3" in the reader's language, as in the reports. */
  const percent = (value: number) =>
    new Intl.NumberFormat(tag, { maximumFractionDigits: 2 }).format(value);

  return (
    <>
      <div className="page-head">
        <h1>{w.title}</h1>
      </div>
      <div
        className="page"
        style={{ gridTemplateColumns: 'minmax(0, 1fr)', overflowWrap: 'anywhere' }}
      >
        <p className="small muted">{w.hint}</p>
        <div className="row">
          <label className="field" style={{ minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }}>
            <span>{w.month}</span>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              data-testid="statement-month"
            />
          </label>
          {seesAll ? (
            <label className="field" style={{ minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }}>
              <span>{w.specialist}</span>
              <select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                {staff?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        <ErrorBox>{error}</ErrorBox>
        {!validMonth(month) ? null : seesAll && staff?.length === 0 ? (
          <p className="note">{w.empty}</p>
        ) : row === null ? (
          error ? null : (
            <Spinner />
          )
        ) : row.visits === 0 && row.payoutGrosze === 0 ? (
          <p className="note">{w.empty}</p>
        ) : (
          <div className="report-table-wrap">
            <table className="report-table" data-testid="statement">
              <tbody>
                <tr>
                  <th scope="row">{w.specialist}</th>
                  <td style={{ whiteSpace: 'normal' }}>{row.staffName}</td>
                </tr>
                <tr>
                  <th scope="row">{w.visits}</th>
                  <td>{row.visits}</td>
                </tr>
                <tr>
                  <th scope="row">{w.revenue}</th>
                  <td>{money(row.revenueGrosze)}</td>
                </tr>
                <tr>
                  <th scope="row">
                    {row.commissionPercent === null
                      ? w.commission
                      : fill(w.commissionPercent, { percent: percent(row.commissionPercent) })}
                  </th>
                  <td>{money(row.commissionGrosze)}</td>
                </tr>
                {row.productsGrosze > 0 ? (
                  <>
                    <tr>
                      <th scope="row">{w.products}</th>
                      <td>{money(row.productsGrosze)}</td>
                    </tr>
                    <tr>
                      <th scope="row">
                        {fill(w.productCommission, {
                          percent: percent(row.productCommissionPercent),
                        })}
                      </th>
                      <td>{money(row.productCommissionGrosze)}</td>
                    </tr>
                  </>
                ) : null}
                <tr>
                  <th scope="row">{w.tips}</th>
                  <td>{money(row.tipsGrosze)}</td>
                </tr>
                <tr>
                  <th scope="row">
                    <strong>{w.payout}</strong>
                  </th>
                  <td>
                    <strong data-testid="statement-payout">{money(row.payoutGrosze)}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
