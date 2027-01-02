'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import { useSession, useSalonTag } from '../Session';
import { ErrorBox, FieldError, Spinner } from '../ui';

interface BaseStatus {
  connected: boolean;
  tokenHint: string | null;
  tokenReadable: boolean;
  inventoryId: string | null;
  inventoryName: string | null;
  priceGroupId: string | null;
  warehouseId: string | null;
  lastImportAt: string | null;
  syncEveryMinutes: number;
  lastSyncAt: string | null;
  lastErrorCode: string | null;
  importedProducts: number;
  orders: {
    enabled: boolean;
    newStatusId: string | null;
    handedStatusId: string | null;
    cancelledStatusId: string | null;
    failing: number;
  };
}

interface BaseOptions {
  inventories: {
    id: string;
    name: string;
    priceGroupIds: string[];
    defaultPriceGroupId: string | null;
    warehouseIds: string[];
    defaultWarehouseId: string | null;
  }[];
  priceGroups: { id: string; name: string; currency: string; matchesSalon: boolean }[];
  warehouses: { id: string; name: string }[];
}

/** One product of the seller's Base or file, as both lists show it. */
interface Row {
  key: string;
  name: string;
  ean: string | null;
  priceGrosze: number | null;
  stock: number | null;
  nameReviewPending?: boolean;
  importedProductId: string | null;
  catalogProductId: string | null;
}

interface SyncRun {
  id: string;
  trigger: 'import' | 'manual' | 'schedule' | 'orders';
  startedAt: string;
  checked: number;
  changed: number;
  missing: number;
  errorCode: string | null;
}

interface ImportResult {
  created: number;
  updated: number;
  skipped: unknown[];
  photosAdded: number;
}

/** "Gotowe: …", and how many cards got their photo from the seller's links, if any. */
const importedText = (s: { imported: string; importedPhotos: string }, res: ImportResult) =>
  [
    fill(s.imported, {
      created: String(res.created),
      updated: String(res.updated),
      skipped: String(res.skipped.length),
    }),
    res.photosAdded > 0 ? fill(s.importedPhotos, { n: String(res.photosAdded) }) : '',
  ]
    .filter(Boolean)
    .join(' ');

const SYNC_EVERY = [15, 30, 60, 180, 360, 720, 1440];

type Choice = { inventoryId: string; priceGroupId: string; warehouseId: string };
type ChoiceField = keyof Choice;

/** The price groups (in the salon's currency) and warehouses the chosen catalogue offers. */
function allowedFor(options: BaseOptions, inventoryId: string) {
  const inv = options.inventories.find((i) => i.id === inventoryId);
  return {
    priceGroups: options.priceGroups.filter(
      (g) => g.matchesSalon && (!inv?.priceGroupIds.length || inv.priceGroupIds.includes(g.id)),
    ),
    warehouses: options.warehouses.filter(
      (w) => !inv?.warehouseIds.length || inv.warehouseIds.includes(w.id),
    ),
  };
}

/**
 * Task 707: the price group and warehouse for a catalogue — the ones asked for if this catalogue
 * has them, else its defaults, else its first ones. Changing "Katalog" used to keep the old
 * catalogue's price group and warehouse: the lists showed another one than would be saved, and
 * "Zapisz" ended in a line at the top of the page.
 */
function choiceFor(options: BaseOptions, inventoryId: string, want: Partial<Choice> = {}): Choice {
  const inv = options.inventories.find((i) => i.id === inventoryId);
  const { priceGroups, warehouses } = allowedFor(options, inventoryId);
  const pick = (ids: string[], ...wanted: (string | null | undefined)[]) =>
    wanted.find((id): id is string => Boolean(id) && ids.includes(id!)) ?? ids[0] ?? '';
  return {
    inventoryId: inv?.id ?? '',
    priceGroupId: pick(
      priceGroups.map((g) => g.id),
      want.priceGroupId,
      inv?.defaultPriceGroupId,
    ),
    warehouseId: pick(
      warehouses.map((w) => w.id),
      want.warehouseId,
      inv?.defaultWarehouseId,
    ),
  };
}

/**
 * Task Q4: "Mój sklep" → "Integracje" — the seller's products come by themselves instead of being
 * typed: from its own Base (BaseLinker) in three steps (token → catalogue, prices, warehouse →
 * tick products), or from a product file (CSV, Google Merchant or Ceneo XML). Nothing is shown
 * to clients until ticked. Owners and managers only (the server checks it too).
 */
