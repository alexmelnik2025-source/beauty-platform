'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePanelApi } from '@/components/admin/PanelGate';
import { complaintWords, type ReportReason } from '@/components/complaints/words';
import { Stars } from '@/components/reviews/Stars';
import { ErrorBox, FieldError, Spinner } from '@/components/ui';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';

type Case = {
  id: string;
  kind: 'photo' | 'review';
  status: 'open' | 'kept' | 'hidden' | 'answered' | 'closed';
  updatedAt: string;
  salonName: string;
  city: string;
  photoUrl: string | null;
  rating: number | null;
  text: string | null;
  count: number;
  reports: {
    reason: ReportReason;
    text: string | null;
    createdAt: string;
    by: 'salon' | 'client';
  }[];
  reason: ReportReason | null;
  note: string | null;
  notified: boolean;
  answerUntil: string | null;
  answer: string | null;
};
type Page = { items: Case[]; next: string | null };

/** N97, platform administrators only: complaints about photos and reviews — keep or hide. */
export default function ReportsPage() {
  const { t } = useI18n();
  const api = usePanelApi();
  const words = t.adminReports;
  const [decided, setDecided] = useState(false);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(
    (before?: string) =>
      api<Page>('/v1/admin/reports', { query: { decided: String(decided), before } }).then(
        (next) =>
          setPage((shown) =>
            before && shown ? { ...next, items: [...shown.items, ...next.items] } : next,
          ),
        (err) => setError(errorText(t, err)),
      ),
    [api, decided, t],
  );
  useEffect(() => {
    setPage(null);
    setError('');
    void load();
  }, [load]);

  return (
    <>
      <div className="page-head">
        <h1>{words.title}</h1>
      </div>
      <div className="page">
        <div className="chips" role="group" aria-label={words.title}>
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              className="chip"
              aria-pressed={decided === value}
              onClick={() => setDecided(value)}
            >
              {value ? words.decided : words.waiting}
            </button>
          ))}
        </div>
        <ErrorBox>{error}</ErrorBox>
        {!page ? (
          error ? null : (
            <Spinner />
          )
        ) : !page.items.length ? (
          <p className="note">{words.empty}</p>
        ) : (
          <ul className="list">
            {page.items.map((one) => (
              <CaseRow
                key={one.id}
                one={one}
                onDecided={(next) =>
                  setPage(
                    (shown) =>
                      shown && {
                        ...shown,
                        items: shown.items.map((item) => (item.id === next.id ? next : item)),
                      },
                  )
                }
                reload={() => void load()}
              />
            ))}
          </ul>
        )}
        {page?.next ? (
          <button type="button" className="btn btn--quiet" onClick={() => void load(page.next!)}>
            {t.reviews.more}
          </button>
        ) : null}
      </div>
    </>
  );
}

function CaseRow({
  one,
  onDecided,
  reload,
}: {
  one: Case;
  onDecided: (next: Case) => void;
  reload: () => void;
}) {
  const { t, locale } = useI18n();
  const api = usePanelApi();
  const words = t.adminReports;
  const texts = complaintWords[locale];
  const [reason, setReason] = useState<ReportReason>(
    one.reason ?? one.reports[0]?.reason ?? 'other',
  );
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const day = (iso: string) =>
    new Intl.DateTimeFormat(LOCALE_TAGS[locale], { dateStyle: 'medium' }).format(new Date(iso));
  const errorId = `report-${one.id}-error`;
  const waiting = one.status === 'open' || one.status === 'answered';

  async function decide(hide: boolean) {
    setBusy(true);
    setError('');
    try {
      onDecided(
        await api<Case>(`/v1/admin/reports/${one.id}/decision`, {
          method: 'POST',
          body: hide
            ? { seen: one.updatedAt, hide, reason, note: note.trim() || undefined }
            : { seen: one.updatedAt, hide },
        }),
      );
    } catch (err) {
      setError(errorText(t, err));
      if (err instanceof Error && 'code' in err && err.code === 'VERSION_CONFLICT') reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="list-row" style={{ cursor: 'default' }}>
      <span className="grow stack" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
        <span>
          <strong>{one.salonName}</strong> · {one.city} ·{' '}
          {one.kind === 'photo' ? words.photo : words.review}{' '}
          <span className="chip">{words.status[one.status]}</span>
        </span>
        {one.photoUrl ? (
          <img
            src={one.photoUrl}
            alt={`${words.photo}: ${one.salonName}`}
            style={{ maxWidth: '100%', maxHeight: 320, width: 'auto', alignSelf: 'flex-start' }}
          />
        ) : null}
        {one.rating ? <Stars value={one.rating} /> : null}
        {one.text ? <span className="review-text">{one.text}</span> : null}
        <span className="small">{fill(words.count, { n: String(one.count) })}</span>
        <ul className="small">
          {one.reports.map((report, index) => (
            <li key={index}>
              {day(report.createdAt)} · {report.by === 'salon' ? words.bySalon : words.byClient} ·{' '}
              {texts.reasons[report.reason]}
              {report.text ? ` — ${report.text}` : ''}
            </li>
          ))}
        </ul>
        {one.reason && one.status !== 'open' && one.status !== 'kept' ? (
          <span className="small">
            <b>{texts.reason}:</b> {texts.reasons[one.reason]}
            {one.note ? ` — ${one.note}` : ''}
            {one.status === 'hidden' && one.answerUntil
              ? ` · ${fill(words.until, { date: day(one.answerUntil) })}`
              : ''}
          </span>
        ) : null}
        {one.answer && one.status !== 'open' ? (
          <span>
            <b>{words.answer}:</b> {one.answer}
          </span>
        ) : null}
        {one.status === 'hidden' && !one.notified ? (
          <span className="small" role="status">
            {words.notSent}
          </span>
        ) : null}
        {one.status === 'open' ? (
          <span className="form">
            <label className="field">
              <span>{texts.reason}</span>
              <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
                {Object.entries(texts.reasons).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{words.note}</span>
              <textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </label>
          </span>
        ) : null}
        <span className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {waiting || (one.status === 'hidden' && !one.notified) ? (
            <button
              type="button"
              className="btn btn--small"
              disabled={busy}
              aria-describedby={error ? errorId : undefined}
              onClick={() => void decide(true)}
            >
              {one.status === 'open'
                ? words.hide
                : one.status === 'answered'
                  ? words.stay
                  : words.sendAgain}
            </button>
          ) : null}
          {one.status !== 'kept' ? (
            <button
              type="button"
              className="btn btn--quiet btn--small"
              disabled={busy}
              aria-describedby={error ? errorId : undefined}
              onClick={() => void decide(false)}
            >
              {one.status === 'open' ? words.keep : words.restore}
            </button>
          ) : null}
        </span>
        <FieldError id={errorId} text={error} />
      </span>
    </li>
  );
}
