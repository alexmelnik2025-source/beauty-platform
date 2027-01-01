'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PageTitleHelp } from '@/components/PageTitleHelp';
import { useSession, useSalonTag } from '@/components/Session';
import { ErrorBox, FieldError, Sheet, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import type { Dict } from '@/lib/i18n/pl';
import { useSubmitLock } from '@/lib/submit-lock';
import type { HappyHours, Service, Staff } from '@/lib/types';
import { clockText, weekDays } from '@/lib/us';

type Rule = HappyHours['rules'][number];
type Draft = Omit<Rule, 'id'>;

const EMPTY: Draft = {
  weekdays: [],
  start: '10:00',
  end: '13:00',
  discountPercent: 20,
  kind: 'hours',
  lastMinuteHours: null,
  staffIds: [],
  serviceIds: [],
};

/** "pon., wt., śr." — short weekday names (ISO 1 = Monday) in the order of the week. */
function daysText(t: Dict, tag: string, timeZone: string, weekdays: number[]): string {
  if (weekdays.length === 7) return t.happyHours.everyDay;
  const short = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' });
  // 2024-01-01 was a Monday.
  return weekDays(timeZone)
    .filter((d) => weekdays.includes(d))
    .map((d) => short.format(new Date(Date.UTC(2024, 0, d))))
    .join(', ');
}

/** "00:00–24:00" — the whole day: a Last Minute rule without its own hours. */
const wholeDay = (r: Draft) => r.start === '00:00' && r.end === '24:00';

/**
 * Task Q7: one line per promotion — "−20% · wt. · 10:00–13:00" or
 * "−30% · Last Minute · do 3 godz. przed wizytą" (its own days and hours only when it has them).
 */
function ruleTitle(t: Dict, tag: string, timeZone: string, rule: Draft): string {
  if (rule.kind !== 'lastMinute') {
    return `−${rule.discountPercent}% · ${daysText(t, tag, timeZone, rule.weekdays)} · ${clockText(rule.start, tag)}–${clockText(rule.end, tag)}`;
  }
  const parts = [
    `−${rule.discountPercent}%`,
    'Last Minute',
    fill(t.happyHours.lastMinuteAhead, { n: String(rule.lastMinuteHours ?? 0) }),
  ];
  if (rule.weekdays.length < 7) parts.push(daysText(t, tag, timeZone, rule.weekdays));
  if (!wholeDay(rule)) parts.push(`${clockText(rule.start, tag)}–${clockText(rule.end, tag)}`);
  return parts.join(' · ');
}

/** Names of the chosen ones; nobody chosen = everyone. */
function namesText(ids: string[], all: { id: string; name: string }[], everyone: string): string {
  if (ids.length === 0) return everyone;
  const names = ids.map((id) => all.find((x) => x.id === id)?.name).filter(Boolean);
  return names.length > 0 ? names.join(', ') : everyone;
}

/**
 * Task 16, part 3: "Happy hours" — a lower price on chosen weekdays and hours, for chosen
 * specialists and services. The server applies it to new visits; clients see "−20%" at the
 * free times. Owner and manager only (the server checks it too).
 * Task Q6: the menu item and the page are "Promocje". Task Q7: "+ Dodaj promocję" offers two
 * kinds — "Godziny i dni" (the happy hours above) and "Last Minute" (booked online at most N
 * hours before the visit). Specialists and services are folded under one line.
 */
export default function HappyHoursPage() {
  const { t } = useI18n();
  const tag = useSalonTag();
  const timeZone = useSession().location.timezone;
  const { orgId, location } = useSession();
  const base = `/v1/organizations/${orgId}/locations/${location.id}`;
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [editing, setEditing] = useState<{ initial: Draft; index: number | null } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  /**
   * Task 744 (owner's rule: errors where the action is): a refused save is said in the open
   * "Dodaj promocję" / "Edytuj" sheet under "Zapisz" (before, it was a line at the top of the page,
   * hidden behind the sheet), and a refused "Tak, usuń" under that promotion's row. The top line
   * stays only for a page that failed to load.
   */
  const [sheetError, setSheetError] = useState('');
  const [rowError, setRowError] = useState<{ index: number; text: string } | null>(null);
  const { busy, lock, unlock } = useSubmitLock();

  const load = useCallback(async () => {
    try {
      const [h, s, st] = await Promise.all([
        api<HappyHours>(`${base}/happy-hours`),
        api<Service[]>(`${base}/services`),
        api<Staff[]>(`${base}/staff`),
      ]);
      setRules(h.rules);
      setServices(s);
      setStaff(st);
    } catch (err) {
      setError(errorText(t, err));
    }
  }, [base, t]);

  useEffect(() => {
    void load();
  }, [load]);

  /** The server keeps the whole list: every change sends all the rules. */
  async function saveAll(
    next: Draft[],
    message: string,
    removing: number | null = null,
  ): Promise<boolean> {
    if (!rules || !lock()) return false;
    setSheetError('');
    setRowError(null);
    setInfo('');
    try {
      const saved = await api<HappyHours>(`${base}/happy-hours`, {
        method: 'PUT',
        body: { rules: next, expectedRuleIds: rules.map((rule) => rule.id) },
      });
      setRules(saved.rules);
      setConflict(false);
      setInfo(message);
      return true;
    } catch (err) {
      let failure = errorText(t, err);
      if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
        failure = t.happyHours.conflict;
        try {
          const current = await api<HappyHours>(`${base}/happy-hours`);
          setRules(current.rules);
          setConfirmRemove(null);
          if (removing !== null) {
            setInfo(failure);
            return false;
          }
          // Every PUT regenerates all IDs. Never apply the draft by its old position.
          if (editing && editing.index !== null) {
            const matches = current.rules.flatMap(({ id: _id, ...draft }, i) =>
              JSON.stringify(draft) === JSON.stringify(editing.initial) ? [i] : [],
            );
            setEditing({ ...editing, index: matches.length === 1 ? matches[0]! : null });
          }
          setConflict(true);
        } catch (refreshError) {
          setConflict(false);
          failure += ' ' + errorText(t, refreshError);
        }
      }
      if (removing === null) setSheetError(failure);
      else setRowError({ index: removing, text: failure });
      return false;
    } finally {
      unlock();
    }
  }

  const drafts = (rules ?? []).map(({ id: _id, ...rest }) => rest);
  const staffNames = staff.map((s) => ({ id: s.id, name: s.displayName }));
  const serviceNames = services.map((s) => ({ id: s.id, name: s.name }));

  if (!rules) {
    return (
      <>
        <div className="page-head">
          <h1>{t.happyHours.title}</h1>
        </div>
        <div className="page">{error ? <ErrorBox>{error}</ErrorBox> : <Spinner />}</div>
      </>
    );
  }

  return (
    <>
      <PageTitleHelp
        id="promotions-help"
        title={t.happyHours.title}
        help={t.happyHours.hint}
        actions={
          <button
            type="button"
            className="btn btn--small"
            disabled={busy}
            onClick={() => {
              setInfo('');
              setSheetError('');
              setRowError(null);
              setEditing({ initial: EMPTY, index: null });
            }}
          >
            + {t.happyHours.add}
          </button>
        }
      />
      <div className="page">
        {info ? (
          <p className="note" role="status">
            {info}
          </p>
        ) : null}
        {rules.length === 0 ? <p className="note">{t.happyHours.empty}</p> : null}
        <ul className="list">
          {rules.map((rule, i) => (
            <li
              key={rule.id}
              className={`list-row${rowError?.index === i ? ' list-row--error' : ''}`}
            >
              <span className="grow">
                <strong>{ruleTitle(t, tag, timeZone, rule)}</strong>
                <span className="small muted">
                  {t.happyHours.staff}:{' '}
                  {namesText(rule.staffIds, staffNames, t.happyHours.allStaff)}
                </span>
                <span className="small muted">
                  {t.happyHours.services}:{' '}
                  {namesText(rule.serviceIds, serviceNames, t.happyHours.allServices)}
                </span>
              </span>
              {confirmRemove === i ? (
                <span className="row" role="group" aria-label={t.happyHours.removeAsk}>
                  <span className="small">{t.happyHours.removeAsk}</span>
                  <button
                    type="button"
                    className="btn btn--danger btn--small"
                    disabled={busy}
                    onClick={() => {
                      setConfirmRemove(null);
                      void saveAll(
                        drafts.filter((_, j) => j !== i),
                        t.happyHours.removed,
                        i,
                      );
                    }}
                  >
                    {t.happyHours.removeYes}
                  </button>
                  <button
                    type="button"
                    className="btn btn--quiet btn--small"
                    onClick={() => setConfirmRemove(null)}
                  >
                    {t.happyHours.removeNo}
                  </button>
                </span>
              ) : (
                <span className="row">
                  <button
                    type="button"
                    className="link-btn small"
                    disabled={busy}
                    aria-label={fill(t.happyHours.editOne, { n: String(i + 1) })}
                    onClick={() => {
                      setInfo('');
                      setSheetError('');
                      setRowError(null);
                      setEditing({ initial: drafts[i]!, index: i });
                    }}
                  >
                    {t.happyHours.edit}
                  </button>
                  <button
                    type="button"
                    className="link-btn small"
                    disabled={busy}
                    aria-label={fill(t.happyHours.removeOne, { n: String(i + 1) })}
                    aria-describedby={rowError?.index === i ? 'hh-remove-error' : undefined}
                    onClick={() => {
                      setRowError(null);
                      setConfirmRemove(i);
                    }}
                  >
                    {t.happyHours.remove}
                  </button>
                </span>
              )}
              {rowError?.index === i ? (
                <FieldError id="hh-remove-error" text={rowError.text} />
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      {editing !== null ? (
        <RuleSheet
          initial={editing.initial}
          currentRules={conflict ? rules : null}
          isNew={editing.initial === EMPTY}
          addSeparately={editing.initial !== EMPTY && editing.index === null}
          staff={staffNames}
          services={serviceNames}
          busy={busy}
          error={sheetError}
          onClose={() => {
            if (busy) return;
            setConflict(false);
            setSheetError('');
            setEditing(null);
          }}
          onSave={async (draft) => {
            const next =
              editing.index === null
                ? [...drafts, draft]
                : drafts.map((d, j) => (j === editing.index ? draft : d));
            if (await saveAll(next, t.happyHours.saved)) setEditing(null);
          }}
        />
      ) : null}
    </>
  );
}

type Problems = Partial<Record<'percent' | 'days' | 'hours' | 'ahead', string>>;

function RuleSheet({
  initial,
  isNew,
  addSeparately,
  currentRules,
  staff,
  services,
  busy,
  error,
  onClose,
  onSave,
}: {
  initial: Draft;
  isNew: boolean;
  addSeparately: boolean;
  currentRules: Rule[] | null;
  staff: { id: string; name: string }[];
  services: { id: string; name: string }[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<void>;
}) {
  const { t } = useI18n();
  const tag = useSalonTag();
  const timeZone = useSession().location.timezone;
  const [form, setForm] = useState<Draft>(initial);
  const [percent, setPercent] = useState(String(initial.discountPercent));
  const [ahead, setAhead] = useState(String(initial.lastMinuteHours ?? 3));
  const [problems, setProblems] = useState<Problems>({});
  const lastMinute = form.kind === 'lastMinute';

  const toggle = (list: string[], id: string, on: boolean) =>
    on ? [...list, id] : list.filter((x) => x !== id);

  function submit(e: FormEvent) {
    e.preventDefault();
    const discount = Number(percent);
    const hours = Number(ahead);
    const found: Problems = {};
    if (!Number.isInteger(discount) || discount < 1 || discount > 90) {
      found.percent = t.happyHours.badPercent;
    }
    if (lastMinute) {
      if (!Number.isInteger(hours) || hours < 1 || hours > 72) found.ahead = t.happyHours.badAhead;
    } else {
      if (form.weekdays.length === 0) found.days = t.happyHours.pickDays;
      if (
        // "24:00" (until midnight, set before) shows as 23:59 and is kept unless changed.
        !/^\d{2}:\d{2}$/.test(form.start) ||
        !/^\d{2}:\d{2}$/.test(form.end) ||
        form.start >= form.end
      ) {
        found.hours = t.happyHours.badHours;
      }
    }
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    if (lastMinute) {
      // A new Last Minute is every day, all day; an edited one keeps the days and hours it has.
      const keep = initial.kind === 'lastMinute';
      void onSave({
        ...form,
        discountPercent: discount,
        lastMinuteHours: hours,
        weekdays: keep ? initial.weekdays : [1, 2, 3, 4, 5, 6, 7],
        start: keep ? initial.start : '00:00',
        end: keep ? initial.end : '24:00',
      });
    } else {
      void onSave({
        ...form,
        discountPercent: discount,
        lastMinuteHours: null,
      });
    }
  }

  function setKind(kind: Draft['kind']) {
    setProblems({});
    if (kind === 'hours' && initial.kind === 'lastMinute') {
      // From a whole-day Last Minute to ordinary hours: start from the usual example.
      setForm({ ...form, kind, weekdays: [], start: EMPTY.start, end: EMPTY.end });
    } else {
      setForm({ ...form, kind });
    }
  }

  const who = `${namesText(form.staffIds, staff, t.happyHours.allStaff)} · ${namesText(
    form.serviceIds,
    services,
    t.happyHours.allServices,
  )}`;

  return (
    <Sheet title={isNew ? t.happyHours.add : t.happyHours.edit} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <fieldset className="field">
          <legend>{t.happyHours.kind}</legend>
          <div className="kind-choice">
            <label className="check">
              <input
                type="radio"
                name="kind"
                checked={!lastMinute}
                onChange={() => setKind('hours')}
              />
              <span>
                {t.happyHours.kindHours}
                <small className="muted remember-hint">{t.happyHours.kindHoursHint}</small>
              </span>
            </label>
            <label className="check">
              <input
                type="radio"
                name="kind"
                checked={lastMinute}
                onChange={() => setKind('lastMinute')}
              />
              <span>
                Last Minute
                <small className="muted remember-hint">{t.happyHours.kindLastMinuteHint}</small>
              </span>
            </label>
          </div>
        </fieldset>
        <label className="field">
          <span>{t.happyHours.percent}</span>
          <input
            inputMode="numeric"
            pattern="[0-9]{1,2}"
            required
            value={percent}
            aria-invalid={problems.percent ? true : undefined}
            aria-describedby={problems.percent ? 'hh-percent-error' : undefined}
            onChange={(e) => setPercent(e.target.value)}
          />
          <FieldError id="hh-percent-error" text={problems.percent} />
        </label>
        {lastMinute ? (
          <label className="field">
            <span>{t.happyHours.ahead}</span>
            <input
              inputMode="numeric"
              pattern="[0-9]{1,2}"
              required
              value={ahead}
              aria-invalid={problems.ahead ? true : undefined}
              aria-describedby={problems.ahead ? 'hh-ahead-error' : 'hh-ahead-hint'}
              onChange={(e) => setAhead(e.target.value)}
            />
            <small id="hh-ahead-hint" className="muted">
              {t.happyHours.aheadHint}
            </small>
            <FieldError id="hh-ahead-error" text={problems.ahead} />
          </label>
        ) : (
          <>
            <fieldset
              className="field"
              aria-describedby={problems.days ? 'hh-days-error' : undefined}
            >
              <legend>{t.happyHours.days}</legend>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {weekDays(timeZone).map((day) => (
                  <label key={day} className="check">
                    <input
                      type="checkbox"
                      checked={form.weekdays.includes(day)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          weekdays: e.target.checked
                            ? [...form.weekdays, day].sort((a, b) => a - b)
                            : form.weekdays.filter((d) => d !== day),
                        })
                      }
                    />
                    <span>{t.weekdays[day - 1]}</span>
                  </label>
                ))}
              </div>
              <FieldError id="hh-days-error" text={problems.days} />
            </fieldset>
            <div>
              <div className="row">
                <label className="field grow">
                  <span>{t.happyHours.from}</span>
                  <input
                    type="time"
                    step={300}
                    required
                    value={form.start}
                    aria-invalid={problems.hours ? true : undefined}
                    aria-describedby={problems.hours ? 'hh-hours-error' : undefined}
                    onChange={(e) => setForm({ ...form, start: e.target.value })}
                  />
                </label>
                <label className="field grow">
                  <span>{t.happyHours.to}</span>
                  <input
                    type="time"
                    step={300}
                    required
                    value={form.end === '24:00' ? '23:59' : form.end}
                    aria-invalid={problems.hours ? true : undefined}
                    aria-describedby={problems.hours ? 'hh-hours-error' : undefined}
                    onChange={(e) => setForm({ ...form, end: e.target.value })}
                  />
                </label>
              </div>
              <FieldError id="hh-hours-error" text={problems.hours} />
            </div>
          </>
        )}
        <details className="promo-more">
          <summary>
            {t.happyHours.whoFor} <span className="muted small">{who}</span> ▸
          </summary>
          <fieldset className="section" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend>
              <h3>{t.happyHours.staff}</h3>
            </legend>
            {staff.map((s) => (
              <label key={s.id} className="check">
                <input
                  type="checkbox"
                  checked={form.staffIds.includes(s.id)}
                  onChange={(e) =>
                    setForm({ ...form, staffIds: toggle(form.staffIds, s.id, e.target.checked) })
                  }
                />
                <span>{s.name}</span>
              </label>
            ))}
            <small className="muted">{t.happyHours.noneMeansAll}</small>
          </fieldset>
          <fieldset className="section" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend>
              <h3>{t.happyHours.services}</h3>
            </legend>
            {services.map((s) => (
              <label key={s.id} className="check">
                <input
                  type="checkbox"
                  checked={form.serviceIds.includes(s.id)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      serviceIds: toggle(form.serviceIds, s.id, e.target.checked),
                    })
                  }
                />
                <span>{s.name}</span>
              </label>
            ))}
            <small className="muted">{t.happyHours.noneMeansAll}</small>
          </fieldset>
        </details>
        {lastMinute &&
        initial.kind === 'lastMinute' &&
        (initial.weekdays.length < 7 || !wholeDay(initial)) ? (
          <p className="small muted">
            {daysText(t, tag, timeZone, initial.weekdays)} · {clockText(initial.start, tag)}–
            {clockText(initial.end, tag)}
          </p>
        ) : null}
        <p className="small muted">{t.happyHours.onlyNew}</p>
        {currentRules && (
          <div className="small" style={{ overflowWrap: 'anywhere' }}>
            <strong>{t.happyHours.title}</strong>
            {currentRules.length === 0 && <p>{t.happyHours.empty}</p>}
            {currentRules.map((rule) => (
              <p key={rule.id}>
                {ruleTitle(t, tag, timeZone, rule)} ·{' '}
                {namesText(rule.staffIds, staff, t.happyHours.allStaff)} ·{' '}
                {namesText(rule.serviceIds, services, t.happyHours.allServices)}
              </p>
            ))}
          </div>
        )}
        <button
          className="btn btn--block"
          disabled={busy}
          aria-describedby={error ? 'hh-save-error' : undefined}
        >
          {addSeparately ? t.happyHours.add : t.common.save}
        </button>
        <FieldError id="hh-save-error" text={error} />
      </form>
    </Sheet>
  );
}
