'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from 'react';
import { api, ApiError, apiResponse, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { currencyLabel, formatPrice } from '@/lib/time';
import { forOrder, orderText, toOrderNames } from '@/lib/to-order';
import { parseBarcode } from '@/lib/barcode';
import type { Product, ProductList, StockHistory, StockOrders } from '@/lib/types';
import { orderedProducts, orderSuppliers, type OrderEdit } from '../../../shared/orderDraft';
import { useSession, useClock, decimalMark, useSalonTag } from '../Session';
import { ErrorBox, FieldError } from '../ui';
import { parseTip as parseAmount } from '../calendar/TipField';
import { DeliveryPrices } from './DeliveryDetails';
import { DeliveryPanel } from './DeliveryPanel';
import { InternalUsePanel, StockNumbers } from './InternalUsePanel';
import { OrderPanel } from './OrderPanel';
import { StocktakePanel } from './StocktakePanel';

/** "" → null (not counted), "12" → 12; anything else → undefined (wrong). Task 430. */
function parseStock(value: string): number | null | undefined {
  const text = value.trim();
  if (text === '') return null;
  return /^\d{1,6}$/.test(text) && Number(text) <= 100_000 ? Number(text) : undefined;
}

const stockInput = (n: number | null) => (n === null ? '' : String(n));

/** Task 448: "" → null (not written), "20,50" → 2050; anything else → undefined (wrong). */
function parseCost(value: string): number | null | undefined {
  if (value.trim() === '') return null;
  return parseAmount(value) ?? undefined;
}

/** Rounded as the server rounds it: 73.80 at 23% is 60.00 without VAT. */
function withoutVat(grosze: number, percent: number): number {
  const permille = Math.round(percent * 10);
  return grosze - Math.round((grosze * permille) / (1000 + permille));
}

/** Task 663: the fields of the new-product form that can be wrong. */
type NewField = 'name' | 'price' | 'stock' | 'cost' | 'low' | 'barcode';

/**
 * Task 663 (owner's rule: errors at the field): which field of the new-product form the server's
 * answer is about, or null (then it stays a line under the form).
 */
function newProductFieldOf(err: unknown): NewField | null {
  if (!(err instanceof ApiError)) return null;
  if (err.code === 'BARCODE_TAKEN') return 'barcode';
  if (err.code === 'STOCK_LIMIT') return 'stock';
  if (err.code !== 'VALIDATION_ERROR' || !Array.isArray(err.details)) return null;
  const paths = (err.details as { path?: string }[]).map((d) => d.path);
  const byPath: [string, NewField][] = [
    ['name', 'name'],
    ['priceGrosze', 'price'],
    ['stockQuantity', 'stock'],
    ['purchasePriceGrosze', 'cost'],
    ['lowStockAt', 'low'],
    ['barcode', 'barcode'],
  ];
  return byPath.find(([path]) => paths.includes(path))?.[1] ?? null;
}

const costInput = (n: number | null, tag: string) => (n === null ? '' : amountInput(n, tag));

/** 4500 → "45", 4550 → "45,50" — for the price field. */
function amountInput(hundredths: number, tag: string): string {
  const whole = Math.floor(hundredths / 100);
  const cents = hundredths % 100;
  return cents === 0
    ? String(whole)
    : `${whole}${decimalMark(tag)}${String(cents).padStart(2, '0')}`;
}

/**
 * Task 395: "Produkty" («Mój sklep») — the salon's own list of products sold at a visit (pomade,
 * shampoo…): add, change the name or price, "Nie sprzedajemy", remove. Past sales keep the
 * name and price they had. Owners and managers (the page is theirs).
 * Task 430: "W magazynie" — pieces in stock (empty = not counted); a sale at a visit takes them
 * away, "Brak" when none are left.
 * Task 434: "Kończy się przy" — the salon's own number of pieces that is already few; such products
 * get "Kończy się", and the ones to order are listed above.
 * Task 437: "CSV stanu magazynowego" — the list as a file for the supplier.
 * Task 438: "Dostawa" — the pieces that arrived are added to the stock by the server in one step.
 * Task 442: "Wartość magazynu" — what the pieces in stock are worth at the selling prices.
 * Task 441: "Historia" — the product's last stock changes (sale, delivery, by hand), who and when.
 * Task 457: "Inwentaryzacja" — the numbers counted on the shelf for all products at once.
 * Task 448: "Cena zakupu" — what the salon pays for one (empty = not written); the stock value is
 * also shown at these prices, and the report counts the margin of the products sold.
 * Task 463: "Dostawca" — whom the salon orders the product from; the stock CSV for one supplier.
 * Task 473: "Tekst zamówienia" — the products to order as a message for each supplier, with
 * suggested numbers of pieces; the owner changes what they like and copies it.
 * Task 476: "Przyjmij dostawę" — the pieces of the whole order at once.
 * Task 521: "Kod kreskowy" — the code on the package, typed or scanned (a scanner types it like a
 * keyboard); "Szukaj" finds a product by a piece of its name or its code.
 */
export function useShopInventory(base: string) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const clock = useClock();
  const p = t.products;
  const { location, role } = useSession();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [held, setHeld] = useState(new Map<string, number>());
  /** N71: pieces taken for work in the last 30 days, by product; whose "Do pracy" is open. */
  const [inWork, setInWork] = useState(new Map<string, number>());
  const [workOf, setWorkOf] = useState<string | null>(null);
  const pieceKeys = useRef(new Map<string, string>());
  const [adding, setAdding] = useState(false);
  const [inSalonShop, setInSalonShop] = useState(true);
  /** Task 461: pieces sold at the visits of the last 30 days, by product. */
  const [sold30, setSold30] = useState<Map<string, number>>(new Map());
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        name: string;
        price: string;
        cost: string;
        stock: string;
        low: string;
        supplier: string;
        barcode: string;
      }
    >
  >({});
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  /** The typed purchase price includes VAT; the one saved never does. */
  const [costHasVat, setCostHasVat] = useState(false);
  /** VAT inside product prices, %; null = the salon does not pay it. */
  const [vat, setVat] = useState<number | null>(null);
  const [stock, setStock] = useState('');
  const [low, setLow] = useState('');
  const [supplier, setSupplier] = useState('');
  /** Task 521: "Kod kreskowy" of the new product, and "Szukaj" over the list. */
  const [barcode, setBarcode] = useState('');

  /**
   * Task 663: the new-product fields already left (blur) — a wrong one says why under it then,
   * not while it is being typed; "+ Dodaj produkt" shows them all. The server's answer about one
   * field, the other answers under the form, and "Więcej ▸" opened when a wrong field is inside.
   */
  const [left, setLeft] = useState<Set<NewField>>(new Set());
  /** Task 708: "+ Dodaj" was pressed — an empty name or price is said under it from then on. */
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ field: NewField; text: string } | null>(null);
  const [addError, setAddError] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const newForm = useRef<HTMLFormElement>(null);
  /** Task 463: "" = the stock CSV of all suppliers. */
  const [csvSupplier, setCsvSupplier] = useState('');
  /** Task 470: the stock CSV with only the products to order. */
  const [csvToOrder, setCsvToOrder] = useState(false);
  const [historyOf, setHistoryOf] = useState<{
    id: string;
    rows: StockHistory['movements'];
  } | null>(null);
  const [deliveries, setDeliveries] = useState<Record<string, string>>({});
  const [writeOff, setWriteOff] = useState({ id: null as string | null, quantity: '', note: '' });
  /** Task 709: an error of "Przyjmij" / "Odpisz", said under the pieces of that product. */
  const [piecesError, setPiecesError] = useState<{ key: string; text: string } | null>(null);
  /**
   * Task 790 (owner's rule: errors where the action is): a refused "Zapisz", "Sprzedajemy",
   * "Historia" or "Usuń" of a product row is said under that row, not at the top of the list.
   */
  const [rowError, setRowError] = useState<{ id: string; text: string; field?: 'stock' } | null>(
    null,
  );
  /** Task 791: a refused "CSV stanu magazynowego" is said under that button. */
  const [csvError, setCsvError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stocktake, setStocktake] = useState(false);
  const [stocktakeDone, setStocktakeDone] = useState('');
  /** Task 476: "Przyjmij dostawę" open, and what it said after saving. */
  const [delivery, setDelivery] = useState(false);
  const [deliveryDone, setDeliveryDone] = useState('');
  /** Task 473: the order text being prepared (null = closed) and what copying it said. */
  const [order, setOrder] = useState<string | null>(null);
  const [orderStatus, setOrderStatus] = useState('');
  /** N75: the order drafts and what is on the way, read when they are needed. */
  const [orderPanel, setOrderPanel] = useState(false);
  const [book, setBook] = useState<StockOrders | null>(null);
  const [bookError, setBookError] = useState('');
  const [bookAttempt, readBook] = useState(0);
  const [orderEdits, setOrderEdits] = useState<Record<string, OrderEdit>>({});
  const [receiving, setReceiving] = useState<string>();
  const needsBook = orderPanel || delivery;
  useEffect(() => {
    if (!needsBook) return;
    let live = true;
    setBookError('');
    api<StockOrders>(`${base}/stock-orders`).then(
      (next) => live && setBook(next),
      (cause) => live && setBookError(errorText(t, cause)),
    );
    return () => {
      live = false;
    };
  }, [base, needsBook, bookAttempt, t]);
  const orderPlans = useMemo(
    () =>
      book && products
        ? orderSuppliers(products, { sold30, work30: inWork, held }, book, orderEdits)
        : [],
    [book, products, sold30, inWork, held, orderEdits],
  );

  const show = (list: Product[]) => {
    setProducts(list);
    setDrafts(
      Object.fromEntries(
        list.map((x) => [
          x.id,
          {
            name: x.name,
            price: amountInput(x.priceGrosze, tag),
            cost: costInput(x.purchasePriceGrosze, tag),
            stock: stockInput(x.stockQuantity),
            low: stockInput(x.lowStockAt),
            supplier: x.supplier ?? '',
            barcode: x.barcode ?? '',
          },
        ]),
      ),
    );
  };

  // A promotion changes one price. Reloading all rows here would discard unsaved edits.
  const syncPrice = (
    product: Product,
    priceGrosze: number,
    compareAtPriceGrosze: number | null,
  ) => {
    if (
      product.priceGrosze === priceGrosze &&
      (product.compareAtPriceGrosze ?? null) === compareAtPriceGrosze
    )
      return;
    const { id } = product;
    setProducts(
      (list) =>
        list &&
        list.map((row) => (row.id === id ? { ...row, priceGrosze, compareAtPriceGrosze } : row)),
    );
    setDrafts((current) => {
      const draft = current[id];
      if (!draft || parseAmount(draft.price) !== product.priceGrosze) return current;
      return { ...current, [id]: { ...draft, price: amountInput(priceGrosze, tag) } };
    });
  };

  const load = useCallback(async () => {
    try {
      const list = await api<ProductList>(`${base}/products`);
      setSold30(new Map(list.sold30Days.map((x) => [x.productId, x.quantity])));
      setVat(list.productVatPercent ?? null);
      setHeld(new Map(list.reserved?.map((row) => [row.productId, row.quantity])));
      setInWork(new Map(list.inWork30Days?.map((row) => [row.productId, row.quantity])));
      show(list.products);
    } catch (err) {
      setError(errorText(t, err));
    }
  }, [base, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(
    action: () => Promise<unknown>,
    onError?: (text: string, error: unknown) => void | Promise<void>,
  ) {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
      if (historyOf) {
        // The open history shows the change too (gone with a removed product).
        const res = await api<StockHistory>(`${base}/products/${historyOf.id}/stock-history`).catch(
          () => null,
        );
        setHistoryOf(res ? { id: historyOf.id, rows: res.movements } : null);
      }
      return true;
    } catch (err) {
      if (onError) await onError(errorText(t, err), err);
      else setError(errorText(t, err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  /**
   * Task 709: "Przyjmij" (delivery) and "Odpisz" (write-off) always work — an empty or wrong number of
   * pieces, or the server's answer (e.g. fewer pieces in stock), is said under the field, the cursor goes there.
   */
  function changePieces(
    key: string,
    value: string,
    path: 'restock' | 'write-off',
    productId: string,
    extra: Record<string, string>,
    done: () => void,
  ) {
    const quantity = parseStock(value);
    const field = () => document.getElementById(`pieces-${key}`)?.focus();
    if (!quantity) {
      setPiecesError({ key, text: p.wrongPieces });
      field();
      return;
    }
    setPiecesError(null);
    const url = `${base}/products/${productId}/${path}`;
    const body = { quantity, ...extra };
    // A lost response can be retried even after working on a different row.
    const signature = JSON.stringify([url, body]);
    const idempotencyKey = pieceKeys.current.get(signature) ?? newIdempotencyKey();
    pieceKeys.current.set(signature, idempotencyKey);
    void run(
      async () => {
        await api(url, { method: 'POST', body, idempotencyKey });
        pieceKeys.current.delete(signature);
      },
      (text) => {
        setPiecesError({ key, text });
        field();
      },
    ).then((ok) => ok && done());
  }
  /** Task 790: typing in a product row takes back what the server said under it. */
  const editRow = (id: string, draft: (typeof drafts)[string]) => {
    setDrafts({ ...drafts, [id]: draft });
    if (rowError?.id === id) setRowError(null);
  };
  const rowErrorText = (id: string) => (rowError?.id === id ? rowError.text : '');
  const piecesText = (key: string) => (piecesError?.key === key ? piecesError.text : '');
  const piecesProps = (key: string) => {
    const text = piecesText(key);
    return {
      id: `pieces-${key}`,
      'aria-invalid': text ? true : undefined,
      'aria-describedby': text ? `pieces-${key}-error` : undefined,
    } as const;
  };
  const piecesFieldError = (key: string) =>
    piecesText(key) ? (
      <span style={{ flexBasis: '100%' }}>
        <FieldError id={`pieces-${key}-error`} text={piecesText(key)} />
      </span>
    ) : null;

  /** Task 437: the stock list as a CSV file (the server names it). */
  async function downloadStock() {
    setBusy(true);
    setError('');
    setCsvError('');
    try {
      const res = await apiResponse(`${base}/products/export.csv`, {
        query: {
          locale,
          ...(csvFor ? { supplier: csvFor } : {}),
          ...(csvToOrder ? { toOrder: 'true' } : {}),
        },
      });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download =
        /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'stock.csv';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (err) {
      setCsvError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleHistory(id: string) {
    if (historyOf?.id === id) {
      setHistoryOf(null);
      return;
    }
    setError('');
    setRowError(null);
    try {
      const res = await api<StockHistory>(`${base}/products/${id}/stock-history`);
      setHistoryOf({ id, rows: res.movements });
    } catch (err) {
      setRowError({ id, text: errorText(t, err) });
    }
  }

  const newPrice = parseAmount(price);
  const typedCost = parseCost(cost);
  const newCost = typedCost && vat && costHasVat ? withoutVat(typedCost, vat) : typedCost;
  const newStock = parseStock(stock);
  const newLow = parseStock(low);
  const newBarcode = parseBarcode(barcode);
  /** Task 521: the products "Szukaj" finds (all when it is empty). */
  const counted = (products ?? []).filter((x) => x.stockQuantity !== null);
  const stockPieces = counted.reduce((n, x) => n + (x.stockQuantity ?? 0), 0);
  const stockValue = counted.reduce((sum, x) => sum + (x.stockQuantity ?? 0) * x.priceGrosze, 0);
  // Task 448: at purchase prices — only when every counted product has one.
  const stockCost = counted.every((x) => x.purchasePriceGrosze !== null)
    ? counted.reduce((sum, x) => sum + (x.stockQuantity ?? 0) * (x.purchasePriceGrosze ?? 0), 0)
    : null;
  /** Task 461: "Sprzedano w 30 dni: 3 szt. · starczy na ~20 dni" — how fast it sells. */
  const pace = (x: Product): string | null => {
    const n = sold30.get(x.id);
    if (!n) return null;
    const days =
      x.stockQuantity !== null && x.stockQuantity > 0
        ? Math.floor((x.stockQuantity * 30) / n)
        : null;
    return [
      fill(p.sold30, { n: String(n) }),
      days === null ? '' : fill(p.lastsDays, { days: String(days) }),
    ]
      .filter(Boolean)
      .join(' · ');
  };
  /** Task 463: the suppliers written at the products, each once (any letter case), by name. */
  const suppliers = [
    ...new Map(
      (products ?? [])
        .filter((x) => x.supplier !== null)
        .map((x) => [x.supplier!.toLocaleLowerCase(), x.supplier!]),
    ).values(),
  ].sort((a, b) => a.localeCompare(b));
  const csvFor = suppliers.includes(csvSupplier) ? csvSupplier : '';
  const allOrdered = orderedProducts(orderPlans.map((x) => x.plan));
  const toOrder = (products ?? [])
    .map((x) => forOrder(x, held))
    .filter((x) => x.active && (x.lowStock || x.stockQuantity === 0));
  /** Task 663: what is wrong in each field of the new-product form ('' = fine). */
  const missingName = name.trim() === '';
  const missingPrice = price.trim() === '';
  const wrongNow: Record<NewField, string> = {
    name: tried && missingName ? t.onboarding.fieldRequired : '',
    price: missingPrice
      ? tried
        ? t.onboarding.fieldRequired
        : ''
      : newPrice === null
        ? p.wrongPrice
        : '',
    stock: newStock === undefined ? p.wrongStock : '',
    cost: newCost === undefined ? p.wrongPrice : '',
    low: newLow === undefined ? p.wrongStock : '',
    barcode: newBarcode === undefined ? p.wrongBarcode : '',
  };
  const newFieldError = (field: NewField): string =>
    (left.has(field) ? wrongNow[field] : '') ||
    (serverError?.field === field ? serverError.text : '');
  /** Task 722: the name of a field of a product row, before its error under the row. */
  const fieldLabel = (field: NewField): string =>
    ({
      name: p.name,
      price: p.price,
      cost: vat ? p.costNet : p.cost,
      barcode: p.barcode,
      stock: p.stock,
      low: p.low,
    })[field];
  /** Props of a new-product field: its error under it, said to screen readers too. */
  const newFieldProps = (field: NewField) => {
    const text = newFieldError(field);
    return {
      id: `shop-add-${field}`,
      'aria-invalid': text ? true : undefined,
      'aria-describedby': text ? `product-new-${field}-error` : undefined,
      onBlur: (event: FocusEvent<HTMLInputElement>) => {
        // Submitting validates every field. Keep the button in place until the click lands.
        if (
          event.relatedTarget instanceof HTMLButtonElement &&
          event.relatedTarget.type === 'submit'
        )
          return;
        setLeft((s) => (s.has(field) ? s : new Set(s).add(field)));
      },
    } as const;
  };
  const clearServer = (field: NewField) => {
    setAddError('');
    if (serverError?.field === field) setServerError(null);
  };
  // Task 708: the button always works (not silently off) — an empty name or price says so under it.
  const canAdd = !busy;

  async function addProduct() {
    const fields = Object.keys(wrongNow) as NewField[];
    const wrong = fields.filter(
      (field) =>
        wrongNow[field] || (field === 'name' && missingName) || (field === 'price' && missingPrice),
    );
    if (wrong.length > 0) {
      setTried(true);
      setLeft(new Set(fields));
      if (wrong.some((field) => field === 'cost' || field === 'low' || field === 'barcode')) {
        setMoreOpen(true);
      }
      // The cursor goes to the first wrong field (after "Więcej ▸" opens).
      window.setTimeout(() => {
        newForm.current?.querySelector<HTMLInputElement>(`#shop-add-${wrong[0]}`)?.focus();
      }, 0);
      return;
    }
    setBusy(true);
    setAddError('');
    setServerError(null);
    try {
      await api(`${base}/products`, {
        method: 'POST',
        body: {
          inSalonShop,
          name: name.trim(),
          priceGrosze: newPrice,
          purchasePriceGrosze: newCost,
          stockQuantity: newStock,
          lowStockAt: newLow,
          supplier: supplier.trim() || null,
          barcode: newBarcode,
        },
      });
      setAdding(false);
      setInSalonShop(true);
      setMoreOpen(false);
      setName('');
      setPrice('');
      setCost('');
      setCostHasVat(false);
      setStock('');
      setLow('');
      setSupplier('');
      setBarcode('');
      setLeft(new Set());
      setTried(false);
      await load();
    } catch (err) {
      const field = newProductFieldOf(err);
      if (field) {
        setServerError({ field, text: errorText(t, err) });
        if (field === 'cost' || field === 'low' || field === 'barcode') setMoreOpen(true);
      } else {
        setAddError(errorText(t, err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function rowSaveFailed(id: string, text: string, err: unknown) {
    if (
      err instanceof ApiError &&
      ['STOCK_CHANGED', 'BASE_STOCK_CONFIRMATION_REQUIRED'].includes(err.code)
    ) {
      // Refresh only this count. Keep other edits and never silently re-submit the stale draft.
      const list = await api<ProductList>(`${base}/products`).catch(() => null);
      const fresh = list?.products.find((row) => row.id === id);
      if (fresh) {
        const { stockQuantity, baseStockMode, lowStock } = fresh;
        setProducts(
          (current) =>
            current &&
            current.map((row) =>
              row.id === id ? { ...row, stockQuantity, baseStockMode, lowStock } : row,
            ),
        );
        setDrafts((current) =>
          current[id]
            ? { ...current, [id]: { ...current[id], stock: stockInput(fresh.stockQuantity) } }
            : current,
        );
      }
      setRowError({ id, text: p.stockChanged, field: 'stock' });
      return;
    }
    setRowError({ id, text });
  }

  const renderRow = (x: Product) => {
    const draft = drafts[x.id] ?? {
      name: x.name,
      price: amountInput(x.priceGrosze, tag),
      cost: costInput(x.purchasePriceGrosze, tag),
      stock: stockInput(x.stockQuantity),
      low: stockInput(x.lowStockAt),
      supplier: x.supplier ?? '',
      barcode: x.barcode ?? '',
    };
    const draftBarcode = parseBarcode(draft.barcode);
    const draftPrice = parseAmount(draft.price);
    const draftCost = parseCost(draft.cost);
    const draftStock = parseStock(draft.stock);
    const draftLow = parseStock(draft.low);
    const stockChanged = draftStock !== undefined && draftStock !== x.stockQuantity;
    const changed =
      draft.name.trim() !== x.name ||
      (draftPrice !== null && draftPrice !== x.priceGrosze) ||
      (draftCost !== undefined && draftCost !== x.purchasePriceGrosze) ||
      stockChanged ||
      (draftLow !== undefined && draftLow !== x.lowStockAt) ||
      (draft.supplier.trim() || null) !== x.supplier ||
      (draftBarcode !== undefined && draftBarcode !== x.barcode);
    /**
     * Task 722 (owner's rule: errors at the field): what is wrong in each field of the row,
     * said under the row at once (was only a red frame, and "Zapisz" was silently off).
     */
    const rowWrong: [NewField, string][] = (
      [
        ['name', draft.name.trim() === '' ? t.onboarding.fieldRequired : ''],
        [
          'price',
          draftPrice !== null
            ? ''
            : draft.price.trim() === ''
              ? t.onboarding.fieldRequired
              : p.wrongPrice,
        ],
        ['cost', draftCost === undefined ? p.wrongPrice : ''],
        ['barcode', draftBarcode === undefined ? p.wrongBarcode : ''],
        ['stock', draftStock === undefined ? p.wrongStock : ''],
        ['low', draftLow === undefined ? p.wrongStock : ''],
      ] as [NewField, string][]
    ).filter(([, text]) => text !== '');
    const rowProps = (field: NewField) => {
      if (rowError?.id === x.id && rowError.field === field)
        return {
          id: `product-${x.id}-stock`,
          'aria-invalid': true,
          'aria-describedby': `product-${x.id}-action-error`,
        } as const;
      const wrong = rowWrong.some(([f]) => f === field);
      return {
        id: `product-${x.id}-${field}`,
        'aria-invalid': wrong || undefined,
        'aria-describedby': wrong ? `product-${x.id}-${field}-error` : undefined,
      } as const;
    };
    return (
      <div className="commission-row" data-testid="product-row">
        <input
          aria-label={`${p.name} — ${x.name}`}
          {...rowProps('name')}
          value={draft.name}
          maxLength={80}
          onChange={(e) => editRow(x.id, { ...draft, name: e.target.value })}
          style={{ flex: '1 1 12rem' }}
        />
        <span className="commission-row__input">
          <input
            inputMode="decimal"
            aria-label={`${p.price} — ${x.name}`}
            {...rowProps('price')}
            value={draft.price}
            onChange={(e) => editRow(x.id, { ...draft, price: e.target.value })}
          />
          <span aria-hidden="true">{currencyLabel(location.currency)}</span>
        </span>
        <span className="commission-row__input">
          <input
            inputMode="decimal"
            aria-label={`${vat ? p.costNet : p.cost} — ${x.name}`}
            {...rowProps('cost')}
            placeholder={vat ? p.costPlaceholderNet : p.costPlaceholder}
            value={draft.cost}
            onChange={(e) => editRow(x.id, { ...draft, cost: e.target.value })}
          />
          <span aria-hidden="true">{currencyLabel(location.currency)}</span>
        </span>
        <input
          aria-label={`${p.supplier} — ${x.name}`}
          placeholder={p.supplier}
          value={draft.supplier}
          maxLength={80}
          onChange={(e) => editRow(x.id, { ...draft, supplier: e.target.value })}
          style={{ flex: '0 1 9rem', minWidth: 0 }}
        />
        <input
          aria-label={`${p.barcode} — ${x.name}`}
          {...rowProps('barcode')}
          placeholder={p.barcode}
          value={draft.barcode}
          maxLength={40}
          onChange={(e) => editRow(x.id, { ...draft, barcode: e.target.value })}
          style={{ flex: '0 1 9rem', minWidth: 0 }}
        />
        <span className="commission-row__input">
          <input
            inputMode="numeric"
            aria-label={`${p.stock} — ${x.name}`}
            {...rowProps('stock')}
            placeholder="—"
            value={draft.stock}
            onChange={(e) => editRow(x.id, { ...draft, stock: e.target.value })}
          />
          <span aria-hidden="true">{p.pieces}</span>
        </span>
        <span className="commission-row__input">
          <input
            inputMode="numeric"
            aria-label={`${p.low} — ${x.name}`}
            {...rowProps('low')}
            placeholder="—"
            value={draft.low}
            onChange={(e) => editRow(x.id, { ...draft, low: e.target.value })}
          />
          <span aria-hidden="true">{p.pieces}</span>
        </span>
        <span className="commission-row__input">
          <input
            inputMode="numeric"
            aria-label={`${p.restock} — ${x.name}`}
            placeholder="+"
            value={deliveries[x.id] ?? ''}
            {...piecesProps(`restock-${x.id}`)}
            onChange={(e) => {
              setDeliveries({ ...deliveries, [x.id]: e.target.value });
              if (piecesError?.key === `restock-${x.id}`) setPiecesError(null);
            }}
          />
          <button
            type="button"
            className="btn btn--quiet btn--small"
            aria-label={`${p.restockAdd} — ${x.name}`}
            disabled={busy}
            onClick={() =>
              changePieces(`restock-${x.id}`, deliveries[x.id] ?? '', 'restock', x.id, {}, () =>
                setDeliveries({ ...deliveries, [x.id]: '' }),
              )
            }
          >
            {p.restockAdd}
          </button>
        </span>
        {rowWrong.length > 0 ? (
          <span style={{ flexBasis: '100%' }} data-testid="product-row-errors">
            {rowWrong.map(([field, text]) => (
              <FieldError
                key={field}
                id={`product-${x.id}-${field}-error`}
                text={`${fieldLabel(field)}: ${text}`}
              />
            ))}
          </span>
        ) : null}
        {piecesFieldError(`restock-${x.id}`)}
        {forOrder(x, held).stockQuantity === 0 ? (
          <span className="badge" data-testid="product-out">
            {p.stockNone}
          </span>
        ) : x.lowStock ? (
          <span className="badge" data-testid="product-low">
            {p.lowBadge}
          </span>
        ) : null}
        {x.stockQuantity !== null ? (
          <StockNumbers
            toSell={forOrder(x, held).stockQuantity}
            aside={held.get(x.id) ?? 0}
            work={inWork.get(x.id) ?? 0}
          />
        ) : null}
        {pace(x) ? (
          <span className="small muted" data-testid="product-pace">
            {pace(x)}
          </span>
        ) : null}
        <button
          type="button"
          className="btn btn--small"
          disabled={busy || (!changed && rowWrong.length === 0)}
          aria-describedby={rowErrorText(x.id) ? `product-${x.id}-action-error` : undefined}
          onClick={() => {
            // Task 722: a wrong field sends the cursor to it — the text is already under it.
            if (rowWrong.length > 0) {
              document.getElementById(`product-${x.id}-${rowWrong[0]![0]}`)?.focus();
              return;
            }
            const manualStock = stockChanged && x.baseStockMode === 'base';
            if (manualStock && !window.confirm(p.manualStockAsk)) return;
            setRowError(null);
            void run(
              () =>
                api(`${base}/products/${x.id}`, {
                  method: 'PATCH',
                  body: {
                    name: draft.name.trim(),
                    priceGrosze: draftPrice,
                    purchasePriceGrosze: draftCost,
                    ...(stockChanged
                      ? { stockQuantity: draftStock, expectedStockQuantity: x.stockQuantity }
                      : {}),
                    ...(manualStock ? { baseStockMode: 'manual' } : {}),
                    lowStockAt: draftLow,
                    supplier: draft.supplier.trim() || null,
                    barcode: draftBarcode,
                  },
                }),
              (text, err) => rowSaveFailed(x.id, text, err),
            );
          }}
        >
          {p.save}
        </button>
        {x.baseStockMode === 'manual' && (
          <button
            type="button"
            className="link-btn small"
            disabled={busy || changed || rowWrong.length > 0}
            aria-label={`${p.resumeBaseStock} — ${x.name}`}
            onClick={() => {
              if (!window.confirm(p.resumeBaseStockAsk)) return;
              setRowError(null);
              void run(
                () =>
                  api(`${base}/products/${x.id}`, {
                    method: 'PATCH',
                    body: { baseStockMode: 'base' },
                  }),
                (text) => setRowError({ id: x.id, text }),
              );
            }}
          >
            {p.resumeBaseStock}
          </button>
        )}
        <label className="check small">
          <input
            type="checkbox"
            checked={x.active}
            disabled={busy}
            aria-describedby={rowErrorText(x.id) ? `product-${x.id}-action-error` : undefined}
            onChange={(e) => {
              setRowError(null);
              void run(
                () =>
                  api(`${base}/products/${x.id}`, {
                    method: 'PATCH',
                    body: { active: e.target.checked },
                  }),
                (text) => setRowError({ id: x.id, text }),
              );
            }}
          />
          <span>{p.active}</span>
        </label>
        <button
          type="button"
          className="link-btn small"
          aria-expanded={historyOf?.id === x.id}
          aria-label={p.historyFor.replace('{name}', x.name)}
          aria-describedby={rowErrorText(x.id) ? `product-${x.id}-action-error` : undefined}
          onClick={() => void toggleHistory(x.id)}
        >
          {p.history}
        </button>
        <button
          type="button"
          className="link-btn small"
          disabled={busy}
          onClick={() => {
            if (window.confirm(p.removeAsk.replace('{name}', x.name))) {
              setRowError(null);
              void run(
                () => api(`${base}/products/${x.id}`, { method: 'DELETE' }),
                (text) => setRowError({ id: x.id, text }),
              );
            }
          }}
          aria-describedby={rowErrorText(x.id) ? `product-${x.id}-action-error` : undefined}
        >
          {p.remove}
        </button>
        {rowErrorText(x.id) ? (
          <span style={{ flexBasis: '100%' }}>
            <FieldError id={`product-${x.id}-action-error`} text={rowErrorText(x.id)} />
          </span>
        ) : null}
        {x.stockQuantity !== null && x.stockQuantity > 0 ? (
          <>
            <button
              type="button"
              className="link-btn small"
              aria-expanded={workOf === x.id}
              aria-label={`${p.atWork.give} — ${x.name}`}
              onClick={() => setWorkOf(workOf === x.id ? null : x.id)}
            >
              {p.atWork.give}
            </button>
            {workOf === x.id ? (
              <InternalUsePanel
                base={base}
                product={x}
                toSell={forOrder(x, held).stockQuantity ?? 0}
                work={inWork.get(x.id) ?? 0}
                onSaved={() => {
                  setWorkOf(null);
                  void run(() => Promise.resolve());
                }}
              />
            ) : null}
            <button
              type="button"
              className="link-btn small"
              aria-expanded={writeOff.id === x.id}
              onClick={() =>
                setWriteOff({ id: writeOff.id === x.id ? null : x.id, quantity: '', note: '' })
              }
            >
              {p.writeOff}
            </button>
            {writeOff.id === x.id && (
              <div
                style={{
                  display: 'flex',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  marginBottom: '0.5rem',
                }}
                data-testid="stock-write-off"
              >
                <span className="commission-row__input">
                  <input
                    inputMode="numeric"
                    aria-label={`${p.writeOffQuantity} — ${x.name}`}
                    placeholder="−"
                    value={writeOff.quantity}
                    {...piecesProps(`write-off-${x.id}`)}
                    onChange={(e) => {
                      setWriteOff({ ...writeOff, quantity: e.target.value });
                      if (piecesError?.key === `write-off-${x.id}`) setPiecesError(null);
                    }}
                  />
                  <span aria-hidden="true">{p.pieces}</span>
                </span>
                <input
                  aria-label={p.writeOffNote}
                  placeholder={p.writeOffNote}
                  maxLength={120}
                  value={writeOff.note}
                  onChange={(e) => setWriteOff({ ...writeOff, note: e.target.value })}
                />
                <button
                  type="button"
                  className="btn btn--quiet btn--small"
                  aria-label={p.writeOffFor.replace('{name}', x.name)}
                  disabled={busy}
                  onClick={() =>
                    changePieces(
                      `write-off-${x.id}`,
                      writeOff.quantity,
                      'write-off',
                      x.id,
                      writeOff.note.trim() ? { note: writeOff.note.trim() } : {},
                      () => setWriteOff({ id: x.id, quantity: '', note: '' }),
                    )
                  }
                >
                  {p.writeOffAdd}
                </button>
                {piecesFieldError(`write-off-${x.id}`)}
              </div>
            )}{' '}
          </>
        ) : null}
        {historyOf?.id === x.id ? (
          <div style={{ flexBasis: '100%' }}>
            <DeliveryPrices key={x.purchasePriceGrosze} base={base} productId={x.id} />
            <div data-testid="stock-history">
              <h3 className="small">{p.historyFor.replace('{name}', x.name)}</h3>
              {historyOf.rows.length === 0 ? (
                <p className="small muted">{p.historyEmpty}</p>
              ) : (
                <ul className="small" style={{ margin: 0, paddingLeft: '1.2rem' }}>
                  {historyOf.rows.map((r) => (
                    <li key={r.id}>
                      {r.date} {clock(r.time)} · {p.historyKinds[r.kind]} ·{' '}
                      {p.historyRow
                        .replace('{change}', r.change > 0 ? `+${r.change}` : String(r.change))
                        .replace(
                          '{after}',
                          r.quantityAfter === null ? p.historyNotCounted : String(r.quantityAfter),
                        )}
                      {r.byName ? ` · ${r.byName}` : ''}
                      {r.note ? ` · ${r.note}` : ''}
                      {r.internalUse
                        ? ` · ${p.atWork.forWhom}: ${r.internalUse.staffName ?? p.atWork.everyone}`
                        : ''}
                      {r.internalUse?.cancelled ? ` · ${p.atWork.undone}` : null}
                      {r.internalUse && !r.internalUse.cancelled ? (
                        <>
                          {' '}
                          <button
                            type="button"
                            className="link-btn small"
                            disabled={busy}
                            aria-label={`${p.atWork.undo} — ${p.atWork.give}, ${r.date} ${clock(r.time)}`}
                            onClick={() => {
                              const id = r.internalUse!.id;
                              if (!window.confirm(fill(p.atWork.undoAsk, { n: String(-r.change) })))
                                return;
                              setRowError(null);
                              void run(
                                () =>
                                  api(`${base}/products/internal-use/${id}/cancel`, {
                                    method: 'POST',
                                  }),
                                (text) => setRowError({ id: x.id, text }),
                              );
                            }}
                          >
                            {p.atWork.undo}
                          </button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>{' '}
          </div>
        ) : null}
      </div>
    );
  };
  const help = (
    <>
      <p className="small muted">{p.hint}</p>
      <p className="small muted">{p.stockHint}</p>
      <p className="small muted">{p.lowHint}</p>
      <p className="small muted">{p.restockHint}</p>
      <p className="small muted">{p.writeOffHint}</p>
      <p className="small muted">{p.costHint}</p>
      <p className="small muted">{p.supplierHint}</p>
      <p className="small muted">{p.barcodeHint}</p>
    </>
  );
  const tools = (
    <>
      <ErrorBox>{error}</ErrorBox>
      {counted.length > 0 ? (
        <StockNumbers
          toSell={counted.reduce((n, x) => n + (forOrder(x, held).stockQuantity ?? 0), 0)}
          aside={[...held.values()].reduce((n, pieces) => n + pieces, 0)}
          work={[...inWork.values()].reduce((n, pieces) => n + pieces, 0)}
        />
      ) : null}
      {/* An opened list beside the buttons does not stretch them to its height. */}
      <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {products?.length ? (
          <>
            <button
              type="button"
              className="btn btn--quiet btn--small"
              aria-expanded={delivery}
              disabled={busy}
              onClick={() => {
                setDelivery(!delivery);
                setReceiving(undefined);
                setDeliveryDone('');
              }}
            >
              {p.delivery}
            </button>{' '}
            <button
              type="button"
              className="btn btn--quiet btn--small"
              aria-expanded={stocktake}
              disabled={busy}
              onClick={() => {
                setStocktake(!stocktake);
                setStocktakeDone('');
              }}
            >
              {p.stocktake}
            </button>
          </>
        ) : null}
        <details
          data-testid="products-order-panel"
          style={orderPanel ? { flexBasis: '100%' } : undefined}
          onToggle={(e) => e.target === e.currentTarget && setOrderPanel(e.currentTarget.open)}
        >
          <summary>{p.orderList}</summary>
          {toOrder.length > 0 ? (
            <p className="note" role="status" data-testid="products-to-order">
              {p.toOrder.replace(
                '{names}',
                toOrderNames(
                  toOrder,
                  (x) =>
                    x.stockQuantity === 0
                      ? p.stockNone
                      : p.stockLeft.replace('{n}', String(x.stockQuantity)),
                  p.toOrderNoSupplier,
                ),
              )}
            </p>
          ) : null}
          {book && products ? (
            <OrderPanel
              base={base}
              suppliers={orderPlans}
              sold30={sold30}
              book={book}
              edits={orderEdits}
              onEdits={setOrderEdits}
              onBook={setBook}
              onReceive={(sent) => {
                setReceiving(sent.id);
                setDeliveryDone('');
                setDelivery(true);
              }}
            />
          ) : bookError ? (
            <p>
              <span className="field-error">{bookError}</span>{' '}
              <button
                type="button"
                className="btn btn--quiet btn--small"
                onClick={() => readBook((n) => n + 1)}
              >
                {t.common.retry}
              </button>
            </p>
          ) : null}
          {toOrder.length > 0 || allOrdered.products.length > 0 ? (
            <div data-testid="products-order">
              <button
                type="button"
                className="btn btn--quiet btn--small"
                aria-expanded={order !== null}
                onClick={() => {
                  setOrderStatus('');
                  setOrder(
                    order !== null
                      ? null
                      : orderText(
                          book ? allOrdered.products : toOrder,
                          sold30,
                          {
                            title: p.orderTitle,
                            noSupplier: p.toOrderNoSupplier,
                            pieces: p.orderPieces,
                          },
                          allOrdered.pieces,
                        ),
                  );
                }}
              >
                {p.orderOpen}
              </button>
              {order !== null ? (
                <>
                  <p className="small muted">{p.orderHint}</p>
                  <textarea
                    aria-label={p.orderOpen}
                    value={order}
                    rows={Math.min(order.split('\n').length + 1, 16)}
                    style={{ width: '100%', maxWidth: 560, fontFamily: 'inherit' }}
                    onChange={(e) => {
                      setOrder(e.target.value);
                      setOrderStatus('');
                    }}
                  />
                  <p>
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => {
                        const text = order;
                        void (async () => {
                          try {
                            await navigator.clipboard.writeText(text);
                            setOrderStatus(p.orderCopied);
                          } catch {
                            setOrderStatus(p.orderCopyFailed);
                          }
                        })();
                      }}
                    >
                      {p.orderCopy}
                    </button>{' '}
                    <span className="small" role="status">
                      {orderStatus}
                    </span>
                  </p>
                </>
              ) : null}
            </div>
          ) : null}
          {toOrder.length === 0 && <p>{p.orderList}: 0</p>}
        </details>
        <details data-testid="products-more">
          <summary>{p.moreFields}</summary>
          {role !== 'staff' ? (
            <p className="small">
              <Link href={`/${locale}/app/shop/settings`} data-testid="my-shop-integrations">
                {p.integrationsLink}
              </Link>
            </p>
          ) : null}
          {counted.length > 0 ? (
            <p className="small" data-testid="products-stock-value">
              {p.stockValue
                .replace('{amount}', formatPrice(stockValue, location.currency, tag))
                .replace('{n}', String(stockPieces))}
              {stockCost !== null
                ? ` ${p.stockCostValue.replace(
                    '{amount}',
                    formatPrice(stockCost, location.currency, tag),
                  )}`
                : ''}
            </p>
          ) : null}
          {products && products.length > 0 ? (
            <p>
              <button
                type="button"
                className="btn btn--quiet btn--small"
                title={p.stockCsvHint}
                disabled={busy}
                aria-describedby={csvError ? 'products-stock-csv-error' : undefined}
                onClick={() => void downloadStock()}
              >
                {p.stockCsv}
              </button>{' '}
              <FieldError id="products-stock-csv-error" text={csvError} />
              {suppliers.length > 0 ? (
                <>
                  <select
                    aria-label={p.supplierCsv}
                    value={csvFor}
                    disabled={busy}
                    onChange={(e) => setCsvSupplier(e.target.value)}
                  >
                    <option value="">{p.supplierAll}</option>
                    {suppliers.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>{' '}
                </>
              ) : null}
              <label className="check small">
                <input
                  type="checkbox"
                  checked={csvToOrder}
                  disabled={busy}
                  onChange={(e) => setCsvToOrder(e.target.checked)}
                />{' '}
                {p.csvToOrder}
              </label>{' '}
            </p>
          ) : null}
        </details>
      </div>
      {stocktakeDone ? (
        <p className="note" role="status" data-testid="stocktake-done">
          {stocktakeDone}
        </p>
      ) : null}
      {deliveryDone ? (
        <p className="note" role="status" data-testid="delivery-done">
          {deliveryDone}
        </p>
      ) : null}
      {delivery && products && products.length > 0 ? (
        <DeliveryPanel
          key={receiving ?? ''}
          orders={book?.orders}
          receive={receiving}
          held={held}
          base={base}
          products={products}
          sold30={sold30}
          onSaved={(result) => {
            show(result.list);
            setDelivery(false);
            setReceiving(undefined);
            readBook((n) => n + 1);
            setOrder(null);
            setHistoryOf(null);
            setDeliveryDone(
              p.deliveryDone
                .replace('{pieces}', String(result.pieces))
                .replace('{products}', String(result.products)),
            );
          }}
        />
      ) : null}
      {stocktake && products && products.length > 0 ? (
        <StocktakePanel
          base={base}
          products={products}
          onSaved={(result) => {
            show(result.products);
            setStocktake(false);
            setHistoryOf(null);
            setStocktakeDone(
              p.stocktakeDone
                .replace('{changed}', String(result.changed))
                .replace('{missing}', String(result.missingPieces))
                .replace('{extra}', String(result.extraPieces)),
            );
          }}
        />
      ) : null}
    </>
  );
  const addForm = adding ? (
    <form
      id="shop-add"
      ref={newForm}
      className="stack product-new"
      aria-label={t.shop.add}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!canAdd) return;
        void addProduct();
      }}
    >
      <p className="small muted">{t.shop.addHint}</p>
      <div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
        <label className="field">
          <span>{p.newName}</span>
          <input
            value={name}
            maxLength={80}
            {...newFieldProps('name')}
            onChange={(e) => {
              setName(e.target.value);
              clearServer('name');
            }}
          />
          <FieldError id="product-new-name-error" text={newFieldError('name')} />
        </label>
        <label className="field">
          <span>
            {p.price} ({currencyLabel(location.currency)})
          </span>
          <input
            inputMode="decimal"
            value={price}
            {...newFieldProps('price')}
            onChange={(e) => {
              setPrice(e.target.value);
              clearServer('price');
            }}
          />
          <FieldError id="product-new-price-error" text={newFieldError('price')} />
        </label>
        <label className="field">
          <span>{p.stockNew}</span>
          <input
            inputMode="numeric"
            value={stock}
            placeholder="—"
            {...newFieldProps('stock')}
            onChange={(e) => {
              setStock(e.target.value);
              clearServer('stock');
            }}
          />
          <FieldError id="product-new-stock-error" text={newFieldError('stock')} />
        </label>
        <button
          type="submit"
          className="btn btn--small"
          disabled={!canAdd}
          aria-describedby={addError ? 'shop-add-save-error' : undefined}
        >
          {t.common.save}
        </button>
      </div>
      <details
        className="promo-more product-new__more"
        open={moreOpen}
        onToggle={(e) => setMoreOpen(e.currentTarget.open)}
      >
        <summary>{p.moreFields}</summary>
        {location.clientShop === false ? null : (
          <label className="check">
            <input
              type="checkbox"
              checked={inSalonShop}
              onChange={(e) => setInSalonShop(e.target.checked)}
            />
            {t.shop.inSalonShop}
          </label>
        )}
        <div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
          <label className="field">
            <span>
              {!vat
                ? p.costNew
                : costHasVat
                  ? fill(p.costNewVat, { percent: `${vat.toLocaleString(tag)}%` })
                  : p.costNewNet}{' '}
              ({currencyLabel(location.currency)})
            </span>
            <input
              inputMode="decimal"
              value={cost}
              placeholder="—"
              {...newFieldProps('cost')}
              onChange={(e) => {
                setCost(e.target.value);
                clearServer('cost');
              }}
            />
            <FieldError id="product-new-cost-error" text={newFieldError('cost')} />
          </label>
          <label className="field">
            <span>{p.lowNew}</span>
            <input
              inputMode="numeric"
              value={low}
              placeholder="—"
              {...newFieldProps('low')}
              onChange={(e) => {
                setLow(e.target.value);
                clearServer('low');
              }}
            />
            <FieldError id="product-new-low-error" text={newFieldError('low')} />
          </label>
          <label className="field">
            <span>{p.supplierNew}</span>
            <input
              value={supplier}
              maxLength={80}
              placeholder="—"
              onChange={(e) => {
                setSupplier(e.target.value);
                setAddError('');
              }}
            />
          </label>
          <label className="field">
            <span>{p.barcodeNew}</span>
            <input
              value={barcode}
              maxLength={40}
              placeholder="—"
              {...newFieldProps('barcode')}
              onChange={(e) => {
                setBarcode(e.target.value);
                clearServer('barcode');
              }}
            />
            <FieldError id="product-new-barcode-error" text={newFieldError('barcode')} />
          </label>
        </div>
        {vat ? (
          <label className="check">
            <input
              type="checkbox"
              checked={costHasVat}
              onChange={(e) => setCostHasVat(e.target.checked)}
            />
            {p.costHasVat}
          </label>
        ) : null}
        {vat && costHasVat && newCost != null ? (
          <p className="small" data-testid="purchase-net" role="status">
            {fill(p.costSaved, {
              amount: formatPrice(newCost, location.currency, tag),
            })}
          </p>
        ) : null}
        <p className="small muted">{p.costExtra}</p>
      </details>
      <FieldError id="shop-add-save-error" text={addError} />
    </form>
  ) : null;
  return {
    products,
    setProducts,
    syncPrice,
    load,
    busy,
    error,
    adding,
    setAdding,
    tools,
    renderRow,
    help,
    addForm,
  };
}
