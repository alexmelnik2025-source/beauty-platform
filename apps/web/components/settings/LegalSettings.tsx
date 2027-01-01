'use client';

import { useState } from 'react';
import { Markdown } from '@/components/Markdown';
import { FieldError, RetryBox } from '@/components/ui';
import { fill, useI18n } from '@/lib/i18n';
import type { LegalTemplates, Organization } from '@/lib/types';

export type LegalKey = 'bookingTerms' | 'privacyPolicy';
export const LEGAL_KEYS: LegalKey[] = ['bookingTerms', 'privacyPolicy'];

export type Company = { name: string; address: string; nip: string; registryNumber: string };
export type CompanyField = keyof Company;
const COMPANY_FIELDS: CompanyField[] = ['name', 'address', 'nip', 'registryNumber'];

export const companyOf = (org: Organization): Company => ({
  name: org.name,
  address: org.address ?? '',
  nip: org.nip ?? '',
  registryNumber: org.registryNumber ?? '',
});

const digits = (text: string) => text.replace(/[\s-]/g, '');

/** The first field the server would refuse; an empty detail is only refused once it was given. */
export function companyProblem(company: Company, saved: Company): CompanyField | null {
  if (!company.name.trim()) return 'name';
  if (saved.address && !company.address.trim()) return 'address';
  if ((company.nip.trim() || saved.nip) && !/^\d{10}$/.test(digits(company.nip))) return 'nip';
  if (!/^(\d{10})?$/.test(digits(company.registryNumber))) return 'registryNumber';
  return null;
}

/** Only what changed, as the server takes it; null = nothing to save. */
export function companyChanges(company: Company, saved: Company): Partial<Company> | null {
  const changed = COMPANY_FIELDS.filter((key) => company[key].trim() !== saved[key]);
  if (changed.length === 0) return null;
  return Object.fromEntries(changed.map((key) => [key, company[key].trim()]));
}

/**
 * Owner 01.01.2027: a Polish salon already has both texts — the platform's base ones with its own
 * details and rules. It can write its own instead, and go back to the base text at any time.
 */
export function LegalSettings({
  base,
  baseError,
  onRetry,
  own,
  onText,
  company,
  onCompany,
  companyError,
  owner,
  link,
}: {
  base: LegalTemplates | null;
  baseError: string;
  onRetry: () => void;
  own: Record<LegalKey, string>;
  onText: (key: LegalKey, text: string) => void;
  /** null while loading. */
  company: Company | null;
  onCompany: (key: CompanyField, text: string) => void;
  companyError: CompanyField | null;
  owner: boolean;
  /** The public page of a text, once clients can read it. */
  link: (key: LegalKey) => string | null;
}) {
  const { t } = useI18n();
  // A text being written stays in its field even when it is emptied.
  const [editing, setEditing] = useState<LegalKey | null>(null);
  const names = { bookingTerms: t.legal.terms, privacyPolicy: t.legal.privacy };
  // Two own texts need no company details.
  const missing = (LEGAL_KEYS.every((key) => own[key]) ? [] : (base?.missing ?? [])).map(
    (key) => (t.legal.details as Record<string, string>)[key.slice(1, -1)] ?? key,
  );
  const gaps = [...new Set(LEGAL_KEYS.flatMap((key) => own[key].match(/\{[A-Z_]+\}/g) ?? []))];
  return (
    <section className="section" aria-labelledby="legal-title">
      <h2 id="legal-title">{t.legal.title}</h2>
      <p className="small muted">{t.legal.baseHint}</p>
      {baseError ? <RetryBox onRetry={onRetry}>{baseError}</RetryBox> : null}
      {LEGAL_KEYS.map((key) => {
        const writing = own[key] !== '' || editing === key;
        const href = link(key);
        return (
          <div className="field" key={key} role="group" aria-label={names[key]}>
            <strong>{names[key]}</strong>
            {writing ? (
              <textarea
                aria-label={names[key]}
                rows={8}
                maxLength={50000}
                value={own[key]}
                onChange={(e) => {
                  setEditing(key);
                  onText(key, e.target.value);
                }}
              />
            ) : base ? (
              <>
                <span className="small">
                  {missing.length === 0 ? `✓ ${t.legal.baseText}` : t.legal.baseText}
                </span>
                <details>
                  <summary>{t.legal.read}</summary>
                  <Markdown source={base[key]} />
                </details>
              </>
            ) : null}
            <div className="row">
              {writing ? (
                <button
                  type="button"
                  className="btn btn--quiet"
                  onClick={() => {
                    const unchanged = !own[key].trim() || own[key] === base?.[key];
                    if (!unchanged && !window.confirm(t.legal.backToBaseAsk)) return;
                    setEditing(null);
                    onText(key, '');
                  }}
                >
                  {t.legal.backToBase}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--quiet"
                  disabled={!base}
                  onClick={() => {
                    setEditing(key);
                    onText(key, base?.[key] ?? '');
                  }}
                >
                  {t.legal.edit}
                </button>
              )}
              {href ? (
                <a className="btn btn--quiet" href={href} target="_blank" rel="noopener">
                  {t.legal.preview}
                </a>
              ) : null}
            </div>
          </div>
        );
      })}
      {gaps.length > 0 ? (
        <p className="note" role="status">
          {fill(t.legal.missing, { list: gaps.join(', ') })}
        </p>
      ) : null}
      <h3>{t.legal.company}</h3>
      {missing.length > 0 ? (
        <p className="note" role="status">
          {fill(t.legal.missing, { list: missing.join(', ') })}
        </p>
      ) : null}
      {!owner ? (
        <p className="small muted">{t.legal.ownerOnly}</p>
      ) : company ? (
        COMPANY_FIELDS.map((key) => (
          <label className="field" key={key}>
            <span>{t.legal.companyFields[key]}</span>
            <input
              value={company[key]}
              inputMode={key === 'nip' || key === 'registryNumber' ? 'numeric' : undefined}
              maxLength={key === 'name' ? 120 : 200}
              aria-invalid={companyError === key || undefined}
              aria-describedby={companyError === key ? `company-${key}-error` : undefined}
              onChange={(e) => onCompany(key, e.target.value)}
            />
            <FieldError
              id={`company-${key}-error`}
              text={
                companyError !== key
                  ? undefined
                  : key === 'nip' || key === 'registryNumber'
                    ? t.legal.tenDigits
                    : t.onboarding.fieldRequired
              }
            />
          </label>
        ))
      ) : null}
    </section>
  );
}
