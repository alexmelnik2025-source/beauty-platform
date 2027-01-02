import { Sizes, Gallery } from './market/Variants';
import { OldPrice } from './market/OldPrice';
import {
  memo,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ActivityIndicator, Image, ScrollView, Text, View } from 'react-native';
import type {
  ClientApi,
  ClientAppointment,
  ClientAppointmentList,
  ClientPerson,
  Locale,
  ShopOffer,
  ShopProduct,
} from '../api';
import { ApiError } from '../api';
import { API_URL } from '../config';
import { errorText } from '../errors';
import { formatMoment, salonAddress } from '../format';
import { fill, type Dictionary } from '../i18n';
import { ClientMarketContext } from '../clientMarket';
import { MarketCard } from './market/MarketCard';
import { useMarketStock } from './market/useMarketStock';
import { withNetworkTimeout } from '../withNetworkTimeout';
import {
  sizeName,
  deliveryFee,
  inBasket,
  invalidateProductLists,
  setQuantity,
  recentReads,
  type Basket,
  markOfferSoldOut,
  nextVisitAt,
  marketPrice,
} from '../shop';
import { ProductActionButton, reserveOne, useProductLock } from './VisitProductsCard';
import { Button, Card, Chip, colors, ErrorText, Heading } from '../ui';

import { OrdersRow, MarketOrders, OrderTicket, useMarketOrders } from './MarketOrders';
import { visitCopy } from '../locales/visitCopy';
import { CartPickup, sharedOffer } from './CartPickup';
import { noticeText } from './market/BasketParts';
import { quantityOf } from './market/sharedBasket';
import { useSharedBasket } from './market/useSharedBasket';
import { MarketCatalog, initialCatalog } from './market/MarketCatalog';
import { LinkRow } from './market/LinkRow';
import { MarketProduct } from './market/MarketProduct';
import { MyCosmetics } from './market/MyCosmetics';
import { marketHomeWords } from './marketHomeWords';
import { homeBlocks, MarketHome, NearButton, VisitItems } from './market/MarketHome';
import { homeRow, type HomeItem } from './market/homeItems';
import { useMarketHome } from './market/useMarketHome';
import { loadGuestBasket, saveGuestBasket } from './market/guestMarket';
import {
  cardId,
  groupProducts,
  offerRows,
  priceIn,
  sellerKey,
  type StockItem,
} from './market/catalog';
import {
  freshStock,
  updateBasketRows,
  type BasketRow,
  type FreshStock,
} from './market/basketStock';
import type { AccountProducts } from './market/useAccountProducts';
import { useSavedProducts } from './market/useSavedProducts';
import { ShippingCheckout } from './ShippingCheckout';
import { themedStyles, useTheme } from '../theme';
import { canBuyAgain, type BoughtAgain } from '../buyAgain';
import { BuyAgain } from './BuyAgain';

const photoUri = (id: string) => `${API_URL}/v1/public/photos/${encodeURIComponent(id)}`;

type OpenCard = {
  session?: number;
  id: string;
  offerId: string;
  country?: string;
  salonRows?: StockItem[];
};

type ShopProps = {
  initialCardId?: string;
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
  /** Whether the Market tab is the one on the screen. */
  active: boolean;
  signedIn: boolean;
  /** The signed-in client: their Market basket is kept on the server. */
  personId?: string;
  accountProducts?: AccountProducts;
  onSignedIn: (person: ClientPerson) => void;
  onSessionEnded: () => void;
  onOpenSalon: (salon: { slug: string; name: string }) => void;
  onBookWith: (salon: { slug: string; name: string }, productId: string) => void;
  /** An order to repeat: its products go to the basket, which opens; taken once. */
  again?: BoughtAgain;
  onAgainTaken?: () => void;
};

