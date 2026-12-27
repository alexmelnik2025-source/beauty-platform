'use client';

import { useEffect, useState } from 'react';
import { useSession } from '@/components/Session';
import { ErrorBox, FieldError } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import type { SalonReport, StaffCommissions } from '@/lib/types';

/** What the owner typed, "45,5" or "45.5" → 45.5; '' → null; anything else → undefined. */
function parsePercent(text: string): number | null | undefined {
  const value = text.trim().replace(',', '.');
  if (value === '') return null;
  if (!/^\d{1,3}(\.\d)?$/.test(value)) return undefined;
  const percent = Number(value);
  return percent <= 100 ? percent : undefined;
}

/** V18: steps by monthly revenue are edited in the business app; here they are only shown. */
type StaffRates = StaffCommissions['staff'][number] & {
  ratePlan?: { steps: { percent: number }[] };
};

type Field = 'services' | 'products';
type Draft = Partial<Record<Field, string>>;

// Commission settings are independent of the selected reporting period.
export function useCommissionEditor() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState('');
  return { drafts, setDrafts, saving, setSaving };
}

/**
 * Task 374: "Prowizje" — only owners set each specialist's percents.
 * Owner 08.12.2026: only the settings are left here (the old table of amounts is gone — the
 * amounts are in "Wypłaty dla zespołu"), and besides the percent of the services there is a
 * separate percent of the products sold at the specialist's visits (0 = none).
 */