/** Task 837: the Base card's actions, each refusal said under its own button. */
type BaseAction = 'connect' | 'save' | 'products' | 'sync' | 'options' | 'disconnect' | 'import';
/** The actions of the row under "Połączono" — their refusal is said under that row. */
const ROW_ACTIONS: BaseAction[] = ['products', 'sync', 'options', 'disconnect'];

export function ShopIntegrationsSection({ base }: { base: string }) {
  const { t } = useI18n();
  const { location } = useSession();
  const s = t.shopIntegrations;
  const [error, setError] = useState('');

  return (
    <section className="stack" aria-labelledby="integrations-title">
      <h2 id="integrations-title">{s.title}</h2>
      {location.country === 'US' ? null : <p className="muted">{s.hint}</p>}
      {error ? <ErrorBox>{error}</ErrorBox> : null}
      <BaseCard base={`${base}/shop/integrations/base`} onError={setError} />
      <FeedCard base={`${base}/shop/integrations/feed`} />
      <p className="small muted">{s.nothingAutomatic}</p>
    </section>
  );
}

function BaseCard({ base, onError }: { base: string; onError: (text: string) => void }) {
  const { t } = useI18n();
  const s = t.shopIntegrations;
  const tag = useSalonTag();
  const { location } = useSession();
  const [status, setStatus] = useState<BaseStatus | null>(null);
  const [options, setOptions] = useState<BaseOptions | null>(null);
  const [editing, setEditing] = useState(false);
  const [token, setToken] = useState('');
  /**
   * Task 685 (owner's rule: errors at the field): a too short token used to switch "Połącz" off
   * without a word, and "Base nie przyjął tego tokenu" was a line at the top of the page — both
   * are said under "Token API z Base" now, with the focus in the field. Typing takes it away.
   */
  const [tokenProblem, setTokenProblem] = useState('');
  const tokenRef = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState<Choice>({
    inventoryId: '',
    priceGroupId: '',
    warehouseId: '',
  });
  /** Task 707: the Base's answer about one of the three lists — said under that list. */
  const [choiceProblem, setChoiceProblem] = useState<{ field: ChoiceField; text: string } | null>(
    null,
  );
  const choiceRefs = {
    inventoryId: useRef<HTMLSelectElement>(null),
    priceGroupId: useRef<HTMLSelectElement>(null),
    warehouseId: useRef<HTMLSelectElement>(null),
  };
  const [every, setEvery] = useState(60);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [runs, setRuns] = useState<SyncRun[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  /**
   * Task 837 (owner's rule: errors where the action is): a refused action is said under the
   * pressed button ("Połącz", "Zapisz", the row of "Wybierz produkty" / "Synchronizuj teraz" /
   * "Ustawienia" / "Odłącz", "Importuj zaznaczone"), not as a box at the top of the page.
   */
  const [actionError, setActionError] = useState<{ at: BaseAction; text: string } | null>(null);
  const errorAt = (at: BaseAction) => (actionError?.at === at ? actionError.text : '');
  const describedBy = (at: BaseAction, id: string) => (errorAt(at) ? id : undefined);
  const rowAction = actionError && ROW_ACTIONS.includes(actionError.at) ? actionError : null;

  const load = useCallback(async () => {
    const [st, log] = await Promise.all([
      api<BaseStatus>(base),
      api<{ runs: SyncRun[] }>(`${base}/runs`),
    ]);
    if (!st.connected) {
      setRows(null);
      setEditing(false);
      setOptions(null);
      setDone('');
    }
    setStatus(st);
    setRuns(log.runs.slice(0, 5));
    setEvery(st.syncEveryMinutes);
  }, [base]);

  useEffect(() => {
    load().catch((e: unknown) => onError(errorText(t, e)));
  }, [load, onError, t]);

  const run = async (action: () => Promise<unknown>, at: BaseAction) => {
    setBusy(true);
    onError('');
    setActionError(null);
    setDone('');
    try {
      await action();
      await load();
    } catch (e) {
      setActionError({ at, text: errorText(t, e) });
    } finally {
      setBusy(false);
    }
  };

  const loadOptions = () =>
    run(async () => {
      const got = await api<BaseOptions>(`${base}/options`);
      setOptions(got);
      const inv = got.inventories.find((i) => i.id === status?.inventoryId) ?? got.inventories[0];
      setChoice(
        choiceFor(got, inv?.id ?? '', {
          priceGroupId: status?.priceGroupId ?? undefined,
          warehouseId: status?.warehouseId ?? undefined,
        }),
      );
      setChoiceProblem(null);
      setEditing(true);
    }, 'options');

  const connect = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    if (trimmed.length < 20) {
      onError('');
      setActionError(null);
      setTokenProblem(trimmed ? s.tokenTooShort : t.onboarding.fieldRequired);
      tokenRef.current?.focus();
      return;
    }
    setTokenProblem('');
    void run(async () => {
      try {
        await api(base, { method: 'PUT', body: { token: trimmed } });
      } catch (err) {
        if (err instanceof ApiError && err.code === 'BASE_TOKEN_INVALID') {
          setTokenProblem(errorText(t, err));
          tokenRef.current?.focus();
          return;
        }
        throw err;
      }
      setToken('');
      const got = await api<BaseOptions>(`${base}/options`);
      setOptions(got);
      setChoice(choiceFor(got, got.inventories[0]?.id ?? ''));
      setChoiceProblem(null);
      setEditing(true);
    }, 'connect');
  };

  /** Task 707: a list with nothing to choose is said under it, not by a switched-off "Zapisz". */
  const emptyChoice = (): ChoiceField | null => {
    if (!options) return null;
    if (!choice.inventoryId) return 'inventoryId';
    const allowed = allowedFor(options, choice.inventoryId);
    if (!allowed.priceGroups.length) return 'priceGroupId';
    if (!allowed.warehouses.length) return 'warehouseId';
    return null;
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const empty = emptyChoice();
    if (empty) {
      choiceRefs[empty].current?.focus();
      return;
    }
    setChoiceProblem(null);
    void run(async () => {
      try {
        await api(base, { method: 'PATCH', body: { ...choice, syncEveryMinutes: every } });
      } catch (err) {
        const path =
          err instanceof ApiError &&
          err.code === 'BASE_INVALID_CHOICE' &&
          Array.isArray(err.details)
            ? String((err.details as { path?: string }[])[0]?.path ?? '')
            : '';
        if (path === 'inventoryId' || path === 'priceGroupId' || path === 'warehouseId') {
          setChoiceProblem({ field: path, text: errorText(t, err) });
          choiceRefs[path].current?.focus();
          return;
        }
        throw err;
      }
      setEditing(false);
    }, 'save');
  };

  const showProducts = () =>
    run(async () => {
      const res = await api<{
        products: (Omit<Row, 'key'> & { externalId: string })[];
      }>(`${base}/products`);
      setRows(res.products.map((p) => ({ ...p, key: p.externalId })));
    }, 'products');

  const importRows = (items: { key: string; online: boolean }[]) =>
    run(async () => {
      const res = await api<ImportResult>(`${base}/import`, {
        method: 'POST',
        body: { items: items.map((i) => ({ externalId: i.key, online: i.online })) },
      });
      setRows(null);
      setDone(importedText(s, res));
    }, 'import');

  // Base works with Polish marketplaces: a salon in the USA sees it only when it is connected.
  if (location.country === 'US' && !status?.connected) return null;
  if (!status) return <Spinner />;
  const configured = Boolean(status.inventoryId);
  const allowed = options ? allowedFor(options, choice.inventoryId) : null;
  const empty = emptyChoice();
  const emptyText: Record<ChoiceField, string> = {
    inventoryId: s.noInventory,
    priceGroupId: s.noPriceGroup,
    warehouseId: s.noWarehouse,
  };
  const date = (iso: string) => new Date(iso).toLocaleString(tag, { timeZone: location.timezone });

  return (
    <div className="card stack" data-testid="integration-base">
      <h2>{s.baseTitle}</h2>
      {!status.connected ? (
        <form className="stack" noValidate onSubmit={connect}>
          <p className="small muted">{s.baseHint}</p>
          <label className="field">
            <span>{s.token}</span>
            <input
              type="password"
              ref={tokenRef}
              value={token}
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              aria-invalid={tokenProblem ? true : undefined}
              aria-describedby={tokenProblem ? 'base-token-error' : undefined}
              onChange={(e) => {
                setToken(e.target.value);
                setTokenProblem('');
                setActionError(null);
              }}
            />
            <FieldError id="base-token-error" text={tokenProblem || undefined} />
          </label>
          <p className="small muted">{s.tokenWhere}</p>
          <div>
            <button
              type="submit"
              className="btn"
              disabled={busy}
              aria-describedby={describedBy('connect', 'base-connect-error')}
            >
              {s.connect}
            </button>
          </div>
          <FieldError id="base-connect-error" text={errorAt('connect') || undefined} />
        </form>
      ) : (
        <>
          <p className="small">
            {fill(s.connected, { hint: status.tokenHint?.slice(-4) ?? '' })}
            {status.inventoryName ? ` · ${s.inventory}: ${status.inventoryName}` : ''}
            {` · ${fill(s.importedCount, { n: String(status.importedProducts) })}`}
          </p>
          {!status.tokenReadable ? <ErrorBox>{t.errors.BASE_RECONNECT}</ErrorBox> : null}
          {status.lastErrorCode ? (
            <p className="small" role="status">
              {s.lastError}:{' '}
              {(t.errors as Record<string, string>)[status.lastErrorCode] ?? t.errors.generic}
            </p>
          ) : null}
          {status.lastSyncAt ? (
            <p className="small muted">
              {fill(s.lastSync, { at: date(status.lastSyncAt) })} ·{' '}
              {fill(s.every, { n: String(status.syncEveryMinutes) })}
            </p>
          ) : null}

          {editing && options ? (
            <form className="stack" noValidate onSubmit={save}>
              {(
                [
                  ['inventoryId', s.inventory, options.inventories],
                  ['priceGroupId', s.priceGroup, allowed?.priceGroups ?? []],
                  ['warehouseId', s.warehouse, allowed?.warehouses ?? []],
                ] as const
              ).map(([field, label, items]) => {
                const text =
                  (empty === field ? emptyText[field] : '') ||
                  (choiceProblem?.field === field ? choiceProblem.text : '');
                return (
                  <label key={field} className="field">
                    <span>{label}</span>
                    <select
                      ref={choiceRefs[field]}
                      value={choice[field]}
                      aria-invalid={text ? true : undefined}
                      aria-describedby={text ? `base-${field}-error` : undefined}
                      onChange={(e) => {
                        const value = e.target.value;
                        setChoiceProblem(null);
                        setActionError(null);
                        setChoice(
                          field === 'inventoryId'
                            ? choiceFor(options, value, choice)
                            : { ...choice, [field]: value },
                        );
                      }}
                    >
                      {items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {'currency' in item ? `${item.name} (${item.currency})` : item.name}
                        </option>
                      ))}
                    </select>
                    <FieldError id={`base-${field}-error`} text={text || undefined} />
                  </label>
                );
              })}
              <label className="field">
                <span>{s.syncEvery}</span>
                <select value={every} onChange={(e) => setEvery(Number(e.target.value))}>
                  {SYNC_EVERY.map((n) => (
                    <option key={n} value={n}>
                      {fill(s.minutes, { n: String(n) })}
                    </option>
                  ))}
                </select>
              </label>
              <div className="row">
                <button
                  type="submit"
                  className="btn"
                  disabled={busy}
                  aria-describedby={describedBy('save', 'base-save-error')}
                >
                  {t.common.save}
                </button>
                {configured ? (
                  <button
                    type="button"
                    className="btn btn--quiet"
                    onClick={() => {
                      setActionError(null);
                      setEditing(false);
                    }}
                  >
                    {t.common.cancel}
                  </button>
                ) : null}
              </div>
              <FieldError id="base-save-error" text={errorAt('save') || undefined} />
            </form>
          ) : (
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {configured ? (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    aria-describedby={describedBy('products', 'base-action-error')}
                    onClick={() => void showProducts()}
                  >
                    {s.chooseProducts}
                  </button>
                  <button
                    type="button"
                    className="btn btn--quiet"
                    disabled={busy || status.importedProducts === 0}
                    aria-describedby={describedBy('sync', 'base-action-error')}
                    onClick={() => void run(() => api(`${base}/sync`, { method: 'POST' }), 'sync')}
                  >
                    {s.syncNow}
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="btn btn--quiet"
                disabled={busy}
                aria-describedby={describedBy('options', 'base-action-error')}
                onClick={() => void loadOptions()}
              >
                {configured ? s.settings : s.chooseInventory}
              </button>
              <button
                type="button"
                className="link-btn small"
                disabled={busy}
                aria-describedby={describedBy('disconnect', 'base-action-error')}
                onClick={() => {
                  if (window.confirm(s.disconnectConfirm)) {
                    void run(() => api(base, { method: 'DELETE' }), 'disconnect');
                  }
                }}
              >
                {s.disconnect}
              </button>
            </div>
          )}
          {!editing ? (
            <FieldError id="base-action-error" text={rowAction?.text || undefined} />
          ) : null}
        </>
      )}
      {configured && !editing ? (
        <OrdersToBase base={base} orders={status.orders} onSaved={load} />
      ) : null}
      {!rows && <FieldError id="base-import-error" text={errorAt('import')} />}
      {done ? (
        <p className="small" role="status">
          {done}
        </p>
      ) : null}
      {rows ? (
        <Picker
          rows={rows}
          busy={busy}
          error={errorAt('import')}
          errorId="base-import-error"
          onImport={importRows}
          onClose={() => {
            setActionError(null);
            setRows(null);
          }}
        />
      ) : null}
      {runs.length > 0 ? (
        <details>
          <summary className="small">{s.log}</summary>
          <ul className="list small" aria-label={s.log}>
            {runs.map((r) => (
              <li key={r.id}>
                {date(r.startedAt)} · {s.triggers[r.trigger]} ·{' '}
                {r.errorCode && r.errorCode !== 'OTHER_MARKET'
                  ? ((t.errors as Record<string, string>)[r.errorCode] ?? t.errors.generic)
                  : r.trigger === 'orders'
                    ? fill(s.ordersRunLine, {
                        checked: String(r.checked),
                        changed: String(r.changed),
                      })
                    : fill(s.runLine, {
                        checked: String(r.checked),
                        changed: String(r.changed),
                        missing: String(r.missing),
                      })}
                {/* Some products were skipped, the rest renewed: the counts and the reason. */}
                {r.errorCode === 'OTHER_MARKET' ? ` · ${t.errors.OTHER_MARKET}` : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/**
 * Task Q4 (part 5): "Zamówienia do Base" — folded under the Base card. Products put aside for a
 * visit go to the seller's Base as orders; the seller picks the statuses (new, handed over,
 * cancelled) from its own Base.
 */
function OrdersToBase({
  base,
  orders,
  onSaved,
}: {
  base: string;
  orders: BaseStatus['orders'];
  onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const s = t.shopIntegrations;
  const [statuses, setStatuses] = useState<{ id: string; name: string }[] | null>(null);
  const [form, setForm] = useState({
    enabled: orders.enabled,
    newStatusId: orders.newStatusId ?? '',
    handedStatusId: orders.handedStatusId ?? '',
    cancelledStatusId: orders.cancelledStatusId ?? '',
  });
  const [busy, setBusy] = useState(false);
  /**
   * Task 837: the Base statuses that could not be read are said where the list would be; a refused
   * "Zapisz" under that button — not at the top of the page.
   */
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');

  const open = () => {
    if (statuses) return;
    setLoadError('');
    api<{ statuses: { id: string; name: string }[] }>(`${base}/order-statuses`)
      .then((res) => {
        setStatuses(res.statuses);
        setForm((f) => ({ ...f, newStatusId: f.newStatusId || (res.statuses[0]?.id ?? '') }));
      })
      .catch((e: unknown) => setLoadError(errorText(t, e)));
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setSaveError('');
    api(`${base}/orders`, {
      method: 'PUT',
      body: {
        enabled: form.enabled,
        newStatusId: form.newStatusId || null,
        handedStatusId: form.handedStatusId || null,
        cancelledStatusId: form.cancelledStatusId || null,
      },
    })
      .then(onSaved)
      .catch((err: unknown) => setSaveError(errorText(t, err)))
      .finally(() => setBusy(false));
  };

  const pick = (key: 'newStatusId' | 'handedStatusId' | 'cancelledStatusId', label: string) => (
    <label className="field">
      <span>{label}</span>
      <select
        value={form[key]}
        required={key === 'newStatusId' && form.enabled}
        onChange={(e) => {
          setForm({ ...form, [key]: e.target.value });
          setSaveError('');
        }}
      >
        {key === 'newStatusId' ? null : <option value="">{s.ordersLeave}</option>}
        {(statuses ?? []).map((st) => (
          <option key={st.id} value={st.id}>
            {st.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <details
      data-testid="integration-base-orders"
      onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open) open();
      }}
    >
      <summary className="small">
        {s.ordersTitle}: {orders.enabled ? s.ordersOn : s.ordersOff}
      </summary>
      {orders.failing > 0 ? (
        <p className="small" role="status">
          {fill(s.ordersFailing, { n: String(orders.failing) })}
        </p>
      ) : null}
      {statuses ? (
        <form className="stack" onSubmit={save}>
          <p className="small muted">{s.ordersHint}</p>
          <label className="row small">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => {
                setForm({ ...form, enabled: e.target.checked });
                setSaveError('');
              }}
            />
            <span>{s.ordersEnable}</span>
          </label>
          {form.enabled ? (
            <>
              {pick('newStatusId', s.ordersNew)}
              {pick('handedStatusId', s.ordersHanded)}
              {pick('cancelledStatusId', s.ordersCancelled)}
            </>
          ) : null}
          <div>
            <button
              type="submit"
              className="btn"
              disabled={busy}
              aria-describedby={saveError ? 'base-orders-save-error' : undefined}
            >
              {t.common.save}
            </button>
          </div>
          <FieldError id="base-orders-save-error" text={saveError || undefined} />
        </form>
      ) : loadError ? (
        <FieldError id="base-orders-load-error" text={loadError} />
      ) : (
        <Spinner />
      )}
    </details>
  );
}

function FeedCard({ base }: { base: string }) {
  const { t } = useI18n();
  const s = t.shopIntegrations;
  const [feed, setFeed] = useState<{ feedId: string; unreadable: number; rows: Row[] } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  /**
   * Task 837: a file that could not be sent is said under "Plik CSV lub XML", a refused import
   * under "Importuj zaznaczone" — not at the top of the page.
   */
  const [fileError, setFileError] = useState('');
  const [importError, setImportError] = useState('');

  const upload = async (file: File) => {
    setBusy(true);
    setFileError('');
    setImportError('');
    setDone('');
    try {
      const type =
        /\.xml$/i.test(file.name) || file.type.includes('xml') ? 'application/xml' : 'text/csv';
      const res = await api<{
        feedId: string;
        unreadable: number;
        products: Row[];
      }>(base, { method: 'POST', file: new Blob([file], { type }) });
      setFeed({ feedId: res.feedId, unreadable: res.unreadable, rows: res.products });
    } catch (e) {
      setFileError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const importRows = async (items: { key: string; online: boolean }[]) => {
    if (!feed) return;
    setBusy(true);
    setImportError('');
    try {
      const res = await api<ImportResult>(`${base}/${feed.feedId}/import`, {
        method: 'POST',
        body: { items },
      });
      setFeed(null);
      setDone(importedText(s, res));
    } catch (e) {
      setImportError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack" data-testid="integration-feed">
      <h2>{s.feedTitle}</h2>
      <p className="small muted">{s.feedHint}</p>
      <label className="field">
        <span>{s.file}</span>
        <input
          type="file"
          accept=".csv,.txt,.xml,text/csv,application/xml,text/xml"
          disabled={busy}
          aria-invalid={fileError ? true : undefined}
          aria-describedby={fileError ? 'feed-file-error' : undefined}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
            e.target.value = '';
          }}
        />
        <FieldError id="feed-file-error" text={fileError || undefined} />
      </label>
      {busy && !feed ? <Spinner /> : null}
      {done ? (
        <p className="small" role="status">
          {done}
        </p>
      ) : null}
      {feed ? (
        <>
          {feed.unreadable > 0 ? (
            <p className="small muted">{fill(s.unreadable, { n: String(feed.unreadable) })}</p>
          ) : null}
          <Picker
            rows={feed.rows}
            busy={busy}
            error={importError}
            errorId="feed-import-error"
            onImport={(items) => void importRows(items)}
            onClose={() => {
              setImportError('');
              setFeed(null);
            }}
          />
        </>
      ) : null}
    </div>
  );
}

/** The seller ticks products; each ticked one is "tylko w salonie" unless "też online" is on. */
function Picker({
  rows,
  busy,
  error,
  errorId,
  onImport,
  onClose,
}: {
  rows: Row[];
  busy: boolean;
  /** Task 837: a refused import, said under "Importuj zaznaczone". */
  error?: string;
  errorId: string;
  onImport: (items: { key: string; online: boolean }[]) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const s = t.shopIntegrations;
  const { location } = useSession();
  const tag = useSalonTag();
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState('');
  const importable = rows.filter((r) => r.priceGrosze !== null);
  const words = filter.trim().toLowerCase();
  const shown = words
    ? rows.filter((r) => r.name.toLowerCase().includes(words) || r.ean?.includes(words))
    : rows;
  const chosen = Object.keys(ticked).filter((k) => ticked[k]);
  /**
   * Task 724 (owner's rule: errors at the field): "Importuj zaznaczone (0)" is not silently off —
   * pressing it says under the list that nothing is ticked and puts the cursor on the first box.
   */
  const [noneTicked, setNoneTicked] = useState(false);
  const showNone = noneTicked && chosen.length === 0;

  return (
    <div className="stack" data-testid="integration-picker">
      <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="field">
          <span>{s.filter}</span>
          <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
        <button
          type="button"
          className="link-btn small"
          onClick={() =>
            setTicked(Object.fromEntries(importable.map((r) => [r.key, chosen.length === 0])))
          }
        >
          {chosen.length === 0 ? s.tickAll : s.untickAll}
        </button>
      </div>
      <ul
        className="list"
        aria-label={s.chooseProducts}
        aria-describedby={showNone ? 'integration-picker-error' : undefined}
      >
        {shown.slice(0, 500).map((r) => (
          <li
            key={r.key}
            className="row"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
          >
            <label className="check">
              <input
                type="checkbox"
                checked={Boolean(ticked[r.key])}
                disabled={busy || r.priceGrosze === null}
                aria-invalid={showNone || undefined}
                aria-describedby={showNone ? 'integration-picker-error' : undefined}
                onChange={(e) => setTicked({ ...ticked, [r.key]: e.target.checked })}
              />
              <span>
                <strong>{r.name}</strong>
                <span className="muted small">
                  {r.priceGrosze !== null
                    ? ` · ${formatPrice(r.priceGrosze, location.currency, tag)}`
                    : ` · ${s.noPrice}`}
                  {r.stock !== null ? ` · ${fill(s.pieces, { n: String(r.stock) })}` : ''}
                  {r.ean ? ` · EAN ${r.ean}` : ''}
                  {r.nameReviewPending ? ` · ${s.nameReviewPending}` : ''}
                  {r.importedProductId
                    ? ` · ${s.alreadyHere}`
                    : r.catalogProductId
                      ? ` · ${s.inCatalogue}`
                      : ''}
                </span>
              </span>
            </label>
            {ticked[r.key] && location.clientShop !== false ? (
              <label className="check small">
                <input
                  type="checkbox"
                  checked={Boolean(online[r.key])}
                  disabled={busy}
                  onChange={(e) => setOnline({ ...online, [r.key]: e.target.checked })}
                />
                <span>{s.alsoOnline}</span>
              </label>
            ) : null}
          </li>
        ))}
      </ul>
      {shown.length > 500 ? <p className="small muted">{s.narrowDown}</p> : null}
      <FieldError id="integration-picker-error" text={showNone ? s.noneTicked : undefined} />
      <div className="row">
        <button
          type="button"
          className="btn"
          disabled={busy}
          aria-describedby={error ? errorId : undefined}
          onClick={(e) => {
            if (chosen.length === 0) {
              setNoneTicked(true);
              e.currentTarget
                .closest('[data-testid="integration-picker"]')
                ?.querySelector<HTMLInputElement>('ul input[type="checkbox"]:not([disabled])')
                ?.focus();
              return;
            }
            onImport(chosen.slice(0, 200).map((key) => ({ key, online: Boolean(online[key]) })));
          }}
        >
          {fill(s.importTicked, { n: String(Math.min(chosen.length, 200)) })}
        </button>
        <button type="button" className="btn btn--quiet" onClick={onClose}>
          {t.common.cancel}
        </button>
      </div>
      <FieldError id={errorId} text={error || undefined} />
    </div>
  );
}
