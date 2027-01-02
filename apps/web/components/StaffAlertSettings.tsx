'use client';

import { useEffect, useState } from 'react';
import { useSession, useSalonTag } from '@/components/Session';
import { ErrorBox, FieldError } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { useSubmitLock } from '@/lib/submit-lock';
import { currencySymbol } from '@/lib/time';
import type { StaffAlertSettings as Settings } from '@/lib/types';

const SWITCHES = [
  'morningSummary',
  'unclosedVisits',
  'awaitingApproval',
  'lowStock',
  'shopOrders',
  'newReviews',
  'syncFailure',
  'monthlySummary',
  'masterStatement',
  'noShowRebookOffer',
] as const;
/** AU-C3: «Zamknij kasę» warns from this difference on (the salon's currency). */
const TILL_LIMITS = [5, 10, 20, 50, 100];
const HOURS = [1, 2, 3, 4, 6, 8, 12, 24];

/**
 * Automation (owner 08.12.2026): «Ustawienia powiadomień» — which alerts the app sends the
 * people of the salon by itself (each also a row in this list). Folded under the feed; owners,
 * managers and a «Specjalista Pro» with salon settings see it.
 */
export function StaffAlertSettings() {
  const { t } = useI18n();
  const tag = useSalonTag();
  const { orgId, location } = useSession();
  const base = `/v1/organizations/${orgId}/locations/${location.id}`;
  const words = t.notifications.settings;
  const [form, setForm] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const { busy, lock, unlock } = useSubmitLock();

  useEffect(() => {
    api<Settings>(`${base}/staff-alert-settings`)
      .then(setForm)
      .catch((err) => setError(errorText(t, err)));
  }, [base, t]);

  async function save(current: Settings) {
    if (!lock()) return;
    setSaveError('');
    setSaved(false);
    try {
      setForm(
        await api<Settings>(`${base}/staff-alert-settings`, {
          method: 'PUT',
          body: {
            version: current.version,
            morningSummary: current.morningSummary,
            unclosedVisits: current.unclosedVisits,
            syncFailure: current.syncFailure,
            lowStock: current.lowStock,
            shopOrders: current.shopOrders,
            newReviews: current.newReviews,
            awaitingApproval: current.awaitingApproval,
            awaitingApprovalHours: current.awaitingApprovalHours,
            tillDifferenceGrosze: current.tillDifferenceGrosze,
            monthlySummary: current.monthlySummary,
            masterStatement: current.masterStatement,
            noShowRebookOffer: current.noShowRebookOffer,
          },
        }),
      );
      setSaved(true);
    } catch (err) {
      setSaveError(errorText(t, err));
    } finally {
      unlock();
    }
  }

  return (
    <details className="section">
      <summary>
        <strong>{words.title}</strong>
      </summary>
      {form === null ? (
        <ErrorBox>{error}</ErrorBox>
      ) : (
        <form
          className="form"
          aria-label={words.title}
          onSubmit={(e) => {
            e.preventDefault();
            void save(form);
          }}
        >
          <p className="small muted">{words.hint}</p>
          {SWITCHES.map((key) => (
            <div key={key} className="stack">
              <label className="check">
                <input
                  type="checkbox"
                  checked={form[key]}
                  onChange={(e) => {
                    setForm({ ...form, [key]: e.target.checked });
                    setSaved(false);
                    setSaveError('');
                  }}
                />
                <span>{words[key]}</span>
              </label>
              {key === 'awaitingApproval' && form.awaitingApproval ? (
                <label className="field">
                  <span>{words.after}</span>
                  <select
                    value={form.awaitingApprovalHours}
                    onChange={(e) => {
                      setForm({ ...form, awaitingApprovalHours: Number(e.target.value) });
                      setSaved(false);
                    }}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>
                        {fill(words.hours, { n: String(h) })}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {key === 'noShowRebookOffer' ? (
                <span className="small muted">{words.noShowRebookOfferHint}</span>
              ) : null}
            </div>
          ))}
          <label className="field">
            <span>{words.tillDifference}</span>
            <select
              value={form.tillDifferenceGrosze}
              onChange={(e) => {
                setForm({ ...form, tillDifferenceGrosze: Number(e.target.value) });
                setSaved(false);
              }}
            >
              {TILL_LIMITS.map((amount) => (
                <option key={amount} value={amount * 100}>
                  {fill(words.tillDifferenceValue, {
                    amount: String(amount),
                    currency: currencySymbol(location.currency, tag),
                  })}
                </option>
              ))}
            </select>
          </label>
          {saved ? (
            <p className="note" role="status">
              {words.saved}
            </p>
          ) : null}
          <button
            className="btn btn--primary"
            disabled={busy}
            aria-describedby={saveError ? 'staff-alert-settings-error' : undefined}
          >
            {words.save}
          </button>
          <FieldError id="staff-alert-settings-error" text={saveError} />
        </form>
      )}
    </details>
  );
}
