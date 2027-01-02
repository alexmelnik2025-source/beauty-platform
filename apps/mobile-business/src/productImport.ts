import type { BusinessApi } from './api';

type ImportApi = ReturnType<BusinessApi['productImport']>;
type Page = Awaited<ReturnType<ImportApi['page']>>;
type Feed = Awaited<ReturnType<ImportApi['preview']>>;
export type ImportRow = Pick<Feed['products'][number], 'key' | 'name' | 'priceGrosze' | 'stock'> & {
  nameReviewPending?: boolean;
};
export type Preview = { feedId: string | null; unreadable: number; products: ImportRow[] };

export async function basePreview(read: (page: number) => Promise<Page>): Promise<Preview> {
  const rows = new Map<string, ImportRow>();
  for (let page = 1; ; page++) {
    const result = await read(page);
    if (result.page !== page || typeof result.hasMore !== 'boolean')
      throw new Error('Invalid page');
    for (const { externalId, name, priceGrosze, stock, nameReviewPending } of result.products) {
      rows.set(externalId, { key: externalId, name, priceGrosze, stock, nameReviewPending });
    }
    if (!result.hasMore) break;
  }
  return { products: [...rows.values()], feedId: null, unreadable: 0 };
}

type Reason =
  | Awaited<ReturnType<ImportApi['fromBase'] | ImportApi['fromFile']>>['skipped'][number]['reason']
  | 'unreadable';
export type ImportSummary = { loaded: number; skipped: number; reasons: Map<Reason, number> };

/** What the batches sent so far have done: it survives a failed batch, so a retry goes on from it. */
export type ImportProgress = { summary: ImportSummary; done: Set<string> };

export function startProgress(unreadable: number): ImportProgress {
  const reasons = new Map<Reason, number>();
  if (unreadable) reasons.set('unreadable', unreadable);
  return { summary: { loaded: 0, skipped: unreadable, reasons }, done: new Set() };
}

// Limit each write separately. A stalled request must not lock the screen or
// update progress after the user has retried the same batch.
async function sendBatch(
  signal: AbortSignal,
  send: (signal: AbortSignal) => ReturnType<ImportApi['fromBase'] | ImportApi['fromFile']>,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel);
  const timer = setTimeout(cancel, 60_000);
  try {
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Import interrupted')), {
        once: true,
      });
    });
    return await Promise.race([send(controller.signal), stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export async function importSelected(
  api: ImportApi,
  preview: Preview,
  selected: ReadonlySet<string>,
  channels: { inSalonShop: boolean; online: boolean },
  signal: AbortSignal,
  progress = startProgress(preview.unreadable),
): Promise<ImportSummary> {
  const { feedId } = preview;
  const { summary, done } = progress;
  const keys = [
    ...new Set(
      preview.products.map((p) => p.key).filter((key) => selected.has(key) && !done.has(key)),
    ),
  ];
  const size = feedId === null ? 200 : 500;
  for (let start = 0; start < keys.length; start += size) {
    if (signal.aborted) throw new Error('Import cancelled');
    const batch = keys.slice(start, start + size);
    const result = await sendBatch(signal, (batchSignal) =>
      feedId === null
        ? api.fromBase(
            batch.map((externalId) => ({ externalId, ...channels })),
            batchSignal,
          )
        : api.fromFile(
            feedId,
            batch.map((key) => ({ key, ...channels })),
            batchSignal,
          ),
    );
    const count = result.created + result.updated;
    if (
      !Array.isArray(result.skipped) ||
      result.skipped.some((item) => typeof item?.reason !== 'string' || !item.reason) ||
      count + result.skipped.length !== batch.length
    )
      throw new Error('Incomplete import result');
    if (feedId !== null) {
      // A repeated or unrelated key can hide a missing result even when the totals match.
      const remaining = new Set(batch);
      for (const item of result.skipped) {
        if (!('key' in item) || !remaining.delete(item.key))
          throw new Error('Incomplete import result');
      }
    }
    summary.loaded += count;
    summary.skipped += result.skipped.length;
    for (const { reason } of result.skipped)
      summary.reasons.set(reason, (summary.reasons.get(reason) ?? 0) + 1);
    for (const key of batch) done.add(key);
  }
  return summary;
}
