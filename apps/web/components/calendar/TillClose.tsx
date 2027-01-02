'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FieldError } from '@/components/ui';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { salesTaxWords } from '@/lib/sales-tax';
import { currencyLabel, formatPrice, formatMoment } from '@/lib/time';
import type { TillCheck as TillCheckView, TillClose as TillCloseView } from '@/lib/types';
import { parseTip } from './TipField';
import { useSalonTag, decimalMark } from '../Session';

/**
 * Task 232: "Zamknij kasę" in "Kasa dnia" — the owner or a manager types the cash counted in
 * the till at the end of the day; the app puts it beside what should be there and shows what
 * is missing or extra. Counting again replaces it. The server lets only owners and managers
 * see or save it, so the strip shows it only for the whole salon.
 * Task 236: "Wpłata / wypłata" — cash put into or taken out of the till, with the reason; the
 * till should then hold the cash visits plus what was put in minus what was taken out.
 * Task 554: "Sprawdzono z terminalem i kontem" — a mark at the close that the payments not in
 * cash of the day were checked.
 */
export function TillClose(props: TillPartProps) {
  const { base, view, currency } = props;
  return (
    <>
      <TillMovements {...props} />
      <TillCount {...props} />
      <OtherPayments view={view} currency={currency} />
      {view.close ? <TillCheck base={base} view={view} currency={currency} /> : null}
    </>
  );
}

/** Task 669: the till forms' fields that can show an error under them. */
type TillField = 'amount' | 'note';

/**
 * Task 669: the fields the server's validation answer is about (`amountGrosze` /
 * `countedCashGrosze` is the amount); empty when it is about something else.
 */
function tillFieldsOf(err: unknown): TillField[] {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return [];
  if (!Array.isArray(err.details)) return [];
  const paths = (err.details as { path?: string }[]).map((d) => String(d.path ?? ''));
  const fields: TillField[] = [];
  if (paths.some((p) => p === 'amountGrosze' || p === 'countedCashGrosze')) fields.push('amount');
  if (paths.includes('note')) fields.push('note');
  return fields;
}

/** Task 669: an input and the short error under it, kept together in the till's row. */
function TillInput({
  errorId,
  error,
  children,
}: {
  errorId: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <span className="till-close__field">
      {children}
      <FieldError id={errorId} text={error} />
    </span>
  );
}

/** One part of the day's till; `view` is the till of the day shown. */
interface TillPartProps {
  timeZone: string;
  base: string;
  view: TillCloseView;
  currency: string;
  onChange: (view: TillCloseView) => void;
}

function useMoney(currency: string) {
  const tag = useSalonTag();
  return (hundredths: number) => formatPrice(hundredths, currency, tag);
}

/**
 * "Powinno być w kasie: …" when cash was put in or taken out or vouchers were sold for cash, else
 * the cash visits; tasks 546–547: vouchers sold for cash and visits paid with vouchers; task 615:
 * the products sold at the cash visits (already in the visits' cash).
 */
function ExpectedLine({ view, currency }: { view: TillCloseView; currency: string }) {
  const { t, locale } = useI18n();
  const money = useMoney(currency);
  return (
    <>
      <span className="small muted">
        {view.movements.length > 0 || view.vouchersCashGrosze > 0
          ? fill(t.calendar.tillShouldBe, {
              sum: money(view.expectedCashGrosze),
              visits: money(view.visitsCashGrosze),
              in: money(view.cashInGrosze),
              out: money(view.cashOutGrosze),
            })
          : fill(t.calendar.tillExpected, { sum: money(view.visitsCashGrosze) })}
      </span>
      {view.vouchersCashGrosze > 0 ? (
        <span className="small muted till-close__line">
          {fill(t.calendar.tillVouchersSold, { sum: money(view.vouchersCashGrosze) })}
        </span>
      ) : null}
      {view.visitsProductsGrosze > 0 ? (
        <span className="small muted till-close__line" data-testid="till-products">
          {fill(t.calendar.tillVisitsProducts, { sum: money(view.visitsProductsGrosze) })}
        </span>
      ) : null}
      {view.salesTaxCashGrosze ? (
        <span className="small muted till-close__line" data-testid="till-tax">
          {fill(salesTaxWords(locale).inCash, { amount: money(view.salesTaxCashGrosze) })}
        </span>
      ) : null}
      {view.visitsVoucherGrosze > 0 ? (
        <span className="small muted till-close__line">
          {fill(t.calendar.tillVisitsVouchers, { sum: money(view.visitsVoucherGrosze) })}
        </span>
      ) : null}
    </>
  );
}