// Keep quantities and the corresponding seller/variant rows across navigation and sign-in.
// Orders, contact details and checkout drafts must never be part of this state.
function useShopBasket({ api, personId, onSessionEnded }: ShopProps) {
  const [basket, setBasket] = useState<Basket>(new Map());
  const [cartRows, setCartRows] = useState<BasketRow[]>([]);
  const [couriers, setCouriers] = useState(new Set<string>());
  const [loaded, setLoaded] = useState(false);
  const [owner, setOwner] = useState(personId);
  if (owner !== personId) {
    setOwner(personId);
    // On expiry the salon's local basket stays on this device. Market account items do not.
    if (owner) {
      const guest = cartRows.filter(
        (row) => (row.addedAsGuest || !sharedOffer(row)) && basket.has(row.id),
      );
      setBasket(new Map(guest.map((row) => [row.id, basket.get(row.id)!])));
      setCartRows(guest);
      setCouriers(new Set(guest.map(sellerKey).filter((key) => couriers.has(key))));
    }
  }
  useEffect(() => {
    if (loaded) return;
    let live = true;
    void loadGuestBasket(personId).then((saved) => {
      if (!live) return;
      setBasket(saved.basket);
      setCartRows(saved.rows);
      setCouriers(saved.couriers);
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [loaded, personId]);
  useEffect(() => {
    if (loaded) void saveGuestBasket(cartRows, basket, couriers, personId);
  }, [loaded, cartRows, basket, couriers, personId]);

  function chooseCourier(key: string, value: boolean) {
    setCouriers((old) => {
      const next = new Set(old);
      if (value) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  // A slow read can finish after the client has changed the basket.
  const latest = useRef(basket);
  useEffect(() => {
    latest.current = basket;
  });
  const refreshCart = (fresh: FreshStock) =>
    setCartRows((rows) => updateBasketRows(rows, fresh, latest.current));
  const shared = useSharedBasket(
    api,
    loaded ? personId : undefined,
    () =>
      cartRows.flatMap((row) => {
        const marketOfferId = sharedOffer(row);
        const quantity = basket.get(row.id);
        return marketOfferId && quantity && !couriers.has(sellerKey(row))
          ? [{ marketOfferId, quantity }]
          : [];
      }),
    (merged) => {
      const ids = new Set(merged);
      const done = cartRows.filter((row) => ids.has(sharedOffer(row) ?? '')).map((row) => row.id);
      setBasket((current) => new Map([...current].filter(([id]) => !done.includes(id))));
    },
    onSessionEnded,
  );
  // The basket of the account is there one render after the saved one has been read.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (loaded) setSettled(true);
  }, [loaded]);
  return {
    loaded,
    couriers,
    chooseCourier,
    shared,
    settled,
    basket,
    setBasket,
    cartRows,
    setCartRows,
    refreshCart,
  };
}

export function ShopScreen({ routeKey, ...props }: ShopProps & { routeKey: number }) {
  const cart = useShopBasket(props);
  if (!cart.loaded) return <ActivityIndicator accessibilityLabel={props.t.loading} />;
  return <ShopContent key={routeKey} {...props} {...cart} />;
}

function ShopContent(props: ShopProps & ReturnType<typeof useShopBasket>) {
  const { api, t, locale, basket, setBasket, cartRows, setCartRows, refreshCart, shared } = props;
  const orders = useMarketOrders(props.signedIn, t);
  const placed = shared?.order;
  const showPlaced = useEffectEvent(() => {
    invalidateProductLists(api);
    for (const part of [...(placed?.parts ?? [])].reverse()) orders.update(part);
  });
  useEffect(() => {
    if (placed) showPlaced();
  }, [placed]);
  // What the catalogue marks and counts: products on this device and offers on the server.
  const chosen = useMemo(() => {
    const all = new Map(basket);
    const server = shared?.basket;
    for (const line of [
      ...(server?.parts.flatMap((p) => p.items) ?? []),
      ...(server?.unavailable ?? []),
    ])
      all.set(line.marketOfferId, line.quantity);
    return all;
  }, [basket, shared?.basket]);
  const closeSheet = () => {
    setSheet(null);
    shared?.actions.dismiss();
  };
  const [showOrders, setShowOrders] = useState(false);
  const [ticketId, setTicketId] = useState('');
  const ticket = orders.rows.find((o) => o.id === ticketId);
  const tabs = {
    t,
    locale,
    count: orders.count,
    onCart: () => setSheet({}),
    onOrders: () => {
      setShowOrders(true);
      void orders.refresh?.();
    },
  };
  const [catalog, setCatalog] = useState(initialCatalog);
  const guest = useSavedProducts(!props.personId);
  const saved = props.accountProducts ?? guest;
  const market = useContext(ClientMarketContext);
  const profile = market?.profile;
  const country =
    market?.selected?.country ??
    (!profile?.selection && profile?.countries.length === 1
      ? profile.countries[0]?.country
      : undefined);
  const currency = profile?.countries.find((c) => c.country === country)?.currency;
  const pending = !!market && !profile && !market.error;
  const blocked = !!profile && !country && (!!profile.selection || profile.countries.length !== 1);
  // Everything of the home leads here or to a product; the Market root closes it.
  const [page, setPage] = useState<'visit' | 'mine'>();
  const blocks = useMarketHome(api, {
    country,
    city: profile?.selection?.address?.city,
    signedIn: props.signedIn,
    active: props.active && !pending && !blocked,
  });
  const { home } = blocks;
  const visit = page === 'visit' ? home?.nextVisit : undefined;
  const mine = page === 'mine' && props.signedIn;
  const toggleItem = (item: HomeItem) => {
    const row = homeRow(item, country);
    void change(row.id, [row], inBasket(chosen, row.offers[0]!) ? 0 : 1);
  };
  const openItem = (item: HomeItem) =>
    setOpen({ id: item.catalogProductId, offerId: item.productId });
  const [sheet, setSheet] = useState<{ gone?: string[] } | null>(null);
  const [open, setOpen] = useState<OpenCard | null>(
    props.initialCardId ? { id: props.initialCardId, offerId: '' } : null,
  );
  // A country change from Profile must also close a salon card retained in the hidden tab.
  if (open?.salonRows && (open.session !== api.sessionId || (!pending && open.country !== country)))
    setOpen(null);
  // Reads for this country must not touch rows that belong to another one.
  const refreshFrom = (rows: StockItem[]) => {
    const kept = new Set(
      cartRows
        .filter((row) => row.country === undefined || row.country === country)
        .map((row) => row.id),
    );
    const fresh = rows.filter((row) => kept.has(row.id));
    if (fresh.length) refreshCart(freshStock(fresh));
  };
  const stock = useMarketStock(
    api,
    country,
    !pending && !blocked,
    catalog.query,
    catalog.category,
    catalog.savedOnly ? saved.ids : undefined,
    refreshFrom,
    priceIn(currency, catalog.filters),
  );
  // The Market root has no back arrow that starts it anew. Without products, read them again when
  // the client returns: they may have just visited their first salon.
  const { active } = props;
  const wasActive = useRef(active);
  const reopened = useEffectEvent(() => {
    if (!stock.busy && !stock.rows.length) stock.retry();
  });
  useEffect(() => {
    if (active && !wasActive.current) reopened();
    wasActive.current = active;
  }, [active]);
  const [soldOut, setSoldOut] = useState(new Set<string>());
  const items = useMemo(
    () => stock.rows.map((row) => (soldOut.has(row.id) ? markOfferSoldOut(row, row.id) : row)),
    [stock.rows, soldOut],
  );
  const salonDetail = useMemo(
    () =>
      open?.salonRows &&
      groupProducts(
        open.salonRows.map((row) => (soldOut.has(row.id) ? markOfferSoldOut(row, row.id) : row)),
      )[0],
    [open, soldOut],
  );
  const heart = open ? (salonDetail?.id ?? 'catalog-' + open.id) : '';
  const detailProps = {
    api,
    locale,
    t,
    basket: chosen,
    initialOfferId: open?.offerId ?? '',
    saved: saved.ids.includes(heart),
    onSave: () => saved.toggle(heart),
    onOpenSalon: props.onOpenSalon,
    onBack: () => setOpen(null),
  };

  // Adding from the catalogue has no other place to say that it did not work.
  const trouble =
    shared?.failure?.during === 'change'
      ? errorText(shared.failure.error, t)
      : shared?.notice && noticeText(shared.notice, locale, t);

  function show(row: StockItem, rows: StockItem[]) {
    if (row.channel === 'market' && row.catalogProductId) {
      setOpen({ id: row.catalogProductId, offerId: row.id });
    } else {
      setOpen({
        id: cardId(row),
        session: api.sessionId,
        country,
        offerId: row.id,
        salonRows: rows.filter(
          (item) =>
            item.channel === row.channel &&
            item.country === row.country &&
            cardId(item) === cardId(row),
        ),
      });
    }
  }

  // Keep the chosen seller and its variants for the basket, never as catalog results.
  function remember(id: string, rows: StockItem[], quantity = 1) {
    const row = rows.find((item) => item.id === id);
    if (!row || basket.has(id)) return;
    const variants = rows.filter(
      (item) =>
        cardId(item) === cardId(row) && item.offers[0]?.salon.slug === row.offers[0]?.salon.slug,
    );
    setCartRows((current) => {
      const byId = new Map(
        current
          .filter(
            (item) =>
              basket.has(item.id) ||
              cardId(item) !== cardId(row) ||
              item.offers[0]?.salon.slug !== row.offers[0]?.salon.slug,
          )
          .map((item) => [item.id, item]),
      );
      for (const variant of variants)
        if (!basket.has(variant.id))
          byId.set(variant.id, { ...variant, country, addedAsGuest: !props.signedIn });
      return [...byId.values()];
    });
    setBasket((current) => setQuantity(current, id, quantity));
  }

  async function change(id: string, rows: StockItem[], quantity: 0 | 1) {
    const row = rows.find((item) => item.id === id);
    const offerId = sharedOffer(row);
    const localDelivery = row && basket.has(id) && props.couriers.has(sellerKey(row));
    // Only the pickup part is being taken over by the account.
    if (shared && offerId && !localDelivery && (shared.merging || !basket.has(id))) {
      const kept = await shared.actions.change(offerId, (now) => (quantity ? now || 1 : 0));
      if (kept) return;
    }
    if (quantity) remember(id, rows);
    else setBasket((current) => setQuantity(current, id, 0));
  }

  function add(offer: ShopOffer, rows: StockItem[], courier = false) {
    const id = offer.productId;
    const offerId = sharedOffer(rows.find((item) => item.id === id));
    if (courier) {
      // The server's basket is for collecting at the salon. The salon's own courier stays here.
      const quantity = quantityOf(shared?.basket, offerId ?? '');
      const row = rows.find((item) => item.id === id);
      if (row) props.chooseCourier(sellerKey({ ...row, country }), true);
      remember(id, rows, quantity || 1);
      if (quantity && offerId) void shared?.actions.change(offerId, () => 0);
    } else if (!inBasket(chosen, offer)) void change(id, rows, 1);
    setSheet({});
  }

  async function repeat({ rows, gone, courier }: BoughtAgain) {
    setSheet({ gone });
    if (courier) for (const { row } of rows) props.chooseCourier(sellerKey(row), true);
    const here: typeof rows = [];
    for (const line of rows) {
      const { marketOfferId, quantity } = line;
      const kept =
        !!marketOfferId &&
        (await shared?.actions.change(marketOfferId, (now) => Math.max(now, quantity)));
      if (!kept) here.push(line);
    }
    if (!here.length) return;
    // All at once: two sizes of one product are two rows of the basket.
    const ids = new Set(here.map(({ row }) => row.id));
    setCartRows((current) => [
      ...current.filter((row) => !ids.has(row.id)),
      ...here.map(
        ({ row }) =>
          current.find((kept) => kept.id === row.id && basket.has(kept.id)) ?? {
            ...row,
            addedAsGuest: !props.signedIn,
          },
      ),
    ]);
    setBasket((current) =>
      here.reduce(
        (next, { row, quantity }) =>
          setQuantity(next, row.id, Math.max(next.get(row.id) ?? 0, quantity)),
        current,
      ),
    );
  }
  const { again, settled } = props;
  const repeatOrder = useEffectEvent((order: BoughtAgain) => {
    props.onAgainTaken?.();
    void repeat(order);
  });
  useEffect(() => {
    if (again && settled) repeatOrder(again);
  }, [again, settled]);

  return (
    <>
      <View
        style={{ flex: 1 }}
        aria-hidden={!!sheet}
        importantForAccessibility={sheet ? 'no-hide-descendants' : 'auto'}
      >
        {!!props.accountProducts?.failure && !sheet && (
          <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>
            <ErrorText>{errorText(props.accountProducts.failure, t)}</ErrorText>
            <Button label={t.retry} kind="secondary" onPress={props.accountProducts.retry} />
          </View>
        )}
        {trouble && !sheet && (
          <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>
            <ErrorText>{trouble}</ErrorText>
          </View>
        )}
        {ticket ? (
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 48 }}
          >
            <OrderTicket
              header={
                <>
                  <Button
                    kind="link"
                    label={'‹ ' + visitCopy[locale].ordersTab}
                    onPress={() => setTicketId('')}
                  />
                  {orders.failure && <ErrorText>{orders.failure}</ErrorText>}
                </>
              }
              order={ticket}
              footer={
                canBuyAgain(ticket) && (
                  <BuyAgain
                    outline
                    api={api}
                    t={t}
                    locale={locale}
                    order={ticket}
                    onBought={(again) => {
                      setTicketId('');
                      setShowOrders(false);
                      void repeat(again);
                    }}
                    onSessionEnded={props.onSessionEnded}
                  />
                )
              }
              signedIn={props.signedIn}
              t={t}
              locale={locale}
              onChange={orders.update}
              onRefresh={orders.refresh}
            />
          </ScrollView>
        ) : showOrders ? (
          <MarketOrders
            {...tabs}
            back={() => {
              setShowOrders(false);
              setTicketId('');
            }}
            data={orders}
            open={(o) => setTicketId(o.id)}
          />
        ) : open && !pending && !blocked && salonDetail ? (
          <MarketProduct
            {...detailProps}
            key={open.id}
            product={salonDetail}
            onAdd={(offer) => add(offer, open.salonRows!)}
            onDelivery={(offer) => add(offer, open.salonRows!, true)}
          />
        ) : open && !pending && !blocked ? (
          <MarketCard
            {...detailProps}
            signedIn={props.signedIn}
            key={open.id + country}
            id={open.id}
            country={country}
            soldOut={soldOut}
            onRefresh={(id, card) => {
              stock.refreshCard(id, card);
              if (card) refreshFrom(offerRows(card, country));
            }}
            onAdd={(card, offer) => add(offer, offerRows(card, country))}
            onDelivery={(card, offer) => add(offer, offerRows(card, country), true)}
          />
        ) : visit || mine ? (
          <ScrollView contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: 48 }}>
            <Button kind="link" label={t.shop.backToShop} onPress={() => setPage(undefined)} />
            {visit ? (
              <VisitItems
                key={api.sessionId}
                api={api}
                visit={visit}
                locale={locale}
                t={t}
                onOpen={openItem}
              />
            ) : (
              <MyCosmetics
                key={api.sessionId}
                api={api}
                locale={locale}
                t={t}
                country={country}
                actions={{ basket: chosen, onOpen: openItem, onToggle: toggleItem }}
                onSaved={() => {
                  setCatalog({ ...initialCatalog, savedOnly: true });
                  setPage(undefined);
                }}
                onSessionEnded={props.onSessionEnded}
              />
            )}
          </ScrollView>
        ) : null}
        {/* Keep the virtualized list and its scroll position while viewing a product. */}
        {!ticket && !showOrders && (
          <View
            style={{
              flex: 1,
              display: (open && !pending && !blocked) || visit || mine ? 'none' : 'flex',
            }}
          >
            <MarketCatalog
              // A failed read must stay reachable: its message and retry are on the orders screen.
              orders={
                <>
                  {(orders.rows.length > 0 || !!orders.failure) && (
                    <OrdersRow locale={locale} count={orders.count} onPress={tabs.onOrders} />
                  )}
                  {props.signedIn && (
                    <LinkRow label={marketHomeWords[locale].mine} onPress={() => setPage('mine')} />
                  )}
                </>
              }
              personal={homeBlocks(home).personal}
              folded={homeBlocks(home).personal || blocks.waiting}
              home={
                homeBlocks(home).any ? (
                  <MarketHome
                    home={home!}
                    locale={locale}
                    t={t}
                    onVisit={() => setPage('visit')}
                    actions={{
                      basket: chosen,
                      saved: saved.ids,
                      onSave: saved.toggle,
                      onOpen: openItem,
                      onToggle: toggleItem,
                    }}
                  />
                ) : blocks.waiting ? (
                  <ActivityIndicator accessibilityLabel={t.loading} color={colors.ink} />
                ) : undefined
              }
              near={
                blocks.askNear && !blocked ? (
                  <NearButton
                    locale={locale}
                    locating={blocks.locating}
                    refused={blocks.refused}
                    onPress={blocks.askNear}
                  />
                ) : undefined
              }
              t={t}
              locale={locale}
              onMore={stock.loadMore}
              items={items}
              choices={stock.choices}
              total={stock.total}
              countMatches={stock.countMatches}
              busy={
                !blocked &&
                (stock.busy || (!!catalog.savedOnly && !!props.accountProducts?.loading))
              }
              blocked={blocked}
              failure={stock.failure}
              state={catalog}
              onChange={setCatalog}
              basket={chosen}
              saved={saved.ids}
              onSave={saved.toggle}
              onOpen={(product) => {
                const row = items.find((item) => item.id === product.offers[0]?.productId);
                if (row) show(row, items);
              }}
              onToggle={(id) => {
                const offer = items.find((item) => item.id === id)?.offers[0];
                void change(id, items, offer && inBasket(chosen, offer) ? 0 : 1);
              }}
              onCart={() => setSheet({})}
              // Under the basket or a product the catalogue must not enable the root tab swipe.
              onBack={
                sheet
                  ? closeSheet
                  : open
                    ? () => setOpen(null)
                    : visit || mine
                      ? () => setPage(undefined)
                      : props.onBack
              }
              onRetry={stock.retry}
            />
          </View>
        )}
      </View>
      {sheet && (
        <CartPickup
          shared={shared}
          onSignedIn={props.onSignedIn}
          onOpenCard={(cardId, offerId) => {
            setShowOrders(false);
            setTicketId('');
            setOpen({ id: cardId, offerId });
            closeSheet();
          }}
          orderData={orders}
          onOrder={orders.update}
          onOrders={() => {
            closeSheet();
            setOpen(null);
            setTicketId('');
            setShowOrders(true);
            void orders.refresh?.();
          }}
          api={api}
          t={t}
          locale={locale}
          signedIn={props.signedIn}
          items={cartRows}
          basket={basket}
          couriers={props.couriers}
          onCourier={props.chooseCourier}
          gone={sheet.gone}
          onChange={setBasket}
          onFresh={refreshCart}
          onChooseCountry={() => {
            setSheet(null);
            setOpen(null);
            setTicketId('');
            setShowOrders(false);
          }}
          onClose={closeSheet}
          onSoldOut={(id) => {
            setBasket((current) => setQuantity(current, id, 0));
            setSoldOut((current) => new Set(current).add(id));
            setCartRows((rows) => rows.filter((row) => row.id !== id));
          }}
          onOpen={(id) => {
            setShowOrders(false);
            setTicketId('');
            const row = cartRows.find((item) => item.id === id);
            if (row) show(row, cartRows);
            setSheet(null);
          }}
        />
      )}
    </>
  );
}

