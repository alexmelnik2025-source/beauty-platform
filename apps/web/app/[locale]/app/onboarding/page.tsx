'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { AuthPage } from '@/components/AuthPage';
import { FieldError } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import {
  browserSalonTimeZone,
  currencyForTimeZone,
  regionForTimeZone,
  salonTimeZones,
} from '@/lib/country';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { CURRENCIES, currencyName } from '@/lib/time';

type Field = 'orgName' | 'locationName' | 'addressLine' | 'city' | 'postalCode';
const REQUIRED: Field[] = ['orgName', 'addressLine', 'city', 'postalCode'];
/** The order the fields stand in on screen: the cursor goes to the first one with an error. */
const ORDER: Field[] = ['orgName', 'locationName', 'addressLine', 'city', 'postalCode'];
/** A Polish postal code: "00-000". */
const PL_POSTAL = /^\d{2}-\d{3}$/;
/** The server's names of the fields of a new location → the fields of this form. */
const LOCATION_FIELDS: Record<string, Field> = {
  name: 'locationName',
  addressLine: 'addressLine',
  city: 'city',
  postalCode: 'postalCode',
};

/** The fields a validation answer of the server is about (task 657). */
function fieldsOf(err: unknown, map: Record<string, Field>): Field[] {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return [];
  if (!Array.isArray(err.details)) return [];
  return (err.details as { path?: string }[])
    .map((d) => map[d.path ?? ''])
    .filter((f): f is Field => Boolean(f));
}

