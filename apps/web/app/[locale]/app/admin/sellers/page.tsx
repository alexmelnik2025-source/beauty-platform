'use client';

import type { components } from '@beauty/api-client';
import { useEffect, useState } from 'react';
import { usePanelApi } from '@/components/admin/PanelGate';
import { ErrorBox, FieldError, Spinner } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';

type Seller = Pick<components['schemas']['Seller'], 'id' | 'name' | 'status' | 'version'> & {
  organization: { name: string };
  profile: { legalName: string; registrationCountry: string; registrationNumber: string } | null;
};
type Decision = 'verified' | 'blocked';
type Entry = {
  id: string;
  actor: string | null;
  createdAt: string;
  status: Decision;
  reason?: string;
};
const path = '/v1/admin/sellers';

export default function SellersPage() {
  const { t } = useI18n();
  const api = usePanelApi();
  const [sellers, setSellers] = useState<Seller[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api<Seller[]>(path)
      .then((rows) => {
        if (current) setSellers(rows);
      })
      .catch((cause) => {
        if (current) setError(errorText(t, cause));
      });
    return () => {
      current = false;
    };
  }, [api, t]);

  return (
    <>
      <div className="page-head">
        <h1>{t.sellerReview.title}</h1>
      </div>
      <div className="page">
        <CatalogRequests />
        {error ? (
          <ErrorBox>{error}</ErrorBox>
        ) : !sellers ? (
          <Spinner />
        ) : !sellers.length ? (
          <p className="note">{t.sellerReview.empty}</p>
        ) : (
          <ul className="list">
            {sellers.map((seller) => (
              <SellerRow key={seller.id} seller={seller} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

type CatalogRequest = {
  id: string;
  location: string;
  ean: string;
  name: string;
  cardName: string;
};

function CatalogRequests() {
  const { t } = useI18n();
  const api = usePanelApi();
  const labels = t.sellerReview;
  const [rows, setRows] = useState<CatalogRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endpoint = path + '/catalog-requests';
  useEffect(() => {
    let current = true;
    api<CatalogRequest[]>(endpoint)
      .then((result) => {
        if (current) setRows(result);
      })
      .catch((cause) => {
        if (current) setError(errorText(t, cause));
      });
    return () => {
      current = false;
    };
  }, [api, endpoint, t]);

  async function decide(id: string, status: 'approved' | 'rejected') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(endpoint + '/' + id, { method: 'PATCH', body: { status } });
      setRows((current) => current.filter((row) => row.id !== id));
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.status === 409
          ? t.sellerProfile.reload
          : errorText(t, cause),
      );
    } finally {
      setBusy(false);
    }
  }

  if (!rows.length && !error) return null;
  return (
    <section className="section" aria-labelledby="catalog-requests">
      <h2 id="catalog-requests">{labels.names}</h2>
      {error && <ErrorBox>{error}</ErrorBox>}
      <ul className="list">
        {rows.map(({ id, name, cardName, location, ean }) => (
          <li key={id} className="section" style={{ padding: '16px 0', overflowWrap: 'anywhere' }}>
            <strong>
              {location} · EAN {ean}
            </strong>
            <div>
              {labels.catalog} · {cardName}
            </div>
            <div>
              {labels.offer} · {name}
            </div>
            <div className="chips">
              <button
                className="btn btn--small"
                disabled={busy}
                onClick={() => void decide(id, 'approved')}
              >
                {labels.approve}
              </button>
              <button
                className="btn btn--small btn--danger"
                disabled={busy}
                onClick={() => void decide(id, 'rejected')}
              >
                {labels.reject}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SellerRow({ seller }: { seller: Seller }) {
  const { t } = useI18n();
  const api = usePanelApi();
  const labels = t.sellerProfile.statuses;
  const { id, name, organization, profile } = seller;
  const [state, setState] = useState<Pick<Seller, 'status' | 'version'>>(seller);
  const [blocking, setBlocking] = useState(false);
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);

  function reset() {
    setBlocking(false);
    setInvalid(false);
    setReason('');
    setError('');
  }

  async function change(status: Decision) {
    if (busy) return;
    if (status === 'blocked' && !reason.trim()) {
      setInvalid(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api<typeof state>(path + '/' + id + '/status', {
        method: 'PATCH',
        body: {
          version: state.version,
          status,
          ...(status === 'blocked' ? { reason: reason.trim() } : {}),
        },
      });
      setState(result);
      reset();
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.status === 409
          ? t.sellerProfile.reload
          : errorText(t, cause),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="section" style={{ padding: '16px 0', overflowWrap: 'anywhere' }}>
      <div className="row" style={{ alignItems: 'center' }}>
        <div>
          <strong>{name}</strong> · {organization.name}
          {profile && (
            <div className="small muted">
              {profile.legalName} · {profile.registrationCountry} {profile.registrationNumber}
            </div>
          )}
        </div>
        <span className="chip" role="status" style={{ flex: '0 0 auto' }}>
          {labels[state.status]}
        </span>
      </div>
      {!blocking ? (
        <div className="chips">
          <button
            className="btn btn--small"
            disabled={busy || state.status === 'verified'}
            onClick={() => void change('verified')}
          >
            {labels.verified}
          </button>
          <button
            className="btn btn--small btn--danger"
            disabled={busy || state.status === 'blocked'}
            onClick={() => {
              setError('');
              setBlocking(true);
            }}
          >
            {labels.blocked}
          </button>
        </div>
      ) : (
        <form
          className="section"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void change('blocked');
          }}
        >
          <label className="field">
            <span>{t.sellerReview.reason}</span>
            <input
              required
              maxLength={500}
              disabled={busy}
              value={reason}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'reason-' + id : undefined}
              onChange={(event) => {
                setReason(event.target.value);
                setInvalid(false);
              }}
            />
          </label>
          <FieldError id={'reason-' + id} text={invalid ? t.sellerReview.required : undefined} />
          <div className="chips">
            <button className="btn btn--small btn--danger" disabled={busy}>
              {t.sellerReview.block}
            </button>
            <button
              type="button"
              className="btn btn--small btn--quiet"
              disabled={busy}
              onClick={reset}
            >
              {t.common.cancel}
            </button>
          </div>
        </form>
      )}
      <FieldError id={'decision-' + id} text={error} />
      <div>
        <button
          className="link-btn small"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t.history.title}
        </button>
        {expanded && <History key={state.version} id={id} />}
      </div>
    </li>
  );
}

function History({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const api = usePanelApi();
  const [entries, setEntries] = useState<Entry[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    api<Entry[]>(path + '/' + id + '/history')
      .then(setEntries)
      .catch((cause) => setError(errorText(t, cause)));
  }, [api, id, t]);

  if (error) return <ErrorBox>{error}</ErrorBox>;
  if (!entries) return <Spinner />;
  if (!entries.length) return <p className="small muted">{t.history.empty}</p>;
  const when = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  return (
    <ol className="list small">
      {entries.map((entry) => (
        <li key={entry.id} style={{ padding: '8px 0' }}>
          <strong>{t.sellerProfile.statuses[entry.status]}</strong> ·{' '}
          {entry.actor ?? t.history.system} ·{' '}
          <time dateTime={entry.createdAt}>{when.format(new Date(entry.createdAt))}</time>
          {entry.reason && <div>{entry.reason}</div>}
        </li>
      ))}
    </ol>
  );
}
