'use client';

import Link from 'next/link';
import { ShopStockPanel } from './ShopStockPanel';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { PHOTO_ACCEPT, shrinkPhoto, STAFF_PHOTO_SIDE } from '@/lib/photos';
import { formatPrice } from '@/lib/time';
import type { CatalogProduct, CatalogSearch, Product, ShopOrders } from '@/lib/types';
import { useShopInventory } from '../products/ProductsSection';
import { matchesProductSearch } from '@/lib/barcode';
import { useSession } from '../Session';
import { ErrorBox, FieldError, Spinner } from '../ui';
import { isOpenOrder, type ShippingOrder } from './ShippingOrderRow';

const SHOP_CATEGORIES = [
  'hair_care',
  'styling',
  'beard',
  'skin_care',
  'tools',
  'accessories',
  'gifts',
  'other',
] as const;
type ShopCategory = (typeof SHOP_CATEGORIES)[number];
type ShopFilter = 'all' | 'salon' | 'market' | 'hidden';

/** Which filter a product belongs to: in the "Sklep", on the salon page only, or hidden. */
function statusOf(p: Product): Exclude<ShopFilter, 'all'> {
  if (!p.active) return 'hidden';
  if (p.inSalonShop && p.inMarketplace) return 'market';
  return p.inSalonShop ? 'salon' : 'hidden';
}

/**
 * Task Q3 (part 2a): "Mój sklep" — the salon's own shop in the cabinet. Every product of the
 * salon's list is here with two switches: "Pokaż klientom na stronie salonu" (clients buy it and
 * pick it up at a visit) and "Sprzedawaj też w Sklepie" (every client of the platform sees it in
 * the "Sklep" tab). The second one needs a card in the platform catalogue: "Wybierz z katalogu"
 * finds one by words or the code on the package (the same card for every salon that sells the
 * product), "Nowa karta" makes one from the product's name. Prices and stock are edited in the same row; a quick "Dodaj produkt" here adds a product already shown to clients.
 * Part 2b: the card's picture — "Dodaj zdjęcie" (shrunk in the browser like a staff portrait) when
 * the salon may set it: it made the card and is alone on it, or the shared card has none yet.
 * At the launch clients only pick up and pay at the salon — nothing about shipping is shown.
 * How many days a product put aside for a visit waits is in «Ustawienia sklepu» (owner 28.11.2026).
 */
