'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AuditLog } from '@beauty/api-client';
import { useSession, useSalonTag } from '@/components/Session';
import { ErrorBox, FieldError, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatDay } from '@/lib/time';
import { isTwelveHour } from '@/lib/us';

type Entry = AuditLog['items'][number];

/**
 * Task 23: "Dziennik zmian" (owner only) — who changed services, the team, schedules,
 * permissions, clients, loyalty and settings, and when. Newest first, 50 at a time.
 */
export default function HistoryPage() {
  const { t } = useI18n();
  const tag = useSalonTag();
  const { orgId, location } = useSession();
  const [items, setItems] = useState<Entry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /**
   * Task 802 (owner's rule: errors where the action is): a refused "Pokaż starsze" is said under
   * that button at the bottom of the log, not at the top of the page where nobody looking at the
   * button sees it; the entries already shown stay.
   */
  const [moreError, setMoreError] = useState('');

  const load = useCallback(
    async (before?: string) => {
      setBusy(true);
      setMoreError('');
      try {
        const page = await api<AuditLog>(`/v1/organizations/${orgId}/audit-log`, {
          query: { limit: 50, ...(before ? { before } : {}) },
        });
        setItems((prev) => (before && prev ? [...prev, ...page.items] : page.items));
        setNext(page.next);
        if (!before) setError('');
      } catch (err) {
        if (before) setMoreError(errorText(t, err));
        else setError(errorText(t, err));
      } finally {
        setBusy(false);
      }
    },
    [orgId, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const when = new Intl.DateTimeFormat(tag, {
    timeZone: location.timezone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: isTwelveHour(tag) ? 'numeric' : '2-digit',
    minute: '2-digit',
  });
  const actions = t.history.actions;
  const exportDate = new Intl.DateTimeFormat(tag, { timeZone: 'UTC' });

  return (
    <>
      <div className="page-head">
        <h1>{t.history.title}</h1>
      </div>
      <div className="page">
        <p className="small muted">{t.history.hint}</p>
        <ErrorBox>{error}</ErrorBox>
        {items === null ? (
          error ? null : (
            <Spinner />
          )
        ) : items.length === 0 ? (
          <p className="note">{t.history.empty}</p>
        ) : (
          <ul className="list history-log">
            {items.map((e) => (
              <li key={e.id} className="list-row">
                <span className="grow">
                  <strong>
                    {actions[e.action] ?? e.action}
                    {e.entityName ? `: ${e.entityName}` : ''}
                  </strong>
                  <span className="small muted">
                    {e.actor?.name ?? t.history.system} · {when.format(new Date(e.at))}
                    {e.date
                      ? ` · ${fill(t.history.day, { date: formatDay(e.date, tag, { short: true }) })}`
                      : ''}
                    {e.visitExport && (
                      <>
                        {' · '}
                        {exportDate.formatRange(
                          new Date(e.visitExport.from),
                          new Date(e.visitExport.to),
                        )}
                        {' · '}
                        {fill(t.history.exportRows, { count: String(e.visitExport.count) })}
                      </>
                    )}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {next ? (
          <div>
            <button
              type="button"
              className="btn btn--quiet btn--block"
              disabled={busy}
              aria-describedby={moreError ? 'history-more-error' : undefined}
              onClick={() => void load(next)}
            >
              {t.history.more}
            </button>
            <FieldError id="history-more-error" text={moreError} />
          </div>
        ) : null}
      </div>
    </>
  );
}