export function Commissions({
  editor,
  report,
  localeTag,
  onSaved,
}: {
  editor: ReturnType<typeof useCommissionEditor>;
  report: SalonReport;
  localeTag: string;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const session = useSession();
  // A "Specjalista Pro" with "Raporty" sees the salon's figures, not the percents' setting.
  const canView =
    report.scope === 'location' && (session.role === 'owner' || session.role === 'manager');
  const canSet = session.role === 'owner';
  const [list, setList] = useState<StaffRates[] | null>(null);
  const { drafts, setDrafts, saving, setSaving } = editor;
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  /**
   * Task 666 (owner's rule: errors at the field): the field whose percent is wrong — the error is
   * said under that row, the field gets the red frame; editing it takes the error away.
   */
  const [bad, setBad] = useState<{ staffId: string; field: Field } | null>(null);
  /**
   * Task 750 (owner's rule: errors where the action is): a refused "Zapisz" of a specialist's
   * percents is said under that specialist's row. The box stays only for a list that failed to load.
   */
  const [rowError, setRowError] = useState<{ staffId: string; text: string } | null>(null);
  const base = `/v1/organizations/${session.orgId}/locations/${session.location.id}/reports`;

  const typed = (percent: number) =>
    new Intl.NumberFormat(localeTag, { maximumFractionDigits: 1, useGrouping: false }).format(
      percent,
    );

  const range = (steps: { percent: number }[]) =>
    `${typed(steps[0]!.percent)}–${typed(steps[steps.length - 1]!.percent)}%`;

  function valueOf(s: StaffRates, key: Field) {
    const percent = key === 'services' ? s.commissionPercent : s.productCommissionPercent;
    return drafts[s.staffId]?.[key] ?? (percent === null ? '' : typed(percent));
  }

  useEffect(() => {
    if (!canView) return;
    let live = true;
    api<{ staff: StaffRates[] }>(`${base}/rate-steps`)
      .then((next) => {
        if (live) setList(next.staff);
      })
      .catch((err: unknown) => {
        if (live) setError(errorText(t, err));
      });
    return () => {
      live = false;
    };
  }, [base, canView]);

  if (!canView) return null;

  async function save(staffId: string) {
    if (!canSet || saving) return;
    const draft = drafts[staffId];
    if (!draft) return;
    const stepped = !!list?.find((s) => s.staffId === staffId)?.ratePlan;
    if ((stepped || draft.services === undefined) && draft.products === undefined) return;
    const commissionPercent = parsePercent(draft.services ?? '');
    const productCommissionPercent = parsePercent(draft.products ?? '');
    setError('');
    setRowError(null);
    setSaved('');
    if (!stepped && commissionPercent === undefined) return setBad({ staffId, field: 'services' });
    if (productCommissionPercent === undefined) return setBad({ staffId, field: 'products' });
    setBad(null);
    setSaving(staffId);
    try {
      const next = await api<StaffCommissions>(`${base}/commissions/${staffId}`, {
        method: 'PUT',
        body: {
          ...(stepped || draft.services === undefined ? {} : { commissionPercent }),
          // An empty products' field is 0 — no commission on products.
          ...(draft.products === undefined
            ? {}
            : { productCommissionPercent: productCommissionPercent ?? 0 }),
        },
      });
      // The answer has no steps: keep the ones already read.
      setList(next.staff.map((s) => ({ ...list?.find((old) => old.staffId === s.staffId), ...s })));
      setDrafts((current) => {
        const remaining = { ...current };
        delete remaining[staffId];
        return remaining;
      });
      setSaved(staffId);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        setBad({ staffId, field: 'services' });
      } else setRowError({ staffId, text: errorText(t, err) });
      if (err instanceof ApiError && err.code === 'COMMISSION_STEPS_SET') {
        // The steps were set in the app after this page was opened: show them instead of the field.
        const fresh = await api<{ staff: StaffRates[] }>(`${base}/rate-steps`).catch(() => null);
        if (fresh) {
          setList(fresh.staff);
          setDrafts((next) => ({
            ...next,
            [staffId]: { products: draft.products },
          }));
        }
      }
    } finally {
      setSaving('');
    }
  }

  function field(s: StaffRates, key: Field) {
    if (key === 'services' && s.ratePlan) {
      return (
        <span>
          {t.reports.commissionServices} {range(s.ratePlan.steps)}
        </span>
      );
    }
    if (!canSet) {
      const percent = key === 'services' ? s.commissionPercent : s.productCommissionPercent;
      return (
        <span>
          {key === 'services' ? t.reports.commissionServices : t.reports.commissionProducts}{' '}
          {percent === null ? t.reports.commissionNone : typed(percent) + '%'}
        </span>
      );
    }
    const id = `${key === 'services' ? 'commission' : 'product-commission'}-${s.staffId}`;
    const wrong = bad?.staffId === s.staffId && bad.field === key;
    return (
      <span className="commission-row__input" style={{ minWidth: 0, maxWidth: '100%' }}>
        <label id={`${id}-label`} htmlFor={id}>
          {key === 'services' ? t.reports.commissionServices : t.reports.commissionProducts}
        </label>
        <input
          style={{ minWidth: 0 }}
          id={id}
          inputMode="decimal"
          placeholder={key === 'services' ? t.reports.commissionNone : '0'}
          value={valueOf(s, key)}
          disabled={saving === s.staffId}
          aria-labelledby={`commission-name-${s.staffId} ${id}-label`}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `commission-${s.staffId}-error` : undefined}
          onChange={(e) => {
            setSaved('');
            if (bad?.staffId === s.staffId) setBad(null);
            if (rowError?.staffId === s.staffId) setRowError(null);
            const draft = drafts[s.staffId];
            setDrafts({ ...drafts, [s.staffId]: { ...draft, [key]: e.target.value } });
          }}
        />
        <span aria-hidden="true">%</span>
      </span>
    );
  }

  return (
    <section
      className="section print-hide"
      style={{ gridTemplateColumns: 'minmax(0,1fr)' }}
      data-testid="report-commissions"
    >
      <h2>{t.reports.commissions}</h2>
      <p className="small muted">{t.reports.commissionsHint}</p>
      {error ? <ErrorBox>{error}</ErrorBox> : null}
      {list ? (
        <ul className="commission-list" data-testid="commission-list">
          {list.map((s) => (
            <li key={s.staffId} className="commission-row">
              <span className="commission-row__name" id={`commission-name-${s.staffId}`}>
                {s.displayName}
                {s.active ? null : (
                  <span className="small muted"> · {t.reports.commissionInactive}</span>
                )}
              </span>
              {field(s, 'services')}
              {field(s, 'products')}
              {canSet && (
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={saving !== ''}
                  aria-describedby={
                    rowError?.staffId === s.staffId ? `commission-${s.staffId}-error` : undefined
                  }
                  onClick={() => void save(s.staffId)}
                >
                  {saving === s.staffId ? t.reports.commissionSaving : t.reports.commissionSave}
                </button>
              )}
              {saved === s.staffId ? (
                <span className="small" role="status">
                  {t.reports.commissionSaved}
                </span>
              ) : null}
              <FieldError
                id={`commission-${s.staffId}-error`}
                text={
                  bad?.staffId === s.staffId
                    ? t.reports.commissionInvalid
                    : rowError?.staffId === s.staffId
                      ? rowError.text
                      : undefined
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
      {canSet && <p className="small muted">{t.reports.commissionsSetHint}</p>}
    </section>
  );
}
