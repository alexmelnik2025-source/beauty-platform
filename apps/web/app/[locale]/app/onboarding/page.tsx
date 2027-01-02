'use client';

import { US_ADDRESS } from '@/lib/i18n/american';
import { useState, type FormEvent } from 'react';
import { useOnboarding } from '@/components/Session';
import { AuthPage } from '@/components/AuthPage';
import { FieldError } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { CountryField, StateField, useSalonCountries, zonesOf } from '@/components/SalonCountry';
import { stateWords } from '@/components/stateWords';
import { browserCountry, browserSalonTimeZone } from '@/lib/country';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';

type Field = 'orgName' | 'locationName' | 'addressLine' | 'city' | 'state' | 'postalCode';
const REQUIRED: Field[] = ['orgName', 'addressLine', 'city', 'postalCode'];
/** Asked only when the salon is in the USA. */
const REQUIRED_US: Field[] = [...REQUIRED, 'state'];
/** The order the fields stand in on screen: the cursor goes to the first one with an error. */
const ORDER: Field[] = ['orgName', 'locationName', 'addressLine', 'city', 'state', 'postalCode'];
/** The server's names of the fields of a new location → the fields of this form. */
const LOCATION_FIELDS: Record<string, Field> = {
  name: 'locationName',
  addressLine: 'addressLine',
  city: 'city',
  state: 'state',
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
  const { company: pending, creationKey, rememberCompany } = useOnboarding();
  const [form, setForm] = useState({
    orgName: pending?.name ?? '',
    locationName: '',
    addressLine: '',
    city: '',
    state: '',
    postalCode: '',
  });
  const options = useSalonCountries();
  const [country, setCountry] = useState('');
  const [company, setCompany] = useState(pending?.country ?? '');
  const [zone, setZone] = useState('');
  const [countryError, setCountryError] = useState<'company' | 'location' | null>(null);
  const choices = options.countries ?? [];
  // A salon is usually where its owner is; both countries can still be changed.
  const sole =
    choices.length === 1 ? choices[0] : choices.find((c) => c.country === browserCountry());
  const market = country ? choices.find((c) => c.country === country) : sole;
  const registration = company || sole?.country || '';
  const american = market?.country === 'US';
  // The USA has several zones: until a state is chosen, the one of this browser.
  const own = american ? browserSalonTimeZone() : '';
  const timeZone =
    zone ||
    (own && zonesOf('US', 'en').some((z) => z.timeZone === own) ? own : market?.timezone) ||
    '';
  const [template, setTemplate] = useState('');
  const tag = LOCALE_TAGS[locale];
  const [error, setError] = useState('');
  /**
   * Task 657: errors at their own field (owner's rule); typing in a field takes its error away.
   * Task 689: with the text said under each (an empty field or a postal code of a wrong shape).
   */
  const [problems, setProblems] = useState<Partial<Record<Field, string>>>({});
  const [created, setCreated] = useState(pending);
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
    if (first) form?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }

  const place =
    american && locale === 'en'
      ? US_ADDRESS
      : {
          address: t.onboarding.address,
          postalCode: t.onboarding.postalCode,
          postalCodeInvalid: t.settings.postalCodeInvalid,
        };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const formEl = e.currentTarget;
    setError('');
    // Task 689 (owner's rule: errors at the field): no browser checks (they showed a bubble) — an
    // empty field (or only spaces) and a Polish postal code of a wrong shape are said under them.
    const found: Partial<Record<Field, string>> = {};
    for (const key of american ? REQUIRED_US : REQUIRED) {
      if (form[key].trim() === '')
        found[key] = key === 'state' ? stateWords[locale].choose : t.onboarding.fieldRequired;
    }
    const postal = form.postalCode.trim();
    if (postal && market && !new RegExp(market.postalCodePattern).test(postal)) {
      found.postalCode = place.postalCodeInvalid;
    }
    if (Object.keys(found).length > 0) {
      show(found, formEl);
      return;
    }
    if (!market || !choices.some((c) => c.country === registration)) {
      setCountryError(!registration ? 'company' : 'location');
      return;
    }
    setCountryError(null);
    setProblems({});
    setBusy(true);
    let org = created;
    try {
      if (!org) {
        const res = await api<{ id: string }>('/v1/organizations', {
          method: 'POST',
          idempotencyKey: creationKey,
          body: { name: form.orgName, country: registration },
        });
        org = { id: res.id, name: form.orgName, country: registration };
        setCreated(org);
      } else if (org.name !== form.orgName || org.country !== registration) {
        await api(`/v1/organizations/${org.id}`, {
          method: 'PATCH',
          body: { name: form.orgName, country: registration },
        });
        org = { ...org, name: form.orgName, country: registration };
        setCreated(org);
      }
      rememberCompany(org.id);
      await api(`/v1/organizations/${org.id}/locations`, {
        method: 'POST',
        idempotencyKey: 'onboarding-first-location',
        body: {
          name: form.locationName.trim() || form.orgName,
          addressLine: form.addressLine,
          city: form.city,
          ...(american ? { state: form.state } : {}),
          postalCode: form.postalCode,
          timezone: timeZone,
          country: market.country,
          currency: market.currency,
          defaultLocale: locale,
        },
      });
      rememberCompany(null);
      window.location.replace(
        template ? `/${locale}/app/services?template=${template}` : `/${locale}/app/calendar`,
      );
    } catch (err) {
      if (fieldsOf(err, { country: 'orgName', currency: 'orgName' }).length) {
        setCountryError(org ? 'location' : 'company');
        options.reload();
        setBusy(false);
        return;
      }
      const fields = org ? fieldsOf(err, LOCATION_FIELDS) : fieldsOf(err, { name: 'orgName' });
      if (fields.length > 0) {
        // A postal code the server does not take is filled in — "Sprawdź kod pocztowy.", not "Uzupełnij".
        show(
          Object.fromEntries(
            fields.map((key) => [
              key,
              key === 'postalCode'
                ? place.postalCodeInvalid
                : key === 'state'
                  ? stateWords[locale].choose
                  : t.onboarding.fieldRequired,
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
        <CountryField
          {...options}
          disabled={busy}
          company
          value={registration}
          onChange={(c) => {
            setCompany(c.country);
            setCountryError(null);
          }}
          error={countryError === 'company' ? t.salonCountry.choose : undefined}
        />
        <CountryField
          {...options}
          disabled={busy}
          value={market?.country ?? ''}
          onChange={(c) => {
            setCountry(c.country);
            // American zones follow the browser, then the state.
            setZone(c.country === 'US' ? '' : c.timezone);
            setForm({ ...form, state: '' });
            setCountryError(null);
            setProblems({ ...problems, postalCode: undefined, state: undefined });
          }}
          error={countryError === 'location' ? t.salonCountry.invalid : undefined}
        />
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
          <span>{place.address}</span>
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
            <span>{place.postalCode}</span>
            <input
              required
              value={form.postalCode}
              {...invalid('postalCode')}
              onChange={set('postalCode')}
            />
            {fieldError('postalCode')}
          </label>
        </div>
        {american ? (
          <StateField
            disabled={busy}
            value={form.state}
            error={problems.state}
            onChange={(state, timeZone) => {
              setForm({ ...form, state });
              setZone(timeZone);
              setProblems({ ...problems, state: undefined });
            }}
          />
        ) : null}
        <label className="field">
          <span>{t.salonCountry.zone}</span>
          <select value={timeZone} onChange={(e) => setZone(e.target.value)}>
            {!zonesOf(market?.country ?? '', tag).some((z) => z.timeZone === timeZone) && (
              <option value={timeZone}>{timeZone}</option>
            )}
            {zonesOf(market?.country ?? '', tag).map((z) => (
              <option key={z.timeZone} value={z.timeZone}>
                {z.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t.settings.currency}</span>
          <input readOnly value={market?.currency ?? ''} />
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
