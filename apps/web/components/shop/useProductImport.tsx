'use client';

import { useEffect, useRef, useState } from 'react';
import { api, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { useSession } from '../Session';
import { FieldError } from '../ui';

const BATCH_SIZE = 200;
const KEEP_MS = 24 * 60 * 60_000;

type Selection = { key: string; online: boolean };
interface Totals {
  created: number;
  updated: number;
  skipped: number;
  photosAdded: number;
}
interface Job extends Totals {
  id: string;
  started: number;
  feedId?: string;
  items: Selection[];
  offset: number;
}

// Keep only the selection and counters in this tab, never the file or Base credentials.
function restore(key: string): Job | null {
  try {
    const job: Job | null = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      job &&
      Date.now() - job.started < KEEP_MS &&
      Array.isArray(job.items) &&
      job.offset >= 0 &&
      job.offset < job.items.length
    )
      return job;
    sessionStorage.removeItem(key);
  } catch {
    // Storage may be disabled. In-memory retries still work.
  }
  return null;
}

export function useProductImport(
  base: string,
  scope: string | null,
  onDone: (summary: string) => void,
) {
  const { me } = useSession();
  const { t } = useI18n();
  const s = t.shopIntegrations;
  const key = `shop-import:${me.user.id}:${base}:${scope}`;
  const [job, setJob] = useState<Job | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);

  useEffect(() => {
    setJob(scope ? restore(key) : null);
    setError('');
    return () => {
      active.current = false;
    };
  }, [key, scope]);

  const save = (next: Job | null) => {
    setJob(next);
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
    } catch {
      // Quota exceeded or storage disabled.
    }
  };

  const run = async (initial: Job) => {
    if (active.current) return;
    active.current = true;
    setRunning(true);
    setError('');
    let current = initial;
    save(current);
    try {
      const endpoint = current.feedId
        ? `${base}/${encodeURIComponent(current.feedId)}/import`
        : `${base}/import`;
      while (current.offset < current.items.length) {
        const batch = current.items.slice(current.offset, current.offset + BATCH_SIZE);
        const items = current.feedId
          ? batch
          : batch.map(({ key, online }) => ({ externalId: key, online }));
        const res = await api<Omit<Totals, 'skipped'> & { skipped: unknown[] }>(endpoint, {
          method: 'POST',
          body: { items },
          // A lost response must replay exactly this batch, including its original totals.
          idempotencyKey: `${current.id}-${current.offset}`,
        });
        if (!active.current) return;
        current = {
          ...current,
          offset: current.offset + batch.length,
          created: current.created + res.created,
          updated: current.updated + res.updated,
          skipped: current.skipped + res.skipped.length,
          photosAdded: current.photosAdded + res.photosAdded,
        };
        if (current.offset < current.items.length) save(current);
      }
      save(null);
      const summary = fill(s.imported, {
        created: String(current.created),
        updated: String(current.updated),
        skipped: String(current.skipped),
      });
      onDone(
        current.photosAdded
          ? summary + ' ' + fill(s.importedPhotos, { n: String(current.photosAdded) })
          : summary,
      );
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      active.current = false;
      setRunning(false);
    }
  };

  const start = (items: Selection[], feedId?: string) => {
    void run({
      id: newIdempotencyKey(),
      started: Date.now(),
      feedId,
      items,
      offset: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      photosAdded: 0,
    });
  };
  const errorId = base.endsWith('/feed') ? 'feed-import-error' : 'base-import-error';
  const panel = (
    <>
      {job && (
        <div className="stack" data-testid="integration-picker">
          <p className="small" role="status">
            {fill(s.importProgress, { done: String(job.offset), total: String(job.items.length) })}
          </p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {!running && (
              <button
                type="button"
                className="btn"
                aria-describedby={error ? errorId : undefined}
                onClick={() => void run(job)}
              >
                {s.resumeImport}
              </button>
            )}
            <button
              type="button"
              className="btn btn--quiet"
              onClick={() => {
                active.current = false;
                setError('');
                save(null);
              }}
            >
              {t.common.cancel}
            </button>
          </div>
        </div>
      )}
      <FieldError id={errorId} text={error || undefined} />
    </>
  );
  return { start, panel, busy: running || Boolean(job) };
}