/**
 * Task 552: what the day brought not in cash — card, BLIK, transfer, other (visits without the
 * part paid with gift vouchers, plus vouchers sold that way) — to check with the card terminal
 * and the bank account at the end of the day.
 */
function OtherPayments({ view, currency }: { view: TillCloseView; currency: string }) {
  const { t } = useI18n();
  const money = useMoney(currency);
  if (view.otherPayments.length === 0 && !view.bonusesGrosze) return null;
  return (
    <span className="small muted till-close__line" data-testid="till-other">
      {view.bonusesGrosze ? (
        <span>
          {t.loyalty.bonusTender} {money(view.bonusesGrosze)}{' '}
        </span>
      ) : null}
      {view.otherPayments.length ? t.calendar.tillOther : ''}{' '}
      {view.otherPayments
        .map((row) => {
          const parts = [
            row.visits > 0 ? fill(t.calendar.tillOtherVisits, { n: String(row.visits) }) : null,
            row.vouchers > 0
              ? fill(t.calendar.tillOtherVouchers, { n: String(row.vouchers) })
              : null,
          ].filter(Boolean);
          return fill(t.calendar.tillOtherRow, {
            method: t.appointment.paymentMethods[row.method],
            sum: money(row.totalGrosze),
            parts: parts.join(', '),
            // Orders collected from the shop have neither visits nor vouchers to count.
          }).replace(' ()', '');
        })
        .join(' · ')}
    </span>
  );
}

function tillTime(instant: string, tag: string, timeZone: string) {
  return formatMoment(instant, timeZone, tag);
}

function readTill(base: string, date: string) {
  return api<TillCloseView>(base + '/reports/till-close', { query: { date } });
}

function uncertain(error: unknown) {
  return error instanceof ApiError && (error.status === 0 || error.status >= 500);
}

