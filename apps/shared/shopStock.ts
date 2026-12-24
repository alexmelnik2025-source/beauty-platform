import type { StockWords } from './shopStockWords';

export type Batch = {
  id: string;
  manufacturer: string;
  code: string;
  quantity: number;
  held: number;
  expiresOn: string | null;
  paoMonths: number | null;
  status: 'unchecked' | 'pending' | 'approved' | 'rejected' | 'expired' | 'invalid' | 'recalled';
};

export type ShopStock = {
  version: string;
  stockQuantity: number | null;
  free: number | null;
  held: number;
  pending: number | null;
  lots: Batch[];
  canAssign: boolean;
  priceGrosze: number;
  compareAtPriceGrosze: number | null;
};

export type StockChange = { version: string } & (
  | { action: 'promotion'; priceGrosze: number | null }
  | { action: 'label'; lotId: string; expiresOn: string | null; paoMonths: number | null }
  | { action: 'count'; lotId: string; quantity: number }
  | {
      action: 'add';
      manufacturer: string;
      code: string;
      quantity: number;
      expiresOn: string | null;
      paoMonths: number | null;
    }
);

export function stockSummary(w: StockWords, s: ShopStock) {
  const values = [w.stock + ' ' + (s.stockQuantity ?? '—'), w.held + ' ' + s.held];
  if (s.free !== null) values.push(w.free + ' ' + s.free, w.pending + ' ' + s.pending);
  return values.join(' · ');
}

export function batchSummary(w: StockWords, b: Batch) {
  const status =
    b.status === 'pending'
      ? w.pendingReview
      : b.status === 'invalid'
        ? w.invalidReview
        : w[b.status];
  return [
    b.manufacturer,
    'LOT ' + b.code,
    b.expiresOn,
    b.paoMonths && 'PAO ' + b.paoMonths + 'M',
    status,
    w.quantity + ' ' + b.quantity,
    w.held + ' ' + b.held,
  ]
    .filter(Boolean)
    .join(' · ');
}

export type Editor = 'add' | 'promotion' | Batch | { label: Batch };
export const emptyDraft = {
  manufacturer: '',
  code: '',
  expiresOn: '',
  paoMonths: '',
  quantity: '',
  promotion: '',
};
export type Draft = typeof emptyDraft;
export type Field = keyof Draft;
export function fields(editor: Editor): Field[] {
  return editor === 'add'
    ? ['manufacturer', 'code', 'expiresOn', 'paoMonths', 'quantity']
    : editor === 'promotion'
      ? ['promotion']
      : 'label' in editor
        ? ['expiresOn', 'paoMonths']
        : ['quantity'];
}

export function stockChange(
  w: StockWords,
  s: ShopStock,
  editor: Editor,
  draft: Draft,
): { change: StockChange } | { field: Field; error: string } {
  const { version } = s;
  if (editor === 'promotion') {
    const parts = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(draft.promotion.trim());
    const priceGrosze = parts
      ? Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'))
      : 0;
    if (!priceGrosze || priceGrosze >= (s.compareAtPriceGrosze ?? s.priceGrosze))
      return { field: 'promotion', error: w.lower };
    return { change: { action: 'promotion', version, priceGrosze } };
  }
  const manufacturer = draft.manufacturer.trim();
  const code = draft.code.trim();
  const expiresOn = draft.expiresOn.trim() || null;
  const months = draft.paoMonths.trim();
  const paoMonths = months ? Number(months) : null;
  if (editor === 'add' || 'label' in editor) {
    if (editor === 'add' && !manufacturer) return { field: 'manufacturer', error: w.required };
    if (editor === 'add' && !code) return { field: 'code', error: w.required };
    if (!expiresOn && !months) return { field: 'expiresOn', error: w.required + ' ' + w.paoMonths };
    if (
      expiresOn &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) ||
        !Number.isFinite(Date.parse(expiresOn)) ||
        new Date(expiresOn).toISOString().slice(0, 10) !== expiresOn)
    )
      return { field: 'expiresOn', error: w.invalid };
    if (paoMonths !== null && (!/^\d+$/.test(months) || paoMonths < 1 || paoMonths > 120))
      return { field: 'paoMonths', error: w.range + ' 1–120' };
    if (editor !== 'add')
      return { change: { action: 'label', version, lotId: editor.label.id, expiresOn, paoMonths } };
  }
  const quantity = Number(draft.quantity);
  const min = editor === 'add' ? 1 : editor.held;
  const max = (s.pending ?? 0) + (editor === 'add' ? 0 : editor.quantity);
  if (!/^\d+$/.test(draft.quantity.trim()) || quantity < min || quantity > max)
    return { field: 'quantity', error: w.range + ' ' + min + '–' + max };
  return {
    change:
      editor === 'add'
        ? { action: 'add', version, manufacturer, code, expiresOn, paoMonths, quantity }
        : { action: 'count', version, lotId: editor.id, quantity },
  };
}