export function MyShopSection({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const s = t.shop;
  const { location } = useSession();
  const tag = LOCALE_TAGS[locale];
  const inventory = useShopInventory(base);
  const { products, setProducts, load, adding, setAdding } = inventory;
  /** The cards of the products that have one, by card id. */
  const [cards, setCards] = useState<Record<string, CatalogProduct>>({});
  /** The product whose "Wybierz z katalogu" is open, the words typed and what was found. */
  const [picking, setPicking] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<CatalogProduct[] | null>(null);
  const [newCard, setNewCard] = useState<{ brand: string; ean: string; category: ShopCategory }>({
    brand: '',
    ean: '',
    category: 'other',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** Task 792: a refusal of an open product row, said at its bottom. */
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);
  /** Task Q6: the list as in a shop admin — search, filters, one row per product, opened in place. */
  const [filterText, setFilterText] = useState('');
  const [filter, setFilter] = useState<ShopFilter>('all');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => {
    if (!products) return;
    let cancelled = false;
    const ids = [...new Set(products.map((p) => p.catalogProductId).filter(Boolean))];
    void Promise.all(
      ids.map((id) => api<CatalogProduct>(`${base}/shop/catalog/${id}`).catch(() => null)),
    ).then((got) => {
      if (!cancelled)
        setCards(
          Object.fromEntries(
            got.filter((c): c is CatalogProduct => c !== null).map((c) => [c.id, c]),
          ),
        );
    });
    return () => {
      cancelled = true;
    };
  }, [base, products]);

  /** Fix 3: how much waits in "Do wydania", shop orders included — the way into "Zamówienia". */
  const [toHand, setToHand] = useState<number | null>(null);
  useEffect(() => {
    Promise.all([
      api<ShopOrders>(`${base}/shop/reservations?status=open`),
      api<{ orders: ShippingOrder[] }>(`${base}/shop/orders`),
    ])
      .then(([visits, shop]) =>
        setToHand(visits.openCount + shop.orders.filter(isOpenOrder).length),
      )
      .catch(() => setToHand(null));
  }, [base]);

  /**
   * Task 792 (owner's rule: errors where the action is): with `rowId`, a refusal is said at the
   * bottom of that product's open row, not at the top of the list.
   */
  const run = async (action: () => Promise<unknown>, rowId?: string) => {
    setBusy(true);
    setError('');
    setRowError(null);
    try {
      await action();
    } catch (e) {
      if (rowId) setRowError({ id: rowId, text: errorText(t, e) });
      else setError(errorText(t, e));
    } finally {
      // Also after an error: the switches go back to what the server has.
      await load().catch(() => undefined);
      setBusy(false);
    }
  };

  /** The switches flip at once (the list is reloaded after the server answered). */
  const patch = (id: string, body: Partial<Product>) => {
    setProducts((list) => list && list.map((p) => (p.id === id ? { ...p, ...body } : p)));
    return run(() => api(`${base}/products/${id}`, { method: 'PATCH', body }), id);
  };

  const setPhoto = (rowId: string, cardId: string, file: File | undefined) =>
    file
      ? run(async () => {
          const blob = await shrinkPhoto(file, STAFF_PHOTO_SIDE);
          await api(`${base}/shop/catalog/${cardId}/photo`, { method: 'PUT', file: blob });
        }, rowId)
      : undefined;

  const search = async (q: string, rowId: string) => {
    setQuery(q);
    if (q.trim().length < 2) {
      setFound(null);
      return;
    }
    try {
      const res = await api<CatalogSearch>(`${base}/shop/catalog`, { query: { q: q.trim() } });
      setFound(res.products);
      setRowError(null);
    } catch (e) {
      setRowError({ id: rowId, text: errorText(t, e) });
    }
  };

  const openPicker = (product: Product) => {
    setPicking(product.id);
    setFound(null);
    setNewCard({ brand: '', ean: product.barcode ?? '', category: 'other' });
    void search(product.name, product.id);
  };

  const makeCard = (product: Product) =>
    run(async () => {
      const ean = newCard.ean.replace(/[\s-]+/g, '');
      const card = await api<CatalogProduct>(`${base}/shop/catalog`, {
        method: 'POST',
        body: {
          name: product.name,
          brand: newCard.brand.trim() || null,
          ean: ean || null,
          category: newCard.category,
        },
      });
      await api(`${base}/products/${product.id}`, {
        method: 'PATCH',
        body: { catalogProductId: card.id },
      });
      setPicking(null);
    }, product.id);

  if (!products) return inventory.error ? <ErrorBox>{inventory.error}</ErrorBox> : <Spinner />;

  const shown = products;
  const inShop = shown.filter((p) => p.active && p.inSalonShop).length;

  const counts: Record<ShopFilter, number> = {
    all: shown.length,
    salon: shown.filter((p) => statusOf(p) === 'salon').length,
    market: shown.filter((p) => statusOf(p) === 'market').length,
    hidden: shown.filter((p) => statusOf(p) === 'hidden').length,
  };
  const words = filterText.trim().toLowerCase();
  const visible = shown.filter(
    (p) => (filter === 'all' || statusOf(p) === filter) && matchesProductSearch(p, words),
  );
  const statusText = (p: Product) =>
    ({ market: s.filterMarket, salon: s.filterSalon, hidden: s.statusHidden })[statusOf(p)];

  return (
    <section className="stack" aria-labelledby="my-shop-title" data-testid="products">
      {/* Task Q6: a title, "?" for the explanations and one main button — as in a shop admin. */}
      <div className="row shop-head">
        <div className="title-help">
          <h1 id="my-shop-title">{s.title}</h1>
          <button
            type="button"
            className="help-btn"
            aria-label={s.helpOpen}
            title={s.helpOpen}
            aria-expanded={helpOpen}
            aria-controls="my-shop-help"
            onClick={() => setHelpOpen((v) => !v)}
          >
            ?
          </button>
        </div>
        <button
          type="button"
          className="btn"
          aria-expanded={adding}
          aria-controls="shop-add"
          onClick={() => setAdding((v) => !v)}
        >
          {s.addOpen}
        </button>
      </div>
      {helpOpen ? (
        <div data-testid="products-help" id="my-shop-help" className="help-box">
          <p className="small muted">{s.hint}</p>
          <p className="small muted">{s.pickupOnly}</p>
          {inventory.help}
        </div>
      ) : null}
      <p className="small">
        <Link href={`/${locale}/app/shop/orders`} data-testid="my-shop-orders">
          {toHand
            ? fill(t.shopOrders.headerLink, { count: String(toHand) })
            : t.shopOrders.headerLinkNone}
        </Link>
      </p>
      {error && <ErrorBox>{error}</ErrorBox>}
      {inventory.addForm}
      {inventory.tools}
      {shown.length === 0 ? (
        <p className="muted">{s.empty}</p>
      ) : (
        <div className="card shop-list">
          <div className="shop-tools">
            <input
              data-testid="products-search"
              type="search"
              className="input"
              value={filterText}
              aria-label={s.listSearch}
              placeholder={s.listSearch}
              onChange={(e) => setFilterText(e.target.value)}
            />
            {filterText.trim() && (
              <button type="button" className="link-btn small" onClick={() => setFilterText('')}>
                {t.products.searchClear}
              </button>
            )}
            <div className="shop-filters" role="group" aria-label={s.filters}>
              {(['all', 'salon', 'market', 'hidden'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className="shop-filter"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {
                    {
                      all: s.filterAll,
                      salon: s.filterSalon,
                      market: s.filterMarket,
                      hidden: s.filterHidden,
                    }[f]
                  }{' '}
                  <span className="muted">{counts[f]}</span>
                </button>
              ))}
            </div>
            <p className="small">
              {fill(s.summary, { shown: String(inShop), all: String(shown.length) })}
            </p>
          </div>
          {visible.length === 0 ? (
            <p className="small muted" role="status" data-testid="products-search-none">
              {words ? t.products.searchNone : s.noMatch}
            </p>
          ) : null}
          <ul className="shop-rows" aria-label={s.title}>
            {visible.map((x) => {
              const card = x.catalogProductId ? cards[x.catalogProductId] : undefined;
              const canMarket = x.inSalonShop && Boolean(x.catalogProductId);
              const status = statusOf(x);
              return (
                <li key={x.id} data-testid={`shop-product-${x.id}`}>
                  <button
                    type="button"
                    className="shop-row"
                    aria-expanded={open.has(x.id)}
                    aria-label={fill(s.details, { name: x.name })}
                    onClick={() =>
                      setOpen((ids) => {
                        const next = new Set(ids);
                        if (next.has(x.id)) next.delete(x.id);
                        else next.add(x.id);
                        return next;
                      })
                    }
                  >
                    {card?.photoId ? (
                      <img
                        className="shop-row__thumb"
                        src={`/v1/public/photos/${card.photoId}`}
                        alt=""
                        width={40}
                        height={40}
                      />
                    ) : (
                      <span className="shop-row__thumb" aria-hidden="true">
                        {x.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="shop-row__name">
                      <strong>{x.name}</strong>
                      <span className={`status-pill status-pill--${status}`}>{statusText(x)}</span>
                    </span>
                    <span className="shop-row__stock muted">
                      {x.stockQuantity !== null
                        ? fill(s.pieces, { n: String(x.stockQuantity) })
                        : '—'}
                    </span>
                    <span className="shop-row__price">
                      {formatPrice(x.priceGrosze, location.currency, tag)}
                    </span>
                  </button>
                  {open.has(x.id) ? (
                    <div className="stack shop-row__more">
                      {inventory.renderRow(x)}
                      <ShopStockPanel
                        key={[base, x.id, x.catalogProductId, x.stockQuantity, x.priceGrosze].join(
                          '/',
                        )}
                        path={base + '/shop/stock/products/' + x.id}
                        currency={location.currency}
                        disabled={busy || inventory.busy}
                        onStock={(stock) =>
                          inventory.syncPrice(x, stock.priceGrosze, stock.compareAtPriceGrosze)
                        }
                      />
                      {location.clientShop === false ? (
                        <p className="small muted">{t.salonCountry.shopClosed}</p>
                      ) : (
                        <>
                          <label className="check">
                            <input
                              type="checkbox"
                              checked={x.inSalonShop}
                              disabled={busy || inventory.busy}
                              aria-describedby={
                                rowError?.id === x.id ? `shop-product-${x.id}-error` : undefined
                              }
                              onChange={(e) =>
                                void patch(x.id, {
                                  inSalonShop: e.target.checked,
                                  ...(e.target.checked ? {} : { inMarketplace: false }),
                                })
                              }
                            />
                            <span>{s.inSalonShop}</span>
                          </label>
                          {/* The server refuses the Market to a location it has not verified. */}
                          {x.canPublishToMarket !== false || x.inMarketplace ? (
                            <>
                              <label className="check">
                                <input
                                  type="checkbox"
                                  checked={x.inMarketplace}
                                  disabled={busy || inventory.busy || !canMarket}
                                  aria-describedby={
                                    rowError?.id === x.id ? `shop-product-${x.id}-error` : undefined
                                  }
                                  onChange={(e) =>
                                    void patch(x.id, { inMarketplace: e.target.checked })
                                  }
                                />
                                <span>{s.inMarketplace}</span>
                              </label>
                              {!canMarket ? (
                                <p className="small muted">
                                  {!x.inSalonShop ? s.marketNeedsSalonShop : s.marketNeedsCard}
                                </p>
                              ) : !x.inMarketplace ? (
                                // QA 30.11 (B7): the salon page is not the app's "Sklep" tab.
                                <p className="small muted">{s.marketTabHint}</p>
                              ) : null}
                            </>
                          ) : null}
                        </>
                      )}
                      {card ? (
                        <div className="row" style={{ alignItems: 'center', gap: 12 }}>
                          {card.photoId ? (
                            <img
                              src={`/v1/public/photos/${card.photoId}`}
                              alt={fill(s.photoAlt, { name: card.name })}
                              width={64}
                              height={64}
                              style={{ objectFit: 'cover', borderRadius: 8 }}
                            />
                          ) : null}
                          {card.editable || (card.photoId === null && card.offeredHere) ? (
                            <label
                              className={`btn btn--quiet btn--small${busy ? ' is-disabled' : ''}`}
                            >
                              {card.photoId ? s.photoChange : s.photoAdd}
                              <input
                                type="file"
                                accept={PHOTO_ACCEPT}
                                className="visually-hidden"
                                disabled={busy || inventory.busy}
                                aria-label={fill(s.photoFor, { name: card.name })}
                                onChange={(e) => void setPhoto(x.id, card.id, e.target.files?.[0])}
                              />
                            </label>
                          ) : null}
                          {card.photoId && card.editable ? (
                            <button
                              type="button"
                              className="link-btn small"
                              disabled={busy || inventory.busy}
                              onClick={() =>
                                void run(
                                  () =>
                                    api(`${base}/shop/catalog/${card.id}/photo`, {
                                      method: 'DELETE',
                                    }),
                                  x.id,
                                )
                              }
                            >
                              {s.photoRemove}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      <p className="small">
                        {card ? (
                          <>
                            {s.card}: <strong>{card.name}</strong>
                            {card.brand ? ` · ${card.brand}` : ''}
                            {card.ean ? ` · EAN ${card.ean}` : ''}
                            {card.sellers > 1
                              ? ` · ${fill(s.sellers, { n: String(card.sellers) })}`
                              : ''}{' '}
                            <button
                              type="button"
                              className="link-btn small"
                              disabled={busy || inventory.busy}
                              onClick={() =>
                                void patch(x.id, { catalogProductId: null, inMarketplace: false })
                              }
                            >
                              {s.unlink}
                            </button>
                          </>
                        ) : (
                          <>
                            {s.noCard}{' '}
                            <button
                              type="button"
                              className="link-btn small"
                              aria-expanded={picking === x.id}
                              disabled={busy || inventory.busy}
                              onClick={() => (picking === x.id ? setPicking(null) : openPicker(x))}
                            >
                              {s.pick}
                            </button>
                          </>
                        )}
                      </p>
                      {picking === x.id ? (
                        <div className="stack" style={{ gap: 8 }}>
                          <label className="field">
                            <span>{s.search}</span>
                            <input
                              data-testid="products-search"
                              type="search"
                              value={query}
                              autoFocus
                              onChange={(e) => void search(e.target.value, x.id)}
                            />
                          </label>
                          {found && found.length > 0 ? (
                            <ul className="list" aria-label={s.found}>
                              {found.map((c) => (
                                <li
                                  key={c.id}
                                  className="row"
                                  style={{ justifyContent: 'space-between' }}
                                >
                                  <span>
                                    {c.name}
                                    {c.brand ? ` · ${c.brand}` : ''}
                                    {c.ean ? ` · EAN ${c.ean}` : ''}
                                    {c.sellers > 0
                                      ? ` · ${fill(s.sellers, { n: String(c.sellers) })}`
                                      : ''}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn btn--small"
                                    disabled={busy || inventory.busy}
                                    onClick={() =>
                                      void run(async () => {
                                        await api(`${base}/products/${x.id}`, {
                                          method: 'PATCH',
                                          body: { catalogProductId: c.id },
                                        });
                                        setPicking(null);
                                      }, x.id)
                                    }
                                  >
                                    {s.choose}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          ) : found ? (
                            <p className="small muted">{s.nothingFound}</p>
                          ) : null}
                          <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
                            <label className="field">
                              <span>{s.brand}</span>
                              <input
                                value={newCard.brand}
                                maxLength={60}
                                onChange={(e) => setNewCard({ ...newCard, brand: e.target.value })}
                              />
                            </label>
                            <label className="field">
                              <span>{s.ean}</span>
                              <input
                                value={newCard.ean}
                                inputMode="numeric"
                                maxLength={18}
                                onChange={(e) => setNewCard({ ...newCard, ean: e.target.value })}
                              />
                            </label>
                            <label className="field">
                              <span>{s.category}</span>
                              <select
                                value={newCard.category}
                                onChange={(e) =>
                                  setNewCard({
                                    ...newCard,
                                    category: e.target.value as ShopCategory,
                                  })
                                }
                              >
                                {SHOP_CATEGORIES.map((c) => (
                                  <option key={c} value={c}>
                                    {s.categories[c]}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <button
                              type="button"
                              className="btn btn--quiet"
                              disabled={busy || inventory.busy}
                              onClick={() => void makeCard(x)}
                            >
                              {fill(s.newCard, { name: x.name })}
                            </button>
                          </div>
                        </div>
                      ) : null}
                      <FieldError
                        id={`shop-product-${x.id}-error`}
                        text={rowError?.id === x.id ? rowError.text : ''}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
