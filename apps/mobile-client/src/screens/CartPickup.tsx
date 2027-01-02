import { CheckoutInfo } from './market/CheckoutInfo';
import { addressWords } from '../locales/marketAddress';
import { basketWords } from '../locales/basketWords';
import { ClientMarketContext, marketUnavailable, useMarketPrice } from '../clientMarket';
import {
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  SafeAreaView,
  Text,
  View,
  ActivityIndicator,
  Keyboard,
} from 'react-native';
import type { ClientApi, ClientPerson, Locale, ShippingOrder } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  baseName,
  cartText,
  marketText,
  sellerOrder,
  setQuantity,
  sizeName,
  type Basket,
} from '../shop';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { pickupGroups } from './pickupOrder';
import { PickupTime } from './PickupTime';
import { OrderTicket, type useMarketOrders } from './MarketOrders';
import { visitCopy } from '../locales/visitCopy';
import type { Ticket } from './pickupOrder';
import { ShippingCheckout } from './ShippingCheckout';
import { buyAgainWords } from './buyAgainWords';
import { useProductLock } from './VisitProductsCard';
import { cardId, sellerKey } from './market/catalog';
import { isSoldOut, previousPrice, type BasketRow, type FreshStock } from './market/basketStock';
import { useBasketStock } from './market/useBasketStock';
import { BasketFooter } from './market/BasketFooter';
import {
  AcceptedOrder,
  noticeText,
  PartCard,
  SharedParts,
  type PartLine,
} from './market/BasketParts';
import { useEnlargedText } from './market/CourierField';
import { createDock, DockArea, DockContext } from './market/dock';
import { Address } from './market/MarketProduct';
import type { SharedBasketView } from './market/useSharedBasket';
import { Sizes } from './market/Variants';
import { basketParts, totalLabel } from '../locales/basketParts';
import { marketWords, productCount } from './marketWords';
import { SignInForm } from './SignInScreen';
import { useLargeText } from './useLargeText';
import { useAnnounceSelection } from './booking/useAnnounceSelection';
import { themedStyles } from '../theme';

const Sheet = Platform.OS === 'ios' ? SafeAreaView : View;

type CartProps = {
  orderData?: ReturnType<typeof useMarketOrders>;
  onOrder?: (o: Ticket) => void;
  onOrders?: () => void;
  api: ClientApi;
  items: BasketRow[];
  basket: Basket;
  signedIn: boolean;
  locale: Locale;
  t: Dictionary;
  initialCourier?: string;
  couriers?: Set<string>;
  onCourier?: (key: string, value: boolean) => void;
  onChange: (basket: Basket) => void;
  onFresh?: (fresh: FreshStock) => void;
  onChooseCountry?: () => void;
  onSoldOut: (id: string) => void;
  onClose: () => void;
  onOpen: (id: string) => void;
  /** The signed-in client's basket on the server; `basket` then holds only salon products. */
  shared?: SharedBasketView;
  /** What of a repeated order is no longer sold. */
  gone?: string[];
  onOpenCard?: (cardId: string, marketOfferId: string) => void;
  onSignedIn?: (person: ClientPerson) => void;
};

/** Only a published Market offer can be ordered together with other salons. */
export function sharedOffer(row: BasketRow | undefined) {
  return row?.channel === 'market' ? row.offers[0]?.marketOfferId : undefined;
}

