'use client';

import { useEffect, useRef, useState } from 'react';
import type { components } from '@beauty/api-client';
import { api, newIdempotencyKey } from '@/lib/api';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import { useSession } from './Session';
import { ErrorBox } from './ui';

type Preview = components['schemas']['CustomerMergePreview'];
type Pair = Preview['pairs'][number];

export function MergeCards({ id, onMerged }: { id: string; onMerged: () => void }) {
  const { orgId } = useSession();
  const { t, locale } = useI18n();
  const path = '/v1/organizations/' + orgId + '/customers/' + id + '/merge';
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const current = useRef('');
  const c = t.clients;
  useEffect(() => {
    current.current = path;
    let active = true;
    void api<Preview>(path)
      .then((value) => {
        if (active) setPairs(value.pairs);
      })
      .catch(() => {
        /* The underlying card remains usable. */
      });
    return () => {
      active = false;
      current.current = '';
    };
  }, [path]);

  async function confirm(pair: Pair) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api<components['schemas']['CustomerMergeResult']>(path, {
        method: 'POST',
        body: pair.confirmation,
        idempotencyKey: newIdempotencyKey(),
      });
      if (result.id !== pair.keep.id) throw new Error('Unexpected merged customer');
      if (current.current === path) {
        setPairs([]);
        onMerged();
      }
    } catch (e) {
      if (current.current === path) setError(errorText(t, e));
    } finally {
      pending.current = false;
      if (current.current === path) setBusy(false);
    }
  }

  if (!pairs?.length) return null;
  return (
    <section className="note" style={{ overflowWrap: 'anywhere' }} aria-label={c.mergeCards}>
      <strong>{c.samePhone}</strong>{' '}
      {!expanded ? (
        <button
          type="button"
          className="btn btn--quiet btn--small"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
        >
          {c.mergeCards}
        </button>
      ) : (
        <>
          <p>{c.mergeCheck}</p>
          {pairs.map((pair) => (
            <div key={pair.keep.id + pair.move.id}>
              <p>{pair.confirmation.phone}</p>
              {[pair.keep, pair.move].map((card) => (
                <div key={card.id} style={{ marginBlock: 12 }}>
                  <strong>{card.name}</strong> {card.email}
                  <div>
                    {c.visits} · {card.visits}
                  </div>
                  <div>
                    {t.loyalty.clientTitle} ·{' '}
                    {card.bonuses
                      .map((b) => formatPrice(b.balance, b.currency, LOCALE_TAGS[locale]))
                      .join(' / ') || '0'}
                  </div>
                  <div>
                    {t.vouchers.title} · {card.vouchers}
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>
                    {c.note} · {card.note || '—'}
                  </div>
                </div>
              ))}
              <button
                type="button"
                className="btn"
                disabled={busy}
                aria-label={[c.mergeConfirm, pair.move.name, pair.keep.name, pair.keep.email].join(
                  ' · ',
                )}
                onClick={() => void confirm(pair)}
              >
                {c.mergeConfirm}
              </button>
            </div>
          ))}
          <ErrorBox>{error}</ErrorBox>
          <button
            type="button"
            className="btn btn--quiet"
            disabled={busy}
            onClick={() => {
              setExpanded(false);
              setError('');
            }}
          >
            {t.common.cancel}
          </button>
        </>
      )}
    </section>
  );
}
