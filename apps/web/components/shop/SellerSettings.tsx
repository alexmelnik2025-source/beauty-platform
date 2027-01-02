'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { components } from '@beauty/api-client';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { useSession } from '../Session';
import { ErrorBox, FieldError, Spinner } from '../ui';

type Seller = components['schemas']['Seller'];
type Profile = components['schemas']['SellerProfile'];

export function SellerSettings() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <section className="card stack">
      <button className="btn secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t.sellerProfile.title}
      </button>
      {open && <SellerList />}
    </section>
  );
}

function SellerList() {
  const { orgId, location } = useSession();
  const { t } = useI18n();
  const path = `/v1/organizations/${orgId}/sellers`;
  const [shops, setShops] = useState<Seller[]>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    setError('');
    api<Seller[]>(path)
      .then((rows) => {
        if (!current) return;
        const available = rows.filter(
          (row) => !row.locationIds.length || row.locationIds.includes(location.id),
        );
        setShops(available);
        if (available.length === 1 && available[0]!.locationIds.length)
          setSelected(available[0]!.id);
      })
      .catch((cause) => {
        if (current) setError(errorText(t, cause));
      });
    return () => {
      current = false;
    };
  }, [path, location.id, t, attempt]);

  async function create() {
    setBusy(true);
    setError('');
    try {
      const draft = await api<Seller>(path, {
        method: 'POST',
        idempotencyKey: 'shop-' + location.id,
        body: { name: location.name, locationIds: [location.id] },
      });
      setShops((current) => [...(current ?? []), draft]);
      setSelected(draft.id);
    } catch (cause) {
      setError(errorText(t, cause));
    } finally {
      setBusy(false);
    }
  }
  const linked = shops?.some((row) => row.locationIds.length);
  return (
    <>
      {error && (
        <>
          <ErrorBox>{error}</ErrorBox>
          <button className="btn" onClick={() => retry((n) => n + 1)}>
            {t.common.retry}
          </button>
        </>
      )}
      {!shops && !error && <Spinner />}
      {shops &&
        (shops.length > 1 || !linked) &&
        shops.map((shop) => (
          <button
            key={shop.id}
            className="btn secondary"
            disabled={busy}
            aria-pressed={selected === shop.id}
            onClick={() => setSelected(shop.id)}
          >
            {shop.name}
          </button>
        ))}
      {shops && !linked && (
        <button className="btn" disabled={busy} onClick={create}>
          {fill(t.sellerProfile.create, { name: location.name })}
        </button>
      )}
      {selected && <SellerForm key={selected} url={path + '/' + selected + '/profile'} />}
    </>
  );
}

function SellerForm({ url }: { url: string }) {
  const { t } = useI18n();
  const s = t.sellerProfile;
  const [data, setData] = useState<Profile>();
  const [attempt, retry] = useState(0);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [identityChanged, setIdentityChanged] = useState(false);
  const [saved, setSaved] = useState(false);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    let current = true;
    setData(undefined);
    setIdentityChanged(false);
    setSaved(false);
    setError('');
    setStale(false);
    api<Profile>(url)
      .then((result) => {
        if (current) setData(result);
      })
      .catch((cause) => {
        if (current) setError(errorText(t, cause));
      });
    return () => {
      current = false;
    };
  }, [url, t, attempt]);

  const reload = (
    <button type="button" className="btn secondary" onClick={() => retry((n) => n + 1)}>
      {t.common.retry}
    </button>
  );
  if (!data)
    return error ? (
      <>
        <ErrorBox>{error}</ErrorBox>
        {reload}
      </>
    ) : (
      <Spinner />
    );
  const { seller, profile, permittedCountries, agreementVersion } = data;
  const blocked = seller.status === 'blocked';
  const needsReview = seller.status !== 'verified' || !profile || identityChanged;
  const fields = Object.keys(s.fields) as (keyof typeof s.fields)[];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || blocked || stale) return;
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(
      fields.map((key) => [key, String(form.get(key) ?? '').trim()]),
    );
    setError('');
    setInvalid([]);
    setBusy(true);
    try {
      const result = await api<Profile>(url, {
        method: 'PUT',
        body: {
          ...values,
          vatId: values.vatId || null,
          version: seller.version,
          agreementVersion,
          acceptAgreement: form.has('acceptAgreement'),
        },
      });
      setData(result);
      setIdentityChanged(false);
      setSaved(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) setStale(true);
      else if (
        cause instanceof ApiError &&
        cause.code === 'VALIDATION_ERROR' &&
        Array.isArray(cause.details)
      )
        setInvalid(cause.details.map((detail) => detail.path));
      else setError(errorText(t, cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      key={seller.version}
      className="stack"
      onSubmit={submit}
      onChange={(event) => {
        setSaved(false);
        if (seller.status !== 'verified' || !profile) return;
        const form = new FormData(event.currentTarget);
        setIdentityChanged(
          (['legalName', 'registrationNumber', 'vatId', 'registrationCountry'] as const).some(
            (key) => String(form.get(key) ?? '').trim() !== (profile[key] ?? ''),
          ),
        );
      }}
    >
      <h2 className="h3">{seller.name}</h2>
      <p>{fill(s.status, { status: s.statuses[seller.status] })}</p>
      <p>{fill(s.permits, { countries: permittedCountries.join(', ') || s.none })}</p>
      {profile && (
        <p>
          {fill(s.accepted, {
            version: profile.agreementVersion,
            date: profile.acceptedAt.slice(0, 10),
          })}
        </p>
      )}
      {fields.map((key) => {
        const options =
          key === 'sellerType'
            ? Object.entries(s.types)
            : key === 'registrationCountry' || key === 'returnCountry'
              ? data.countries.map((c) => [c.iso2, c.name])
              : null;
        const props = {
          name: key,
          defaultValue: profile?.[key] ?? '',
          required: key !== 'vatId',
          disabled: busy || blocked,
          'aria-invalid': invalid.includes(key),
          'aria-describedby': invalid.includes(key) ? 'seller-' + key : undefined,
          onChange: () => setInvalid((current) => current.filter((k) => k !== key)),
        };
        return (
          <label key={key} className="field">
            {s.fields[key]}
            {options ? (
              <select {...props}>
                <option value="">{s.choose}</option>
                {options.map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                {...props}
                type={key === 'contactEmail' ? 'email' : key === 'contactPhone' ? 'tel' : 'text'}
              />
            )}
            <FieldError id={'seller-' + key} text={invalid.includes(key) ? s.invalid : undefined} />
          </label>
        );
      })}
      {!blocked && (
        <>
          {seller.status === 'verified' && needsReview && (
            <p className="note" role="alert">
              {s.warning}
            </p>
          )}
          <label>
            <input type="checkbox" required name="acceptAgreement" disabled={busy} />{' '}
            {fill(s.agreement, { version: agreementVersion })}
          </label>
          {error && <ErrorBox>{error}</ErrorBox>}
          {saved && <p role="status">{seller.status === 'verified' ? s.saved : s.sentForReview}</p>}
          {stale ? (
            <>
              <ErrorBox>{s.reload}</ErrorBox>
              {reload}
            </>
          ) : (
            <button className="btn" disabled={busy || saved}>
              {needsReview ? s.submitForReview : s.submit}
            </button>
          )}
        </>
      )}
    </form>
  );
}