export function CartPickup(props: CartProps) {
  const { api, locale, basket, items, onClose, shared, t } = props;
  const labels = cartText[locale];
  const market = marketText[locale];
  const lock = useProductLock();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [receipt, setReceipt] = useState<Ticket>();
  const [soldOut, setSoldOut] = useState(false);
  const marketChoice = useContext(ClientMarketContext);
  const marketPrice = useMarketPrice();
  const large = useLargeText();
  const parts = basketParts[locale];
  const [signingIn, setSigningIn] = useState(false);
  // The Modal stays the same across sign-in; what belongs to the previous session does not.
  const [session, setSession] = useState(api.sessionId);
  if (session !== api.sessionId) {
    setSession(api.sessionId);
    setReceipt(undefined);
    setSoldOut(false);
  }
  const groups = useMemo(
    () => pickupGroups(items.filter((item) => basket.has(item.id))),
    [items, basket],
  );
  const stock = useBasketStock(api, items, basket, props.onFresh);
  const hold = Array.from(groups.values(), (group) => stock.buyer.hold(group[0]!.country)).find(
    Boolean,
  );
  const merging = !!shared?.merging;
  const delivering = (key: string, group: BasketRow[]) =>
    props.couriers?.has(key) ?? props.initialCourier === group[0]?.offers[0]?.salon.slug;
  // A guest orders at one salon with a code from an e-mail; several at once need an account.
  const several = props.signedIn
    ? []
    : Array.from(groups).filter(
        ([key, group]) =>
          !delivering(key, group) &&
          group.every(sharedOffer) &&
          !stock.buyer.hold(group[0]!.country) &&
          !stock.buyer.foreign(group[0]!.country) &&
          !marketUnavailable(
            marketChoice?.profile,
            marketChoice?.selected,
            group[0]!.offers[0]!.currency,
            marketChoice?.rejected,
          ),
      );
  if (several.length < 2) several.length = 0;
  const together = new Set(several.map(([key]) => key));
  const separate = Array.from(groups).filter(
    ([key, group]) =>
      !together.has(key) && !(merging && !delivering(key, group) && group.every(sharedOffer)),
  );
  const snapshot = shared?.basket;
  const server =
    snapshot &&
    Array.isArray(snapshot.parts) &&
    Array.isArray(snapshot.unavailable) &&
    (!snapshot.parts.length ||
      (typeof snapshot.calculation?.version === 'string' &&
        snapshot.calculation.version.trim() &&
        snapshot.parts.every(
          (part) =>
            part?.salon?.slug &&
            part.pickup &&
            (part.pickup.at === null || typeof part.pickup.at === 'string') &&
            Array.isArray(part.items) &&
            part.items.length > 0 &&
            part.items.every((item) => item?.name),
        )))
      ? snapshot
      : undefined;
  const single = server?.parts.length === 1 && !separate.length;
  const empty = server && !server.parts.length && !server.unavailable.length;
  // A cached empty basket is not confirmation that the latest read succeeded.
  const loading = shared && !shared.failure && (!server || empty) && shared.busy;
  const retry =
    shared?.failure?.retry ??
    (shared && !server && !shared.busy ? () => void shared.actions.load() : undefined);
  const waiting = merging
    ? items.filter(
        (row) => basket.has(row.id) && sharedOffer(row) && !props.couriers?.has(sellerKey(row)),
      )
    : [];
  const accepted = shared?.order;
  const showForm = signingIn && !props.signedIn && !!props.onSignedIn;
  const busy = lock.busy || !!shared?.ordering;
  const title = accepted
    ? parts.accepted
    : receipt
      ? visitCopy[locale].ordersTab
      : marketText[locale].cart;
  useAnnounceSelection(accepted ? parts.accepted : '');
  const refresh = useEffectEvent(() => void shared?.actions.load());
  const connected = !!shared;
  useEffect(() => {
    if (connected) refresh();
  }, [connected]);
  useEffect(() => {
    if (accepted) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [accepted]);
  const close = () => {
    if (!busy) onClose();
  };
  const [dock] = useState(createDock);
  const enlarged = useEnlargedText();
  // With the keyboard open the pinned bar would leave no room for the fields.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => g.dy > 8 && g.dy > Math.abs(g.dx),
    onPanResponderRelease: (_, g) => {
      if (g.dy > 44) close();
    },
  });

  // Android Back is handled by Modal. Give the web preview one matching history entry.
  const current = useRef({ busy, onClose });
  useEffect(() => {
    current.current = { busy, onClose };
  });
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const push = () => window.history.pushState({ marketBasket: true }, '');
    const back = () => {
      if (current.current.busy) push();
      else current.current.onClose();
    };
    push();
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
      if (window.history.state?.marketBasket) window.history.back();
    };
  }, []);

  function showResult(order?: Ticket) {
    setReceipt(order);
    if (order) props.onOrder?.(order);
    setSoldOut(!order);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  // Products ordered per salon have their own buttons, so this one stays with its cards.
  const inline = !accepted && separate.length > 0;
  // One total and one button for all salons, or for a guest the way to them.
  const footer = accepted ? (
    <BasketFooter label={parts.orders} onPress={() => props.onOrders?.()} />
  ) : receipt || showForm ? null : server?.parts.length && !merging ? (
    <BasketFooter
      total={{
        label: single ? parts.atSalon : totalLabel(locale, server.parts.length),
        amount: marketPrice(server.totalGrosze, server.currency ?? '', locale),
      }}
      label={server.parts.every((p) => p.pickup.at) ? parts.order : parts.chooseTime}
      disabled={shared!.busy || server.parts.some((p) => !p.pickup.at)}
      busy={shared!.ordering}
      onPress={() => void shared!.actions.order(server.calculation!.version, locale)}
    />
  ) : several.length ? (
    <BasketFooter
      total={{
        label: totalLabel(locale, several.length),
        amount: marketPrice(
          several.reduce((sum, [, group]) => sum + sellerOrder(group, basket).subtotal, 0),
          several[0]![1][0]!.offers[0]!.currency,
          locale,
        ),
      }}
      hint={parts.signIn}
      label={t.signIn.confirm}
      onPress={() => setSigningIn(true)}
    />
  ) : null;
  // The button of the only seller is always in sight, like the button for several salons.
  const docked = !footer && separate.length === 1 && !enlarged && !keyboard;
  return (
    <Modal transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Sheet accessibilityViewIsModal onAccessibilityEscape={close} style={styles.sheet}>
          <View {...swipe.panHandlers} style={styles.header}>
            <View style={styles.handle} />
            <View style={styles.row}>
              <Text role="heading" aria-level={1} style={styles.title}>
                {title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels.close}
                disabled={busy}
                style={styles.close}
                onPress={close}
              >
                <Text allowFontScaling={false} style={{ color: colors.plain, fontSize: 24 }}>
                  ×
                </Text>
              </Pressable>
            </View>
          </View>
          <ScrollView
            ref={scroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={{
              paddingHorizontal: 14,
              gap: 12,
              paddingBottom: receipt ? 84 : 24,
            }}
          >
            {accepted ? (
              <AcceptedOrder order={accepted} locale={locale} />
            ) : showForm ? (
              <>
                <SignInForm
                  api={api}
                  t={t}
                  locale={locale}
                  booking
                  onSignedIn={props.onSignedIn!}
                />
                <Button kind="link" label={t.salon.back} onPress={() => setSigningIn(false)} />
              </>
            ) : receipt ? (
              <>
                <OrderTicket
                  t={t}
                  locale={locale}
                  order={props.orderData?.rows.find((o) => o.id === receipt.id) ?? receipt}
                  onRefresh={props.orderData?.refresh}
                  signedIn={props.signedIn}
                  receipt
                  onChange={showResult}
                />
                {!!props.orderData?.failure && <ErrorText>{props.orderData.failure}</ErrorText>}
                {props.onOrders && (
                  <Button label={visitCopy[locale].ordersTab} onPress={props.onOrders} />
                )}
                <Button
                  kind="secondary"
                  label={market.cart}
                  onPress={() => setReceipt(undefined)}
                />
              </>
            ) : (
              <>
                {!!props.gone?.length && (
                  <Text role="status" style={{ color: colors.ink }}>
                    {fill(buyAgainWords[locale].gone, { names: props.gone.join(', ') })}
                  </Text>
                )}
                {soldOut && <ErrorText>{t.shop.soldOut}</ErrorText>}
                {shared && retry && (
                  <View style={{ gap: 8 }}>
                    <ErrorText>
                      {shared.failure ? errorText(shared.failure.error, t) : t.error.generic}
                    </ErrorText>
                    <Button kind="secondary" label={t.retry} busy={shared.busy} onPress={retry} />
                  </View>
                )}
                {!!shared?.notice && <ErrorText>{noticeText(shared.notice, locale, t)}</ErrorText>}
                {!!shared?.skipped.length && (
                  <Text style={{ color: colors.plain }} role="status">
                    {fill(parts.skipped, { names: skippedNames(shared.skipped, items, locale) })}
                  </Text>
                )}
                {loading && <ActivityIndicator accessibilityLabel={t.loading} color={colors.ink} />}
                {waiting.length > 0 && (
                  <Card>
                    {waiting.map((row) => (
                      <Text style={{ color: colors.plain }} key={row.id}>
                        {sizeName(row.name, row.offers[0]!)} × {basket.get(row.id)}
                      </Text>
                    ))}
                  </Card>
                )}
                {groups.size === 0 &&
                  (!shared || (empty && !shared.busy && !shared.failure && !merging)) && (
                    <Card>
                      <Text role="status" style={styles.empty}>
                        {market.empty}
                      </Text>
                    </Card>
                  )}
                {shared && server && !merging && (
                  <SharedParts
                    shared={shared}
                    single={single}
                    locale={locale}
                    t={t}
                    onOpen={(cardId, offerId) => props.onOpenCard?.(cardId, offerId)}
                  />
                )}
                {hold === 'loading' && (
                  <ActivityIndicator accessibilityLabel={t.loading} color={colors.ink} />
                )}
                {hold === 'failed' && (
                  <View>
                    <ErrorText>{basketWords[locale].countryFailed}</ErrorText>
                    <Button
                      kind="secondary"
                      label={t.retry}
                      onPress={() => stock.buyer.reload?.()}
                    />
                  </View>
                )}
                {hold === 'choose' && (
                  <Button
                    kind="secondary"
                    label={addressWords[locale].choose}
                    onPress={() => props.onChooseCountry?.()}
                  />
                )}
                {!!stock.failure && (
                  <View>
                    <ErrorText>{errorText(stock.failure, t)}</ErrorText>
                    <Button
                      kind="secondary"
                      label={t.retry}
                      disabled={lock.busy}
                      onPress={stock.retry}
                    />
                  </View>
                )}
                {several.map(([key, group]) => {
                  const { offer, subtotal } = sellerOrder(group, basket);
                  const price = (amount: number) => marketPrice(amount, offer.currency, locale);
                  return (
                    <PartCard
                      key={key}
                      locale={locale}
                      salon={offer.salon.name}
                      address={<Address api={api} locale={locale} offer={offer} />}
                      busy={false}
                      due={price(subtotal)}
                      lines={group.map((row) =>
                        basketLine(row, { ...props, price, change: props.onChange }),
                      )}
                    />
                  );
                })}
                {footer && inline && <View style={{ marginHorizontal: -14 }}>{footer}</View>}
                <DockContext value={docked ? dock : null}>
                  {separate.map(([key, group]) => (
                    <Seller
                      key={[key, session, marketChoice?.revision].join('-')}
                      {...props}
                      group={group}
                      stock={stock}
                      lock={lock}
                      onDone={(order) => {
                        const remaining = new Map(basket);
                        for (const row of group) remaining.delete(row.id);
                        props.onChange(remaining);
                        showResult({
                          salonName: group[0]?.offers[0]?.salon.name,
                          salonSlug: group[0]?.offers[0]?.salon.slug,
                          ...order,
                        });
                      }}
                      onSoldOut={(id) => {
                        props.onSoldOut(id);
                        showResult();
                      }}
                    />
                  ))}
                </DockContext>
              </>
            )}
            {footer && large && !inline && <View style={{ marginHorizontal: -14 }}>{footer}</View>}
          </ScrollView>
          {!large && !inline && footer}
          <DockArea dock={dock} />
        </Sheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function skippedNames(
  skipped: SharedBasketView['skipped'],
  rows: BasketRow[],
  locale: Locale,
): string {
  const names = skipped.flatMap(({ marketOfferId }) => {
    const row = rows.find((item) => sharedOffer(item) === marketOfferId);
    return row ? [sizeName(row.name, row.offers[0]!)] : [];
  });
  // After a restart only the number is known.
  return names.length === skipped.length ? names.join(', ') : productCount(locale, skipped.length);
}

function basketLine(
  row: BasketRow,
  {
    basket,
    locale,
    t,
    price,
    change,
    onOpen,
  }: Pick<CartProps, 'basket' | 'locale' | 't' | 'onOpen'> & {
    price: (amount: number) => string;
    change: CartProps['onChange'];
  },
): PartLine {
  const offer = row.offers[0]!;
  const quantity = basket.get(row.id)!;
  const before = previousPrice(row);
  return {
    id: row.id,
    name: baseName(row.name, offer.variantLabel),
    details: [row.brand, offer.variantLabel].filter(Boolean).join(' · '),
    photoId: offer.variantPhotoId ?? row.photoId,
    quantity,
    price: price(offer.priceGrosze * quantity),
    warning: isSoldOut(row)
      ? t.shop.soldOut
      : before === undefined
        ? undefined
        : fill(basketWords[locale].priceChanged, {
            before: price(before),
            now: price(offer.priceGrosze),
          }),
    onOpen: () => onOpen(row.id),
    onChange: (next) => change(setQuantity(basket, row.id, next(quantity))),
  };
}

function Seller(
  props: CartProps & {
    group: BasketRow[];
    stock: ReturnType<typeof useBasketStock>;
    lock: ReturnType<typeof useProductLock>;
    onDone: (order: ShippingOrder) => void;
  },
) {
  const { api, t, locale, group, basket, lock, signedIn, onDone, stock } = props;
  const labels = cartText[locale];
  const market = marketText[locale];
  const marketPrice = useMarketPrice();
  const choice = useContext(ClientMarketContext);
  const words = basketWords[locale];
  const enlarged = useEnlargedText();
  // Never call a product unavailable before the buyer's country is known.
  const hold = stock.buyer.hold(group[0]!.country);
  const unavailable = group.some(
    (row) =>
      stock.buyer.foreign(row.country) ||
      marketUnavailable(
        choice?.profile,
        choice?.selected,
        row.offers[0]!.currency,
        choice?.rejected,
      ),
  );
  const order = useMemo(() => sellerOrder(group, basket), [group, basket]);
  const { salon } = order.offer;
  const key = sellerKey(group[0]!);
  const [delivery, setDelivery] = useState(
    props.couriers?.has(key) ?? props.initialCourier === salon.slug,
  );
  const [openedCourier, setOpenedCourier] = useState(delivery);
  const soldOut = group.some(isSoldOut);
  const [changed, setChanged] = useState(false);
  if (hold || unavailable)
    return (
      <Card>
        <Text style={styles.seller}>{salon.name}</Text>
        {!hold && <ErrorText>{addressWords[locale].unavailableItems}</ErrorText>}
        {group.map((item) => (
          <View key={item.id} style={styles.item}>
            <Text style={{ color: colors.plain }}>
              {sizeName(item.name, item.offers[0]!)} × {basket.get(item.id)}
            </Text>
            <Button
              kind="link"
              disabled={lock.busy}
              label={market.remove}
              a11yLabel={market.remove + ': ' + item.name + ', ' + salon.name}
              onPress={() => props.onChange(setQuantity(basket, item.id, 0))}
            />
          </View>
        ))}
      </Card>
    );
  const shipping = delivery && order.courier;
  const checkout = {
    order,
    lock,
    onDone,
    soldOut,
    notice: soldOut ? words.soldOut : changed ? words.totalChanged : undefined,
    confirm: async (courier: boolean, repeated?: boolean) => {
      setChanged(false);
      const same = await stock.confirm(group, courier, repeated);
      setChanged(!same);
      return same;
    },
    // The API doesn't identify the missing row in a multi-item or multi-piece order.
    onSoldOut:
      group.length === 1 && basket.get(group[0]!.id) === 1
        ? () => props.onSoldOut(group[0]!.id)
        : undefined,
  };
  const price = (amount: number) => marketPrice(amount, order.offer.currency, locale);
  return (
    <PartCard
      locale={locale}
      salon={salon.name}
      address={<Address api={api} locale={locale} offer={order.offer} />}
      busy={lock.busy}
      lines={group.map((row) => {
        const offer = row.offers[0]!;
        const sizes = props.items
          .filter(
            (item) =>
              item.channel === row.channel &&
              item.country === row.country &&
              cardId(item) === cardId(row) &&
              item.offers[0]?.salon.slug === salon.slug &&
              (!basket.has(item.id) || item.id === row.id),
          )
          .flatMap((item) => item.offers);
        return {
          ...basketLine(row, { ...props, price, change: props.onChange }),
          sizes: offer.variantLabel && sizes.length > 1 && (
            <Sizes
              current={offer}
              soldOut={t.shop.soldOut}
              disabled={lock.busy}
              offers={sizes}
              choose={(id) => props.onChange(setQuantity(basket, row.id, basket.get(row.id)!, id))}
            />
          ),
        };
      })}
    >
      {order.courier && (
        <View style={[styles.tabs, enlarged && { flexDirection: 'column' }]}>
          {[false, true].map((value) => (
            <Pressable
              key={String(value)}
              accessibilityRole="button"
              accessibilityState={{ selected: delivery === value }}
              aria-pressed={delivery === value}
              disabled={lock.busy}
              style={[styles.tab, !enlarged && { flex: 1 }, delivery === value && styles.active]}
              onPress={() => {
                setDelivery(value);
                props.onCourier?.(key, value);
                if (value) setOpenedCourier(true);
              }}
            >
              <Text style={[styles.tabLabel, delivery === value && { color: colors.ink }]}>
                {value ? marketWords[locale].courier : labels.pickup}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <CheckoutInfo
        locale={locale}
        items={group.map((row) => ({
          name: sizeName(row.name, row.offers[0]!),
          checkoutSeller: row.offers[0]!.checkoutSeller,
        }))}
      />
      {order.courier && openedCourier && (
        <View style={!shipping && styles.hidden}>
          <ShippingCheckout
            api={api}
            signedIn={signedIn}
            t={t}
            locale={locale}
            offer={order.offer}
            cart={{ ...checkout, hidden: !shipping }}
          />
        </View>
      )}
      <View style={shipping && styles.hidden}>
        <PickupTime
          api={api}
          signedIn={signedIn}
          t={t}
          locale={locale}
          {...checkout}
          hidden={shipping}
        />
      </View>
    </PartCard>
  );
}

const styles = themedStyles(() => ({
  hidden: { display: 'none' },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.3)' },
  sheet: {
    height: '92%',
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: colors.background,
  },
  header: { padding: 16, paddingTop: 10, gap: 8 },
  handle: {
    height: 5,
    width: 42,
    borderRadius: 4,
    alignSelf: 'center',
    backgroundColor: colors.silverBorder,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 25, fontWeight: '800', color: colors.ink, flexShrink: 1, minWidth: 0 },
  close: {
    marginLeft: 'auto',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: colors.card,
  },
  empty: { textAlign: 'center', color: colors.ink, fontSize: 16, paddingVertical: 12 },
  seller: { fontSize: 13, textTransform: 'uppercase', color: colors.muted, fontWeight: '600' },
  item: { gap: 2, marginTop: 8 },
  tabs: {
    flexDirection: 'row',
    borderRadius: 14,
    backgroundColor: colors.categorySurface,
    padding: 4,
    marginTop: 4,
    marginBottom: 12,
  },
  tab: { justifyContent: 'center', paddingHorizontal: 6, paddingVertical: 6 },
  active: { backgroundColor: colors.segment, borderRadius: 12 },
  tabLabel: { fontWeight: '600', textAlign: 'center', fontSize: 15, color: colors.segmentMuted },
}));
