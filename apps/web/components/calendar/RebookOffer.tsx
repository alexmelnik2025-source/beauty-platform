'use client';

import { useEffect, useState } from 'react';
import { FieldError } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { useSubmitLock } from '@/lib/submit-lock';
import type { RebookOffer as Offer } from '@/lib/types';

/**
 * AU-C8 (owner 08.12.2026): on a «Nie przyszedł» visit, «Wyślij propozycję nowego terminu» —
 * one e-mail «Umów nowy termin» with the booking link, once per visit. Shown only when the
 * salon switched it on (off until the owner approves the words) and the client has an e-mail.
 */
export function RebookOffer({ base, appointmentId }: { base: string; appointmentId: string }) {
  const { t } = useI18n();
  const w = t.appointment.rebookOffer;
  const url = `${base}/appointments/${appointmentId}/rebook-offer`;
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState('');
  const { busy, lock, unlock } = useSubmitLock();

  useEffect(() => {
    setOffer(null);
    api<Offer>(url)
      .then(setOffer)
      .catch(() => setOffer(null));
  }, [url]);

  if (!offer || !offer.enabled) return null;
  if (offer.sentAt) {
    return (
      <p className="small muted" data-testid="rebook-offer-sent">
        {w.sent}
      </p>
    );
  }
  if (!offer.available) return null;

  async function send() {
    if (!lock()) return;
    setError('');
    try {
      setOffer(await api<Offer>(url, { method: 'POST' }));
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      unlock();
    }
  }

  return (
    <div className="stack">
      <button
        type="button"
        className="btn btn--quiet"
        disabled={busy}
        aria-describedby={error ? 'rebook-offer-error' : undefined}
        onClick={() => void send()}
      >
        {w.send}
      </button>
      <span className="small muted">{w.hint}</span>
      <FieldError id="rebook-offer-error" text={error} />
    </div>
  );
}