export default function OnboardingPage() {
  const { t, locale } = useI18n();
  const [form, setForm] = useState({
    orgName: '',
    locationName: '',
    addressLine: '',
    city: '',
    postalCode: '',
  });
  // Launch task L5: the country (time zone) suggests the currency until the owner picks one.
  const [timeZone, setTimeZone] = useState('Europe/Warsaw');
  const [currency, setCurrency] = useState<string>('PLN');
  const [template, setTemplate] = useState('');
  const [currencyChosen, setCurrencyChosen] = useState(false);
  // The browser's own zone, once in the browser (the server renders the page in its own zone).
  useEffect(() => {
    const own = browserSalonTimeZone();
    setTimeZone(own);
    setCurrency(currencyForTimeZone(own));
  }, []);
  const tag = LOCALE_TAGS[locale];
  const poland = regionForTimeZone(timeZone) === 'PL';
  const [error, setError] = useState('');
  /**
   * Task 657: errors at their own field (owner's rule); typing in a field takes its error away.
   * Task 689: with the text said under each (an empty field or a postal code of a wrong shape).
   */
  const [problems, setProblems] = useState<Partial<Record<Field, string>>>({});
  /**
   * Task 657: the company already created by an earlier try whose salon then failed (a field
   * the server did not take, no network) — trying again adds the salon to it instead of
   * creating a second company with the same name.
   */
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: Field) => (e: { target: { value: string } }) => {
    setForm({ ...form, [key]: e.target.value });
    if (problems[key]) setProblems({ ...problems, [key]: undefined });
  };
  const invalid = (key: Field) => ({
    name: key,
    'aria-invalid': Boolean(problems[key]) || undefined,
    'aria-describedby': problems[key] ? `onboarding-${key}-error` : undefined,
  });
  const fieldError = (key: Field) => (
    <FieldError id={`onboarding-${key}-error`} text={problems[key]} />
  );
  /** The texts under the fields, the cursor to the first of them. */
  function show(found: Partial<Record<Field, string>>, form: HTMLFormElement | null) {
    setProblems(found);
    const first = ORDER.find((key) => found[key]);
    if (first) form?.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    setError('');
    // Task 689 (owner's rule: errors at the field): no browser checks (they showed a bubble) — an
    // empty field (or only spaces) and a Polish postal code of a wrong shape are said under them.
    const found: Partial<Record<Field, string>> = {};
    for (const key of REQUIRED) {
      if (form[key].trim() === '') found[key] = t.onboarding.fieldRequired;
    }
    const postal = form.postalCode.trim();
    // In Poland "00-000" (what the browser's pattern checked); other countries — the server says.
    if (postal && poland && !PL_POSTAL.test(postal)) {
      found.postalCode = t.settings.postalCodeInvalid;
    }
    if (Object.keys(found).length > 0) {
      show(found, formEl);
      return;
    }
    setProblems({});
    setBusy(true);
    let org = created;
    try {
      if (!org) {
        const res = await api<{ id: string }>('/v1/organizations', {
          method: 'POST',
          body: { name: form.orgName },
        });
        org = { id: res.id, name: form.orgName };
        setCreated(org);
      } else if (org.name !== form.orgName) {
        await api(`/v1/organizations/${org.id}`, { method: 'PATCH', body: { name: form.orgName } });
        org = { ...org, name: form.orgName };
        setCreated(org);
      }
      await api(`/v1/organizations/${org.id}/locations`, {
        method: 'POST',
        body: {
          name: form.locationName.trim() || form.orgName,
          addressLine: form.addressLine,
          city: form.city,
          postalCode: form.postalCode,
          timezone: timeZone,
          currency,
          defaultLocale: locale,
        },
      });
      window.location.assign(
        template ? `/${locale}/app/services?template=${template}` : `/${locale}/app/calendar`,
      );
    } catch (err) {
      const fields = org ? fieldsOf(err, LOCATION_FIELDS) : fieldsOf(err, { name: 'orgName' });
      if (fields.length > 0) {
        // A postal code the server does not take is filled in — "Sprawdź kod pocztowy.", not "Uzupełnij".
        show(
          Object.fromEntries(
            fields.map((key) => [
              key,
              key === 'postalCode' ? t.settings.postalCodeInvalid : t.onboarding.fieldRequired,
            ]),
          ),
          formEl,
        );
      } else setError(errorText(t, err));
      setBusy(false);
    }
  }

  return (
    <AuthPage>
      <div className="stack">
        <h1>{t.onboarding.title}</h1>
        <p className="muted">{t.onboarding.lead}</p>
      </div>
      <form noValidate className="form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>{t.onboarding.orgName}</span>
          <input required value={form.orgName} {...invalid('orgName')} onChange={set('orgName')} />
          {fieldError('orgName')}
        </label>
        <label className="field">
          <span>{t.onboarding.locationName}</span>
          <input
            value={form.locationName}
            {...invalid('locationName')}
            onChange={set('locationName')}
          />
          {fieldError('locationName')}
        </label>
        <label className="field">
          <span>{t.onboarding.address}</span>
          <input
            required
            value={form.addressLine}
            {...invalid('addressLine')}
            onChange={set('addressLine')}
          />
          {fieldError('addressLine')}
        </label>
        <div className="row">
          <label className="field">
            <span>{t.onboarding.city}</span>
            <input required value={form.city} {...invalid('city')} onChange={set('city')} />
            {fieldError('city')}
          </label>
          <label className="field">
            <span>{t.onboarding.postalCode}</span>
            <input
              required
              placeholder={poland ? '00-000' : undefined}
              value={form.postalCode}
              {...invalid('postalCode')}
              onChange={set('postalCode')}
            />
            {fieldError('postalCode')}
          </label>
        </div>
        <label className="field">
          <span>{t.onboarding.timeZone}</span>
          <select
            value={timeZone}
            onChange={(e) => {
              setTimeZone(e.target.value);
              if (!currencyChosen) setCurrency(currencyForTimeZone(e.target.value));
            }}
          >
            {salonTimeZones(tag).map((z) => (
              <option key={z.timeZone} value={z.timeZone}>
                {z.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t.settings.currency}</span>
          <select
            value={currency}
            onChange={(e) => {
              setCurrency(e.target.value);
              setCurrencyChosen(true);
            }}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {currencyName(c, tag)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t.services.templateLabel}</span>
          <select value={template} onChange={(e) => setTemplate(e.target.value)}>
            <option value="">{t.services.noTemplate}</option>
            <option value="haircut">
              {t.services.haircutName} · {t.services.haircutCategory}
            </option>
            <option value="beard">
              {t.services.beardName} · {t.services.beardCategory}
            </option>
          </select>
        </label>
        {/* Task 798 (owner's rule: errors where the action is): a refusal that is not about one
            field (no connection, too many tries) is said under "Utwórz salon", not at the top of
            the form above all the fields. */}
        <button
          className="btn btn--block"
          disabled={busy}
          aria-describedby={error ? 'onboarding-submit-error' : undefined}
        >
          {t.onboarding.create}
        </button>
        <FieldError id="onboarding-submit-error" text={error} />
      </form>
    </AuthPage>
  );
}