/**
 * One product: its picture and description, and the salons where the client picks it up.
 * Signed in with a visit ahead at a salon, its offer leads with "Odbiorę przy wizycie · <date>":
 * one tap puts one piece aside for that visit (paid at the salon, taken back in "Moje wizyty").
 * Without a visit there, "Zapisz się i odbierz" opens the salon's booking and the product is put
 * aside right after the visit is booked.
 */
type ProductViewProps = {
  onOrdered: (offer: ShopOffer) => void;
  onSoldOut: (productId: string, offerId: string) => void;
  visitReads: ReturnType<typeof recentReads<ClientAppointmentList>>;
  product: Pick<
    ShopProduct,
    'id' | 'name' | 'offers' | 'description' | 'photoId' | 'photoIds' | 'brand'
  >;
  backLabel?: string;
  api: ClientApi;
  signedIn: boolean;
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
  onOpenSalon?: (salon: { slug: string; name: string }) => void;
  onBookWith: (salon: { slug: string; name: string }, productId: string) => void;
};

export function ProductView(props: ProductViewProps) {
  const { product } = props;
  return (
    <SalonProduct key={JSON.stringify([product.id, product.offers[0]?.salon.slug])} {...props} />
  );
}

function SalonProduct(props: ProductViewProps) {
  const { product: p, api, t, locale } = props;
  // A reservation can finish after the parent has opened another salon.
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const [visits, setVisits] = useState<ClientAppointment[] | null>(null);
  const [visitsError, setVisitsError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [size, selectSize] = useState(p.id);
  const selected = p.offers.find((o) => o.productId === size) ?? p.offers[0];
  const visibleOffers = selected?.variantLabel ? [selected] : p.offers;
  const photo = selected?.variantPhotoId ?? p.photoId;
  const [delivery, setDelivery] = useState<ShopOffer | null>(null);
  const needsVisits = props.signedIn && p.offers.some((offer) => offer.available);

  useEffect(() => {
    if (!needsVisits) return;
    let live = true;
    setVisits(null);
    setVisitsError('');
    props.visitReads
      .read(api, 'upcoming', async () => {
        const result = await withNetworkTimeout(api.appointments('upcoming'));
        if (!Array.isArray(result?.items) || result.items.some((visit) => !visit?.salon?.slug))
          throw new TypeError('Invalid upcoming visits');
        return result;
      })
      .then((res) => live && setVisits(res.items))
      .catch((e) => live && setVisitsError(errorText(e, t)));
    return () => {
      live = false;
    };
  }, [api, needsVisits, props.visitReads, attempt, t]);

  if (delivery)
    return (
      <ShippingCheckout
        api={api}
        signedIn={props.signedIn}
        t={t}
        locale={locale}
        offer={delivery}
        productName={sizeName(p.name, delivery)}
        onBack={() => setDelivery(null)}
        onDone={() => props.onOrdered(delivery)}
        doneLabel={props.backLabel}
      />
    );
  const visitStatus = (
    <>
      {needsVisits && visits === null && !visitsError ? (
        <ActivityIndicator accessibilityLabel={t.visits.upcoming} color={colors.ink} />
      ) : null}
      {needsVisits && visitsError ? (
        <View>
          <ErrorText>{visitsError}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
        </View>
      ) : null}
    </>
  );
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.top}>
        <Button kind="link" label={props.backLabel ?? t.shop.backToShop} onPress={props.onBack} />
      </View>
      {p.photoIds && p.photoIds.length > 1 ? (
        <Gallery key={size} ids={p.photoIds} name={p.name} initial={photo} />
      ) : photo ? (
        <Image
          source={{ uri: photoUri(photo) }}
          style={styles.photo}
          accessible
          accessibilityLabel={p.name}
        />
      ) : null}
      <Heading>{p.name}</Heading>
      <Sizes offers={p.offers} current={selected} choose={selectSize} soldOut={t.shop.soldOut} />
      {p.brand ? <Text style={styles.text}>{p.brand}</Text> : null}
      {p.description ? <Text style={styles.body}>{p.description}</Text> : null}
      <Text role="heading" aria-level={2} style={styles.subheading}>
        {visibleOffers.some((o) => o.fulfillment?.includes('shipping'))
          ? t.shipping.method
          : t.shop.where}
      </Text>
      {!visibleOffers.some((o) => o.fulfillment?.includes('shipping')) && (
        <Text style={styles.small}>{t.shop.pickup}</Text>
      )}
      {visitStatus}
      {p.offers.length === 0 && (
        <Text role="status" style={styles.small}>
          {t.shop.soldOut}
        </Text>
      )}
      {visibleOffers.map((o) => (
        <OfferRow
          key={o.productId}
          onDelivery={setDelivery}
          offer={o}
          productId={p.id}
          onSoldOut={(productId, offerId) => {
            if (active.current) props.onSoldOut(productId, offerId);
          }}
          productName={sizeName(p.name, o)}
          visitsKnown={!props.signedIn || visits !== null}
          visit={props.signedIn && o.available && visits ? nextVisitAt(visits, o.salon.slug) : null}
          api={api}
          locale={locale}
          t={t}
          onOpenSalon={props.onOpenSalon}
          onBookWith={props.onBookWith}
        />
      ))}
    </ScrollView>
  );
}

