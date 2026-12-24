import {
  batchSummary,
  emptyDraft,
  fields,
  stockChange,
  stockSummary,
  type Draft,
  type Editor,
  type Field,
  type ShopStock,
  type StockChange,
} from './shopStock';
import type { StockWords } from './shopStockWords';

type State = {
  stock?: ShopStock;
  busy?: boolean;
  error?: string;
  editor?: Editor;
  draft: Draft;
  invalid?: { field: Field; error: string };
};

export const closedStock: State = { draft: emptyDraft };

// Both clients use the same commands and validation. After an ambiguous write
// only a fresh read is allowed, never a replay of a count or price.
export function stockPanel(
  state: State,
  set: (next: State) => void,
  w: StockWords,
  money: (price: number) => string,
  request: (change?: StockChange) => Promise<ShopStock>,
  errorText: (cause: unknown) => string,
) {
  const { stock, editor, draft } = state;
  async function run(change?: StockChange) {
    if (state.busy) return;
    set({ ...state, busy: true, error: undefined });
    try {
      set({ ...closedStock, stock: await request(change) });
    } catch (cause) {
      if (cause instanceof Error && 'code' in cause && cause.code === 'LOT_CONFLICT') {
        set({ ...state, invalid: { field: 'code', error: w.conflict } });
      } else {
        set({
          ...closedStock,
          error: [errorText(cause), change && w.reload].filter(Boolean).join(' '),
        });
      }
    }
  }
  function edit(next?: Editor) {
    set({
      stock,
      editor: next,
      draft:
        typeof next !== 'object'
          ? emptyDraft
          : 'label' in next
            ? {
                ...emptyDraft,
                expiresOn: next.label.expiresOn ?? '',
                paoMonths: String(next.label.paoMonths ?? ''),
              }
            : { ...emptyDraft, quantity: String(next.quantity) },
    });
  }
  function save() {
    if (!stock || !editor) return;
    const result = stockChange(w, stock, editor, draft);
    if ('change' in result) return run(result.change);
    set({ ...state, invalid: result });
  }

  const rows: { text?: string; label?: string; action?: () => void }[] = [];
  if (stock && !editor) {
    rows.push({ text: stockSummary(w, stock) });
    if (!stock.canAssign)
      rows.push({ text: stock.stockQuantity === null ? w.untracked : w.unlinked });
    for (const lot of stock.lots) {
      rows.push({
        text: batchSummary(w, lot),
        label: w.count + ' · ' + lot.code,
        action: () => edit(lot),
      });
      rows.push({ label: w.editLabel + ' · ' + lot.code, action: () => edit({ label: lot }) });
    }
    if (stock.canAssign && stock.pending) rows.push({ label: w.add, action: () => edit('add') });
    const regular = stock.compareAtPriceGrosze ?? stock.priceGrosze;
    rows.push({
      text: w.regular + ' · ' + money(regular),
      label: regular > 1 ? w.promotion : undefined,
      action: () => edit('promotion'),
    });
    if (stock.compareAtPriceGrosze)
      rows.push({
        text: w.promotion + ' · ' + money(stock.priceGrosze),
        label: w.end,
        action: () => run({ action: 'promotion', version: stock.version, priceGrosze: null }),
      });
  }
  const inputs = editor
    ? fields(editor).map((field) => ({
        field,
        label: w[field],
        value: draft[field],
        error: state.invalid?.field === field ? state.invalid.error : undefined,
        update: (value: string) =>
          set({ ...state, draft: { ...draft, [field]: value }, invalid: undefined }),
      }))
    : [];
  return {
    open: !!(stock || state.error || state.busy),
    toggle: () => (stock || state.error ? set(closedStock) : run()),
    retry: () => run(),
    save,
    cancel: () => edit(),
    rows,
    inputs,
    context:
      editor === 'promotion' && stock
        ? w.regular + ' · ' + money(stock.compareAtPriceGrosze ?? stock.priceGrosze)
        : typeof editor === 'object'
          ? batchSummary(w, 'label' in editor ? editor.label : editor)
          : stock && editor
            ? stockSummary(w, stock)
            : undefined,
  };
}