/** Task 236: the day's cash put in / taken out, "Wpłata / wypłata" and removing a mistake. */
function TillMovements({ base, view, currency, timeZone, onChange }: TillPartProps) {
  const { t } = useI18n();
  const tag = useSalonTag();
  const money = useMoney(currency);
  const amountId = useId();
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'in' | 'out'>('out');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Task 669 (owner's rule: errors at the field): an empty amount or reason when saving, and the
   * server's answer about a field, are said under that field; editing it takes the error away.
   */
  const [problems, setProblems] = useState<TillField[]>([]);
  const amountRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const date = view.date;

  useEffect(() => setOpen(false), [date]);

  const parsed = amount.trim() === '' ? null : parseTip(amount);
  const amountBad = amount.trim() !== '' && (parsed === null || parsed === 0);

  const run = async (call: () => Promise<TillCloseView>, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setProblems([]);
    try {
      onChange(await call());
      after?.();
    } catch (e) {
      const fields = tillFieldsOf(e);
      setProblems(fields);
      if (fields.length === 0) setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    const wrong: TillField[] = [];
    if (parsed === null || parsed === 0) wrong.push('amount');
    if (note.trim() === '') wrong.push('note');
    if (wrong.length > 0) {
      setError(null);
      setProblems(wrong);
      (wrong[0] === 'amount' ? amountRef : noteRef).current?.focus();
      return;
    }
    if (parsed !== null) void save(parsed);
  };

  // An identical row can belong to another cashier. Only the server can confirm a retry.
  const pending = useRef<{ snapshot: string; key: string } | null>(null);
  const save = (amountGrosze: number) =>
    run(
      async () => {
        const body = { date, kind, amountGrosze, note: note.trim() };
        const snapshot = JSON.stringify(body);
        if (pending.current?.snapshot !== snapshot) {
          pending.current = { snapshot, key: newIdempotencyKey() };
        }
        try {
          const saved = await api<TillCloseView>(`${base}/reports/till-movements`, {
            method: 'POST',
            body,
            idempotencyKey: pending.current.key,
          });
          pending.current = null;
          return saved;
        } catch (e) {
          if (uncertain(e)) {
            const latest = await readTill(base, date).catch(() => null);
            if (latest) onChange(latest);
          }
          throw e;
        }
      },
      () => setOpen(false),
    );

  const start = () => {
    pending.current = null;
    setKind('out');
    setAmount('');
    setNote('');
    setError(null);
    setProblems([]);
    setOpen(true);
  };

  const amountError = amountBad || problems.includes('amount') ? t.calendar.tillInvalid : undefined;
  const noteError = problems.includes('note') ? t.onboarding.fieldRequired : undefined;

  const rowText = (m: TillCloseView['movements'][number]) =>
    `${fill(m.kind === 'in' ? t.calendar.tillMoveInRow : t.calendar.tillMoveOutRow, {
      sum: money(m.amountGrosze),
    })} · ${m.voucherRefund ? t.daySummary.voucher + ' · ' + t.vouchers.statusCancelled : m.note}`;

  return (
    <>
      {view.movements.length > 0 ? (
        <ul className="till-moves" aria-label={t.calendar.tillMoves} data-testid="till-moves">
          {view.movements.map((m) => (
            <li key={m.id}>
              <span>{rowText(m)}</span>{' '}
              <span className="muted small">
                (
                {fill(t.calendar.tillClosedBy, {
                  name: m.createdByName,
                  time: tillTime(m.createdAt, tag, timeZone),
                })}
                )
              </span>{' '}
              {m.voucherCode || m.voucherRefund ? null : (
                <button
                  type="button"
                  className="btn btn--quiet btn--small"
                  disabled={busy}
                  aria-label={fill(t.calendar.tillMoveRemoveLabel, { what: rowText(m) })}
                  onClick={() =>
                    void run(() =>
                      api<TillCloseView>(`${base}/reports/till-movements/${m.id}`, {
                        method: 'DELETE',
                      }),
                    )
                  }
                >
                  {t.calendar.tillMoveRemove}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <form
          className="till-close"
          data-testid="till-move-form"
          aria-label={t.calendar.tillMove}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset className="till-moves__kind">
            <legend className="visually-hidden">{t.calendar.tillMove}</legend>
            {(['out', 'in'] as const).map((k) => (
              <label key={k} className="small">
                <input
                  type="radio"
                  name={`${noteId}-kind`}
                  checked={kind === k}
                  onChange={() => setKind(k)}
                />{' '}
                {k === 'in' ? t.calendar.tillMoveIn : t.calendar.tillMoveOut}
              </label>
            ))}
          </fieldset>
          <label className="small" htmlFor={amountId}>
            {t.calendar.tillMoveAmount} ({currencyLabel(currency)})
          </label>
          <TillInput errorId={`${amountId}-error`} error={amountError}>
            <input
              id={amountId}
              ref={amountRef}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={amount}
              aria-invalid={amountError ? true : undefined}
              aria-describedby={amountError ? `${amountId}-error` : undefined}
              onChange={(e) => {
                setAmount(e.target.value);
                setProblems((p) => p.filter((f) => f !== 'amount'));
              }}
              style={{ maxWidth: 120 }}
              autoFocus
            />
          </TillInput>
          <label className="small" htmlFor={noteId}>
            {t.calendar.tillMoveNote}
          </label>
          <TillInput errorId={`${noteId}-error`} error={noteError}>
            <input
              id={noteId}
              ref={noteRef}
              maxLength={200}
              placeholder={t.calendar.tillMoveHint}
              value={note}
              aria-invalid={noteError ? true : undefined}
              aria-describedby={noteError ? `${noteId}-error` : undefined}
              onChange={(e) => {
                setNote(e.target.value);
                setProblems((p) => p.filter((f) => f !== 'note'));
              }}
              style={{ maxWidth: 260 }}
            />
          </TillInput>
          <button type="submit" className="btn btn--small" disabled={busy}>
            {t.calendar.tillSave}
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--small"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            {t.calendar.tillCancel}
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="btn btn--quiet btn--small"
          data-testid="till-move"
          onClick={start}
        >
          {t.calendar.tillMove}
        </button>
      )}
      {error ? (
        <span className="small" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

/** Task 232: "Zamknij kasę" / the closed till / "Policz ponownie". */
function TillCount({ base, view, currency, timeZone, onChange }: TillPartProps) {
  const { t } = useI18n();
  const tag = useSalonTag();
  const amountId = useId();
  const noteId = useId();
  const cardId = useId();
  const date = view.date;
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  /** AU-C3: the card terminal's total of the day, put beside the card payments (optional). */
  const [cardTotal, setCardTotal] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Task 669: as in "Wpłata / wypłata" — an empty amount and the server's field answer at the field. */
  const [problems, setProblems] = useState<TillField[]>([]);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => setOpen(false), [date]);

  const money = (hundredths: number) => formatPrice(hundredths, currency, tag);
  const parsed = amount.trim() === '' ? null : parseTip(amount);
  const parsedCard = cardTotal.trim() === '' ? null : parseTip(cardTotal);
  const paidByCard = view.otherPayments.some((p) => p.method === 'card');
  const close = view.close;
  const [openedAt, setOpenedAt] = useState<string>();
  const conflict = close !== null && close.closedAt !== openedAt;
  const savedCash = useRef<string | null>(null);
  const cardRef = useRef<HTMLInputElement>(null);
  const invalidCard = paidByCard && cardTotal.trim() !== '' && parsedCard === null;
  // Task 554: "Sprawdzono z terminalem i kontem" only when the day brought something not in cash.
  const nonCash = view.otherPayments.length > 0;
  const [checked, setChecked] = useState(false);

  const start = () => {
    savedCash.current = null;
    setOpenedAt(close?.closedAt);
    setAmount(
      close ? (close.countedCashGrosze / 100).toFixed(2).replace('.', decimalMark(tag)) : '',
    );
    setNote(close?.note ?? '');
    setCardTotal('');
    setChecked(close?.nonCashChecked ?? false);
    setError(null);
    setProblems([]);
    setOpen(true);
  };

  const save = async () => {
    if (busy || conflict) return;
    if (parsed === null) {
      setError(null);
      setProblems(['amount']);
      amountRef.current?.focus();
      return;
    }
    if (invalidCard) {
      cardRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    setProblems([]);
    try {
      // The calendar may not have refreshed since the cashier started counting.
      const current = await readTill(base, date);
      if (current.close?.closedAt !== openedAt) {
        onChange(current);
        return;
      }
      const body = {
        date,
        countedCashGrosze: parsed,
        note: note.trim() || null,
        ...(nonCash ? { nonCashChecked: checked } : {}),
      };
      // If only the terminal request failed, retry just that part unless cash was edited.
      const snapshot = JSON.stringify(body);
      const saved =
        savedCash.current === snapshot
          ? current
          : await api<TillCloseView>(`${base}/reports/till-close`, {
              method: 'PUT',
              body: { ...body, expectedClosedAt: openedAt ?? null },
            });
      savedCash.current = snapshot;
      setOpenedAt(saved.close?.closedAt);
      // AU-C3: only a check of the terminal — it changes no money.
      if (paidByCard && parsedCard !== null) {
        try {
          await api(`${base}/till-check/card`, {
            method: 'PUT',
            body: { date, countedCardGrosze: parsedCard },
          });
        } catch (e) {
          onChange(saved);
          throw e;
        }
      }
      onChange(saved);
      setOpen(false);
    } catch (e) {
      if (
        uncertain(e) ||
        (e instanceof ApiError && e.status === 409 && e.code === 'VERSION_CONFLICT')
      ) {
        const latest = await readTill(base, date).catch(() => null);
        if (latest) onChange(latest);
      }
      const fields = tillFieldsOf(e);
      setProblems(fields);
      if (fields.length === 0) setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  if (open) {
    const amountError =
      (amount.trim() !== '' && parsed === null) || problems.includes('amount')
        ? t.calendar.tillInvalid
        : undefined;
    const noteError = problems.includes('note') ? t.errors.VALIDATION_ERROR : undefined;
    return (
      <form
        className="till-close"
        data-testid="till-close-form"
        aria-label={t.calendar.tillClose}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <ExpectedLine view={view} currency={currency} />
        <label className="small" htmlFor={amountId}>
          {t.calendar.tillCounted} ({currencyLabel(currency)})
        </label>
        <TillInput errorId={`${amountId}-error`} error={amountError}>
          <input
            id={amountId}
            ref={amountRef}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={amount}
            aria-invalid={amountError ? true : undefined}
            aria-describedby={amountError ? `${amountId}-error` : undefined}
            onChange={(e) => {
              setAmount(e.target.value);
              setProblems((p) => p.filter((f) => f !== 'amount'));
            }}
            style={{ maxWidth: 140 }}
            autoFocus
          />
        </TillInput>
        <label className="small" htmlFor={noteId}>
          {t.calendar.tillNote}
        </label>
        <TillInput errorId={`${noteId}-error`} error={noteError}>
          <input
            id={noteId}
            maxLength={500}
            value={note}
            aria-invalid={noteError ? true : undefined}
            aria-describedby={noteError ? `${noteId}-error` : undefined}
            onChange={(e) => {
              setNote(e.target.value);
              setProblems((p) => p.filter((f) => f !== 'note'));
            }}
            style={{ maxWidth: 260 }}
          />
        </TillInput>
        {paidByCard ? (
          <>
            <label className="small" htmlFor={cardId}>
              {t.tillCheck.card} ({currencyLabel(currency)})
            </label>
            <TillInput
              errorId={`${cardId}-error`}
              error={invalidCard ? t.calendar.tillInvalid : undefined}
            >
              <input
                id={cardId}
                ref={cardRef}
                aria-invalid={invalidCard || undefined}
                aria-describedby={invalidCard ? `${cardId}-error` : undefined}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                data-testid="till-card-total"
                value={cardTotal}
                onChange={(e) => setCardTotal(e.target.value)}
                style={{ maxWidth: 140 }}
              />
            </TillInput>
          </>
        ) : null}
        {nonCash ? (
          <label className="small">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            {t.calendar.tillNonCashChecked}
          </label>
        ) : null}
        <button type="submit" className="btn btn--small" disabled={busy || conflict}>
          {t.calendar.tillSave}
        </button>
        <button
          type="button"
          className="btn btn--quiet btn--small"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          {t.calendar.tillCancel}
        </button>
        {conflict ? (
          <span className="small" role="alert">
            {t.calendar.tillClosed}:{' '}
            {fill(t.calendar.tillClosedBy, {
              name: close.closedByName,
              time: tillTime(close.closedAt, tag, timeZone),
            })}{' '}
            · {money(close.countedCashGrosze)}
            {close.note ? ` · ${close.note}` : null}
          </span>
        ) : error ? (
          <span className="small" role="alert">
            {error}
          </span>
        ) : null}
      </form>
    );
  }

  if (!close) {
    return (
      <button
        type="button"
        className="btn btn--quiet btn--small"
        data-testid="till-close"
        onClick={start}
      >
        {t.calendar.tillClose}
      </button>
    );
  }

  const diff = close.differenceGrosze;
  const changed = close.expectedCashGrosze !== view.expectedCashGrosze;
  return (
    <span className="till-close" data-testid="till-closed">
      <strong>{t.calendar.tillClosed}:</strong>{' '}
      {fill(t.calendar.tillCountedOf, {
        counted: money(close.countedCashGrosze),
        expected: money(close.expectedCashGrosze),
      })}{' '}
      <span className={diff < 0 ? 'till-close__missing' : undefined} data-testid="till-diff">
        {diff === 0
          ? t.calendar.tillMatches
          : fill(diff < 0 ? t.calendar.tillMissing : t.calendar.tillSurplus, {
              sum: money(Math.abs(diff)),
            })}
      </span>
      {close.note ? <span className="muted"> · {close.note}</span> : null}
      {close.nonCashChecked ? (
        <span className="muted" data-testid="till-noncash-checked">
          {' '}
          · ✓ {t.calendar.tillNonCashCheckedDone}
        </span>
      ) : null}
      <span className="muted small">
        {' '}
        ·{' '}
        {fill(t.calendar.tillClosedBy, {
          name: close.closedByName,
          time: tillTime(close.closedAt, tag, timeZone),
        })}
      </span>
      {changed ? (
        <span className="small">
          {' '}
          {fill(t.calendar.tillChanged, { sum: money(view.expectedCashGrosze) })}
        </span>
      ) : null}{' '}
      <button type="button" className="btn btn--quiet btn--small" onClick={start}>
        {t.calendar.tillRecount}
      </button>
    </span>
  );
}

/**
 * AU-C3 (owner 08.12.2026): «Kontrola kasy» — after «Zamknij kasę», a warning when the cash or
 * the card terminal differ by more than the salon's threshold, and the differences of the week.
 * Only a warning: nothing in the till or the visits changes.
 */
function TillCheck({
  base,
  view,
  currency,
}: {
  base: string;
  view: TillCloseView;
  currency: string;
}) {
  const { t } = useI18n();
  const tag = useSalonTag();
  const [check, setCheck] = useState<TillCheckView | null>(null);

  useEffect(() => {
    let live = true;
    api<TillCheckView>(`${base}/till-check`, { query: { date: view.date } })
      .then((c) => live && setCheck(c))
      .catch(() => live && setCheck(null));
    return () => {
      live = false;
    };
  }, [base, view]);

  if (!check) return null;
  const money = (hundredths: number) => formatPrice(hundredths, currency, tag);
  const signed = (hundredths: number) => (hundredths > 0 ? '+' : '') + money(hundredths);
  const limit = money(check.thresholdGrosze);
  const day = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
  return (
    <span className="till-close small" data-testid="till-check">
      {check.cash.warning && check.cash.differenceGrosze !== null ? (
        <span className="till-close__missing" role="status" data-testid="till-check-cash">
          ⚠{' '}
          {fill(t.tillCheck.cashWarning, { sum: signed(check.cash.differenceGrosze), limit })}{' '}
        </span>
      ) : null}
      {check.card.countedGrosze !== null ? (
        <span data-testid="till-check-card">
          {fill(t.tillCheck.cardLine, {
            counted: money(check.card.countedGrosze),
            expected: money(check.card.expectedGrosze ?? 0),
          })}{' '}
        </span>
      ) : null}
      {check.card.warning && check.card.differenceGrosze !== null ? (
        <span className="till-close__missing" role="status" data-testid="till-check-card-warning">
          ⚠{' '}
          {fill(t.tillCheck.cardWarning, { sum: signed(check.card.differenceGrosze), limit })}{' '}
        </span>
      ) : null}
      <span className="muted" data-testid="till-check-week">
        {fill(t.tillCheck.week, {
          from: day(check.week.from),
          to: day(check.week.to),
          cash: signed(check.week.cashDifferenceGrosze),
          card: signed(check.week.cardDifferenceGrosze),
        })}
      </span>
      {check.cash.warning || check.card.warning ? (
        <span className="muted"> · {t.tillCheck.hint}</span>
      ) : null}
    </span>
  );
}