const OfferRow = memo(function OfferRow({
  offer: o,
  onDelivery,
  productId,
  onSoldOut,
  productName,
  visitsKnown,
  visit,
  api,
  locale,
  t,
  onOpenSalon,
  onBookWith,
}: {
  offer: ShopOffer;
  onDelivery: (offer: ShopOffer) => void;
  productId: string;
  onSoldOut: (productId: string, offerId: string) => void;
  productName: string;
  visitsKnown: boolean;
  visit: ClientAppointment | null;
  api: ClientApi;
  locale: Locale;
  t: Dictionary;
  onOpenSalon?: (salon: { slug: string; name: string }) => void;
  onBookWith: (salon: { slug: string; name: string }, productId: string) => void;
}) {
  useTheme();
  const [reservedFor, setReservedFor] = useState('');
  const [address, setAddress] = useState('');
  useEffect(() => {
    if (o.salon.addressLine || o.salon.city) return;
    const controller = new AbortController();
    api.salon(o.salon.slug, { locale, signal: controller.signal }).then(
      (salon) => {
        if (!controller.signal.aborted && salon) setAddress(salonAddress(salon));
      },
      () => {},
    );
    return () => controller.abort();
  }, [api, locale, o.salon]);
  const lock = useProductLock();
  const reserve = visit ? reserveOne(api, visit.id, o.productId) : null;
  const when = visit ? formatMoment(visit.start, visit.timezone, locale) : '';
  const reserveLabel = fill(t.shop.reserve, { when });
  return (
    <Card>
      <View style={styles.offerTop}>
        <Text style={[styles.name, styles.offerSalon]}>{o.salon.name}</Text>
        <View>
          <OldPrice offer={o} locale={locale} />
          <Text style={styles.price}>{marketPrice(o.priceGrosze, o.currency, locale)}</Text>
        </View>
      </View>
      <Text style={styles.small}>{salonAddress(o.salon) || address}</Text>
      {!o.available && !reservedFor && (
        <Text role="status" style={styles.small}>
          {t.shop.soldOut}
        </Text>
      )}
      {o.available && o.fulfillment?.includes('shipping') && (
        <View style={styles.group}>
          <Chip label={t.shipping.pickup} pressed onPress={() => {}} />
          <Chip
            label={fill(t.shipping.courier, {
              price: marketPrice(deliveryFee(o), o.currency, locale),
            })}
            pressed={false}
            onPress={() => onDelivery(o)}
          />
          {o.freeShippingFromGrosze != null && (
            <Text style={{ color: colors.plain }}>
              {fill(t.shipping.free, {
                price: marketPrice(o.freeShippingFromGrosze, o.currency, locale),
              })}
            </Text>
          )}
        </View>
      )}
      {reservedFor ? (
        <Text accessibilityRole="alert" style={styles.done}>
          {fill(t.shop.reserved, { when: reservedFor })}
        </Text>
      ) : reserve ? (
        <View style={{ marginTop: 8 }}>
          <ProductActionButton
            api={api}
            t={t}
            lock={lock}
            label={reserveLabel}
            a11yLabel={`${reserveLabel}, ${productName}: ${o.salon.name}`}
            action={async (retry) => {
              try {
                const result = await reserve(retry);
                if (result.available.some((item) => item.id === o.productId && !item.available)) {
                  onSoldOut(productId, o.productId);
                }
                setReservedFor(when);
              } catch (error) {
                if (!(error instanceof ApiError && error.code === 'OUT_OF_STOCK')) throw error;
                onSoldOut(productId, o.productId);
              }
            }}
          />
        </View>
      ) : o.available && visitsKnown ? (
        <View style={{ marginTop: 8 }}>
          <Button
            kind="secondary"
            label={t.shop.bookAndPickUp}
            a11yLabel={`${t.shop.bookAndPickUp}: ${o.salon.name}`}
            onPress={() => onBookWith({ slug: o.salon.slug, name: o.salon.name }, o.productId)}
          />
        </View>
      ) : null}
      {onOpenSalon && (
        <View style={{ marginTop: 8 }}>
          <Button
            kind={o.available ? 'link' : 'secondary'}
            label={t.shop.book}
            a11yLabel={`${t.shop.book}: ${o.salon.name}`}
            onPress={() => onOpenSalon({ slug: o.salon.slug, name: o.salon.name })}
          />
        </View>
      )}
    </Card>
  );
});

const styles = themedStyles(() => ({
  group: { gap: 14 },
  screen: { padding: 20, paddingBottom: 128, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  body: { color: colors.ink, fontSize: 16, lineHeight: 23 },
  small: { color: colors.muted, fontSize: 14 },
  price: { maxWidth: '100%', color: colors.ink, fontSize: 16, fontWeight: '600' },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  subheading: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  photo: { width: '100%', aspectRatio: 1, borderRadius: 14, backgroundColor: colors.soft },
  offerSalon: { flexBasis: 140, flexGrow: 1, minWidth: 0 },
  offerTop: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  done: { color: colors.ink, fontSize: 15, lineHeight: 21, fontWeight: '600', marginTop: 8 },
}));
