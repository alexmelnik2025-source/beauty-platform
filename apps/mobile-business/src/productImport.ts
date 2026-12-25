import type { BusinessApi } from './api';

type ImportApi = ReturnType<BusinessApi['productImport']>;
type Page = Awaited<ReturnType<ImportApi['page']>>;
type Feed = Awaited<ReturnType<ImportApi['preview']>>;
export type ImportRow = Pick<Feed['products'][number], 'key' | 'name' | 'priceGrosze' | 'stock'>;
export type Preview = { feedId: string | null; unreadable: number; products: ImportRow[] };

export async function basePreview(read: (page: number) => Promise<Page>): Promise<Preview> {
  const rows = new Map<string, ImportRow>();
  for (let page = 1; ; page++) {
    const result = await read(page);
    if (result.page !== page || typeof result.hasMore !== 'boolean')
      throw new Error('Invalid page');
    for (const { externalId, name, priceGrosze, stock } of result.products) {
      rows.set(externalId, { key: externalId, name, priceGrosze, stock });
    }
    if (!result.hasMore) break;
  }
  return { products: [...rows.values()], feedId: null, unreadable: 0 };
}

type Reason =
  | Awaited<ReturnType<ImportApi['fromBase'] | ImportApi['fromFile']>>['skipped'][number]['reason']
  | 'unreadable';
export type ImportSummary = { loaded: number; skipped: number; reasons: Map<Reason, number> };

export async function importSelected(
  api: ImportApi,
  preview: Preview,
  selected: ReadonlySet<string>,
  channels: { inSalonShop: boolean; online: boolean },
  signal: AbortSignal,
): Promise<ImportSummary> {
  const { feedId, unreadable } = preview;
  const keys = preview.products.map((p) => p.key).filter((key) => selected.has(key));
  const size = feedId === null ? 200 : 500;
  const reasons = new Map<Reason, number>();
  if (unreadable) reasons.set('unreadable', unreadable);
  let loaded = 0;
  let skipped = unreadable;
  for (let start = 0; start < keys.length; start += size) {
    if (signal.aborted) throw new Error('Import cancelled');
    const batch = keys.slice(start, start + size);
    const result =
      feedId === null
        ? await api.fromBase(
            batch.map((externalId) => ({ externalId, ...channels })),
            signal,
          )
        : await api.fromFile(
            feedId,
            batch.map((key) => ({ key, ...channels })),
            signal,
          );
    const count = result.created + result.updated;
    if (count + result.skipped.length !== batch.length) throw new Error('Incomplete import result');
    loaded += count;
    skipped += result.skipped.length;
    for (const { reason } of result.skipped) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return { loaded, skipped, reasons };
}
