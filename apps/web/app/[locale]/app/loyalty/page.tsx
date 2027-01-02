'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BonusRulesForm } from '@/components/loyalty/BonusRulesForm';
import { LoyaltyResults } from '@/components/loyalty/LoyaltyResults';
import { TiersForm } from '@/components/loyalty/TiersForm';
import { useSession, useSalonTag } from '@/components/Session';
import { ErrorBox, FieldError, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { currencySymbol, formatPrice } from '@/lib/time';
import type { LoyaltyProgram, ProductList, LoyaltyTransaction, Service } from '@/lib/types';

/** What the form edits: amounts in the salon's currency as typed, empty validity = no limit. */
interface ProgramForm {
  enabled: boolean;
  cashbackPercent: string;
  validityMonths: string;
  minimumBalance: string;
  spendPercent: string;
  spendServices: boolean;
  spendProducts: boolean;
  spendServiceIds: string[];
  spendProductIds: string[];
}

const zl = (grosze: number) => String(grosze / 100).replace(/\.0+$/, '');
const grosze = (text: string) => Math.round(Number(text.replace(',', '.')) * 100);

function toForm(p: LoyaltyProgram): ProgramForm {
  return {
    enabled: p.enabled,
    cashbackPercent: String(p.cashbackPercent ?? 5),
    validityMonths: p.validityMonths === null ? '' : String(p.validityMonths ?? 12),
    minimumBalance: zl(p.minimumBalanceGrosze ?? 2000),
    spendPercent: String(p.spendPercent ?? 30),
    spendServices: p.spendServices ?? true,
    spendProducts: p.spendProducts ?? true,
    spendServiceIds: p.spendServiceIds ?? [],
    spendProductIds: p.spendProductIds ?? [],
  };
}

/** Task 693: the program's fields that can show an error under them. */
type ProgramField = 'cashbackPercent' | 'minimumBalance' | 'spendPercent' | 'validityMonths';
const PROGRAM_FIELDS: ProgramField[] = [
  'cashbackPercent',
  'spendPercent',
  'minimumBalance',
  'validityMonths',
];
const PROGRAM_RANGES: Partial<Record<ProgramField, [number, number]>> = {
  cashbackPercent: [0, 50],
  spendPercent: [0, 100],
  validityMonths: [1, 1200],
};
const RULE_RANGE: [number, number] = [0, 50];
const AMOUNT = /^\d+([.,]\d{1,2})?$/;
const MAX_AMOUNT_GROSZE = 10_000_000;

const wholeIn = (text: string, [min, max]: [number, number]) =>
  /^\d+$/.test(text.trim()) && Number(text) >= min && Number(text) <= max;
const amountIn = (text: string, min: number) =>
  AMOUNT.test(text.trim()) &&
  grosze(text.trim()) >= min &&
  grosze(text.trim()) <= MAX_AMOUNT_GROSZE;

/** The program fields the server's validation answer is about; empty when about something else. */
function programFieldsOf(err: unknown): ProgramField[] {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return [];
  if (!Array.isArray(err.details)) return [];
  const paths = (err.details as { path?: string }[]).map((d) =>
    String(d.path ?? '').replace(/Grosze$/, ''),
  );
  return PROGRAM_FIELDS.filter((f) => paths.includes(f));
}

/** Rules of the current location: service id → the number typed ('' = general rule). */
function toRules(p: LoyaltyProgram, locationId: string): Record<string, string> {
  return Object.fromEntries(
    p.earnRules
      .filter((r) => r.locationId === locationId)
      .map((r) => [r.serviceId, String(r.points)]),
  );
}

/** Salon cashback, spending limits and optional advanced rules. */
export default function LoyaltyPage() {
  const { t } = useI18n();
  const session = useSession();
  const org = `/v1/organizations/${session.orgId}`;
  const base = `${org}/locations/${session.location.id}`;
  const [program, setProgram] = useState<LoyaltyProgram | null>(null);
  const [form, setForm] = useState<ProgramForm | null>(null);
  const [rules, setRules] = useState<Record<string, string>>({});
  const [services, setServices] = useState<Service[]>([]);
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [history, setHistory] = useState<LoyaltyTransaction[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [rulesMessage, setRulesMessage] = useState('');
  /**
   * Task 795 (owner's rule: errors where the action is): a refused "Zapisz punkty za usługi" is said
   * under that button at the bottom of the list, not at the top of the page.
   */
  const [rulesError, setRulesError] = useState('');
  /**
   * Task 816 (owner's rule: errors where the action is): a refused "Zapisz" of the program
   * settings that names no field is said under that button, not at the top of the page; the typed
   * settings stay and any change takes the line away.
   */
  const [saveError, setSaveError] = useState('');
  useEffect(() => setSaveError(''), [form]);
  const [busy, setBusy] = useState(false);
  /**
   * Task 693 (owner's rule: errors at the field): a number out of range, a fraction or a wrong
   * amount — and the server's answer about a field — are said under that field, not as the
   * browser's bubble or a line at the top of the page. Editing the field takes it away.
   */
  const [problems, setProblems] = useState<Partial<Record<ProgramField, string>>>({});
  const [ruleProblems, setRuleProblems] = useState<Record<string, string>>({});

  const loadProgram = useCallback(async () => {
    const p = await api<LoyaltyProgram>(`${org}/loyalty/program`);
    setProgram(p);
    setForm(toForm(p));
    setRules(toRules(p, session.location.id));
  }, [org, session.location.id]);

  useEffect(() => {
    Promise.all([
      loadProgram(),
      api<ProductList>(`${base}/products`).then((p) => setProducts(p.products)),
      api<Service[]>(`${base}/services`).then(setServices),
      api<LoyaltyTransaction[]>(`${org}/loyalty/transactions`, {
        query: { limit: 100, currencies: 'all' },
      }).then(setHistory),
    ]).catch((err) => setError(errorText(t, err)));
  }, [base, org, loadProgram, t]);

  if (!program || !form) return error ? <ErrorBox>{error}</ErrorBox> : <Spinner />;
  const tag = useSalonTag();
  // The program has one set of numbers for the currencies of all branches: both are named.
  const currencies = program.currencies ?? [session.location.currency];
  const symbol = currencies.map((currency) => currencySymbol(currency, tag)).join(' / ');
  const rangeText = ([min, max]: [number, number]) =>
    fill(t.guard.numberRange, {
      min: min.toLocaleString(tag),
      max: max.toLocaleString(tag),
    });
  /** Change one field of the program; its error goes away. */
  const edit = (field: ProgramField, value: string) => {
    setForm({ ...form, [field]: value });
    if (problems[field]) setProblems({ ...problems, [field]: undefined });
  };
  /** The id, aria props and error line of one program field. */
  const fieldProps = (field: ProgramField) => ({
    id: `loyalty-${field}`,
    'aria-invalid': problems[field] ? true : undefined,
    'aria-describedby': problems[field] ? `loyalty-${field}-error` : undefined,
  });
  const fieldError = (field: ProgramField) => (
    <FieldError id={`loyalty-${field}-error`} text={problems[field]} />
  );

  /** What is wrong with each visible field of the program, in the order of the form. */
  function programProblems(f: ProgramForm): Partial<Record<ProgramField, string>> {
    const found: Partial<Record<ProgramField, string>> = {};
    for (const field of PROGRAM_FIELDS) {
      const text = f[field].trim();
      const optional = field === 'validityMonths';
      if (!text) {
        if (!optional) found[field] = t.onboarding.fieldRequired;
        continue;
      }
      const range = PROGRAM_RANGES[field];
      if (range && !wholeIn(text, range)) found[field] = rangeText(range);
      if (field === 'minimumBalance' && !amountIn(text, 0)) found[field] = t.calendar.tillInvalid;
    }
    return found;
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form || !program) return;
    const found = programProblems(form);
    setProblems(found);
    const first = PROGRAM_FIELDS.find((field) => found[field]);
    if (first) {
      setMessage('');
      document.getElementById(`loyalty-${first}`)?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setSaveError('');
    setMessage('');
    try {
      const saved = await api<LoyaltyProgram>(`${org}/loyalty/program`, {
        method: 'PUT',
        body: {
          version: program.version,
          enabled: form.enabled,
          cashbackPercent: Number(form.cashbackPercent),
          validityMonths: form.validityMonths ? Number(form.validityMonths) : null,
          minimumBalanceGrosze: grosze(form.minimumBalance),
          spendPercent: Number(form.spendPercent),
          spendServices: form.spendServices,
          spendProducts: form.spendProducts,
          spendServiceIds: form.spendServiceIds,
          spendProductIds: form.spendProductIds,
        },
      });
      setProgram(saved);
      setForm(toForm(saved));
      setMessage(t.actions.saved);
    } catch (err) {
      const fields = programFieldsOf(err);
      if (fields.length === 0) setSaveError(errorText(t, err));
      else {
        const text = errorText(t, err);
        setProblems(Object.fromEntries(fields.map((field) => [field, text])));
        document.getElementById(`loyalty-${fields[0]}`)?.focus();
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveRules(e: FormEvent) {
    e.preventDefault();
    setError('');
    setRulesError('');
    setRulesMessage('');
    const found: Record<string, string> = {};
    for (const s of services) {
      const text = (rules[s.id] ?? '').trim();
      if (text && !wholeIn(text, RULE_RANGE)) found[s.id] = rangeText(RULE_RANGE);
    }
    setRuleProblems(found);
    const first = services.find((s) => found[s.id]);
    if (first) {
      document.getElementById(`rule-${first.id}`)?.focus();
      return;
    }
    try {
      const saved = await api<LoyaltyProgram>(`${base}/loyalty/earn-rules`, {
        method: 'PUT',
        body: {
          rules: Object.entries(rules)
            .filter(([, points]) => points.trim() !== '')
            .map(([serviceId, points]) => ({ serviceId, points: Number(points) })),
        },
      });
      // Service rules save independently: the program draft stays. A salon without a program gets
      // its first one here, and the next save of the program must carry that version.
      setProgram((held) =>
        held && held.version === 0 ? { ...held, version: saved.version } : held,
      );
      setRulesMessage(t.actions.saved);
    } catch (err) {
      setRulesError(errorText(t, err));
    }
  }

  function numberField(field: ProgramField, label: string) {
    if (!form) return null;
    return (
      <label className="field">
        {label}
        <input
          {...fieldProps(field)}
          inputMode={field === 'minimumBalance' ? 'decimal' : 'numeric'}
          value={form[field]}
          onChange={(e) => edit(field, e.target.value)}
        />
        {fieldError(field)}
      </label>
    );
  }
  return (
    <>
      <div className="page-head">
        <h1 style={{ overflowWrap: 'anywhere' }}>{t.loyalty.title}</h1>
      </div>
      <div className="page" style={{ maxWidth: 720, overflowWrap: 'anywhere' }}>
        {/* Owner's rule 30.11.2026: only visits booked in the client app earn. */}
        <p className="small muted" data-testid="loyalty-app-only">
          {t.loyalty.appOnlyHint}
        </p>
        <ErrorBox>{error}</ErrorBox>

        <form
          noValidate
          className="section form"
          onSubmit={save}
          aria-labelledby="loyalty-settings"
        >
          <h2 id="loyalty-settings">{t.loyalty.settings}</h2>
          {message ? (
            <p className="note" role="status">
              {message}
            </p>
          ) : null}
          <label className="check">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            />
            {t.loyalty.enabled}
          </label>
          {numberField('cashbackPercent', t.loyalty.cashback)}
          <fieldset className="section form">
            <legend>{t.loyalty.spendOn}</legend>
            {(['services', 'products'] as const).map((kind) => {
              const enabled = kind === 'services' ? 'spendServices' : 'spendProducts';
              const ids = kind === 'services' ? 'spendServiceIds' : 'spendProductIds';
              const choices = kind === 'services' ? services : products;
              return (
                <div key={kind}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form[enabled]}
                      onChange={(e) => setForm({ ...form, [enabled]: e.target.checked })}
                    />
                    {t.nav[kind]}
                  </label>
                  {form[enabled] && choices.length > 0 ? (
                    <details>
                      <summary>{t.loyalty.selectedOnly}</summary>
                      {choices.map((item) => (
                        <label className="check" key={item.id}>
                          <input
                            type="checkbox"
                            checked={form[ids].includes(item.id)}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                [ids]: e.target.checked
                                  ? [...form[ids], item.id]
                                  : form[ids].filter((id) => id !== item.id),
                              })
                            }
                          />
                          {item.name}
                        </label>
                      ))}
                    </details>
                  ) : null}
                </div>
              );
            })}
            {numberField('spendPercent', t.loyalty.spendCap)}
            {numberField('minimumBalance', fill(t.loyalty.minBalance, { currency: symbol }))}
            {currencies.length > 1 ? (
              <span className="small muted">{t.loyalty.sameNumber}</span>
            ) : null}
          </fieldset>
          {numberField('validityMonths', t.loyalty.months)}
          <span className="small muted">{t.loyalty.noLimitHint}</span>
          <button
            className="btn"
            disabled={busy}
            aria-describedby={saveError ? 'loyalty-save-error' : undefined}
          >
            {t.common.save}
          </button>
          <FieldError id="loyalty-save-error" text={saveError} />
        </form>

        <details>
          <summary>{t.loyalty.moreSettings}</summary>
          <TiersForm
            org={org}
            currency={symbol}
            example={{
              currency: currencies[0]!,
              cashbackPercent: program.cashbackPercent ?? 5,
              tag,
            }}
          />

          <BonusRulesForm org={org} base={base} currency={symbol} />

          <form
            noValidate
            className="section form"
            onSubmit={saveRules}
            aria-labelledby="loyalty-rules"
          >
            <h2 id="loyalty-rules">{t.loyalty.rules}</h2>
            <p className="small muted">{t.loyalty.rulesHint}</p>
            {rulesMessage ? (
              <p className="note" role="status">
                {rulesMessage}
              </p>
            ) : null}
            <ul className="list">
              {services.map((s) => (
                <li
                  key={s.id}
                  className="list-row"
                  style={ruleProblems[s.id] ? { flexWrap: 'wrap' } : undefined}
                >
                  <label className="grow" htmlFor={`rule-${s.id}`}>
                    <strong>{s.name}</strong>
                  </label>
                  <input
                    id={`rule-${s.id}`}
                    className="input"
                    style={{ width: 96 }}
                    type="number"
                    min={0}
                    max={50}
                    placeholder={form.cashbackPercent}
                    aria-invalid={ruleProblems[s.id] ? true : undefined}
                    aria-describedby={
                      ruleProblems[s.id]
                        ? `rule-unit-${s.id} rule-error-${s.id}`
                        : `rule-unit-${s.id}`
                    }
                    value={rules[s.id] ?? ''}
                    onChange={(e) => {
                      setRules({ ...rules, [s.id]: e.target.value });
                      setRulesError('');
                      if (ruleProblems[s.id]) setRuleProblems({ ...ruleProblems, [s.id]: '' });
                    }}
                  />
                  <span id={`rule-unit-${s.id}`} className="small muted" style={{ width: 70 }}>
                    %
                  </span>
                  {ruleProblems[s.id] ? (
                    <span style={{ flexBasis: '100%' }}>
                      <FieldError id={`rule-error-${s.id}`} text={ruleProblems[s.id]} />
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <div>
              <button
                className="btn btn--quiet"
                aria-describedby={rulesError ? 'loyalty-rules-error' : undefined}
              >
                {t.loyalty.saveRules}
              </button>
              <FieldError id="loyalty-rules-error" text={rulesError} />
            </div>
          </form>
        </details>
        {/* The salon's money: the server refuses it to a specialist with these settings. */}
        {session.role === 'staff' ? null : <LoyaltyResults org={org} tag={tag} />}
        <section className="section" aria-labelledby="loyalty-history">
          <h2 id="loyalty-history">{t.loyalty.history}</h2>
          {history.length === 0 ? <p className="note">{t.loyalty.noHistory}</p> : null}
          <ul className="history">
            {history.map((h) => (
              <li key={h.id} style={{ flexWrap: 'wrap' }}>
                <span>
                  <strong>{h.customer.name}</strong> · {t.loyalty[`type_${h.type}`]}
                  {h.note ? <span className="muted"> — {h.note}</span> : null}
                  <span className="muted" style={{ display: 'block' }}>
                    {new Date(h.createdAt).toLocaleString(tag, {
                      timeZone: session.location.timezone,
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                </span>
                <span style={{ textAlign: 'right', marginLeft: 'auto' }}>
                  <strong>
                    {h.points > 0 ? '+' : ''}
                    {formatPrice(Math.round(h.points * 100), h.currency ?? currencies[0]!, tag)}
                  </strong>
                  <span className="muted" style={{ display: 'block' }}>
                    {fill(t.loyalty.balanceAfter, {
                      count: formatPrice(
                        Math.round(h.balanceAfter * 100),
                        h.currency ?? currencies[0]!,
                        tag,
                      ),
                    })}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
