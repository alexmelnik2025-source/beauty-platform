'use client';

import type { ClientMarketingList, ClientMarketingPreference } from '@beauty/api-client';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { FieldError, RetryBox } from '../ui';

const path = '/v1/client/me/marketing';

export function ClientMarketing({ onSignedOut }: { onSignedOut: () => void }) {
  const { t, locale } = useI18n();
  const [list, setList] = useState<ClientMarketingList>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    api<ClientMarketingList>(path, { auth: false, query: { locale } })
      .then((data) => {
        if (current) setList(data);
      })
      .catch((cause) => {
        if (!current) return;
        if (cause instanceof ApiError && cause.status === 401) onSignedOut();
        else setError(errorText(t, cause));
      });
    return () => {
      current = false;
    };
  }, [attempt, locale, onSignedOut, t]);

  if (error)
    return (
      <RetryBox
        onRetry={() => {
          setError('');
          setAttempt((n) => n + 1);
        }}
      >
        {error}
      </RetryBox>
    );
  if (!list?.items.length) return null;
  return (
    <div role="group" aria-label={list.text} className="stack">
      <p className="small">{list.text}</p>
      {list.items.map((item) => (
        <SalonToggle key={item.customerId} item={item} text={list.text} onSignedOut={onSignedOut} />
      ))}
    </div>
  );
}

function SalonToggle({
  item,
  text,
  onSignedOut,
}: {
  item: ClientMarketingPreference;
  text: string;
  onSignedOut: () => void;
}) {
  const { t, locale } = useI18n();
  const [granted, setGranted] = useState(item.granted);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const errorId = 'marketing-error-' + item.customerId;

  async function change(next: boolean) {
    setBusy(true);
    setError('');
    try {
      const saved = await api<ClientMarketingPreference>(path + '/' + item.customerId, {
        method: 'PUT',
        auth: false,
        body: { granted: next, locale },
      });
      setGranted(saved.granted);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSignedOut();
      else setError(errorText(t, cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label className="check">
        <input
          type="checkbox"
          checked={granted}
          disabled={busy}
          aria-label={`${item.salonName}. ${text}`}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => void change(event.target.checked)}
        />
        <span>{item.salonName}</span>
      </label>
      <FieldError id={errorId} text={error || undefined} />
    </div>
  );
}
