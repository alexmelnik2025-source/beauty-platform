import { addressWords } from '../locales/marketAddress';
import { basketWords } from '../locales/basketWords';
import { ClientMarketContext, marketUnavailable, useMarketPrice } from '../clientMarket';
import { useContext, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  ActivityIndicator,
} from 'react-native';
import type { ClientApi, Locale, ShippingOrder } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  basketCount,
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
import { useProductLock } from './VisitProductsCard';
import { BagIcon } from './market/MarketCatalog';
import { cardId } from './market/catalog';
import { isSoldOut, previousPrice, type BasketRow, type FreshStock } from './market/basketStock';
import { useBasketStock } from './market/useBasketStock';
import { ProductPhoto } from './market/ProductCard';
import { Sizes } from './market/Variants';
import { marketWords } from './marketWords';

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
  onChange: (basket: Basket) => void;
  onFresh?: (fresh: FreshStock) => void;
  onChooseCountry?: () => void;
  onSoldOut: (id: string) => void;
  onClose: () => void;
  onOpen: (id: string) => void;
};

export function CartPickup(props: CartProps) {
  const { locale, basket, items, onClose, t } = props;
  const labels = cartText[locale];
  const market = marketText[locale];
  const lock = useProductLock();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [receipt, setReceipt] = useState<Ticket>();
  const [soldOut, setSoldOut] = useState(false);
  const marketChoice = useContext(ClientMarketContext);
  const groups = useMemo(
    () => pickupGroups(items.filter((item) => basket.has(item.id))),
    [items, basket],
  );
  const count = basketCount(basket);
  const stock = useBasketStock(props.api, items, basket, props.onFresh);
  const hold = Array.from(groups.values(), (group) => stock.buyer.hold(group[0]!.country)).find(
    Boolean,
  );
  const close = () => {
    if (!lock.busy) onClose();
  };
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => g.dy > 8 && g.dy > Math.abs(g.dx),
    onPanResponderRelease: (_, g) => {
      if (g.dy > 44) close();
    },
  });

  // Android Back is handled by Modal. Give the web preview one matching history entry.
  const current = useRef({ busy: lock.busy, onClose });
  useEffect(() => {
    current.current = { busy: lock.busy, onClose };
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
              {!receipt && <BagIcon />}
              <Text role="heading" aria-level={1} style={styles.title}>
                {receipt ? visitCopy[locale].ordersTab : market.cart}
              </Text>
              {!receipt && (
                <Text accessibilityLabel={labels.count + ': ' + count} style={styles.badge}>
                  {count}
                </Text>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels.close}
                disabled={lock.busy}
                style={styles.close}
                onPress={close}
              >
                <Text allowFontScaling={false} style={{ fontSize: 24 }}>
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
              gap: 22,
              paddingBottom: receipt ? 84 : 40,
            }}
          >
            {receipt ? (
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
                {soldOut && <ErrorText>{t.shop.soldOut}</ErrorText>}
                {groups.size === 0 && <Text role="status">{market.empty}</Text>}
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
                {Array.from(groups, ([key, group]) => (
                  <Seller
                    key={key + '-' + marketChoice?.revision}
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
              </>
            )}
          </ScrollView>
        </Sheet>
      </KeyboardAvoidingView>
    </Modal>
  );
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
  const [delivery, setDelivery] = useState(props.initialCourier === salon.slug);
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
            <Text>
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
  return (
    <View style={{ gap: 10 }}>
      <Card>
        <Text role="heading" aria-level={2} style={styles.seller}>
          {labels.seller} · {salon.name}
        </Text>
        {group.map((item) => {
          const offer = item.offers[0]!;
          const quantity = basket.get(item.id)!;
          const name = sizeName(item.name, offer);
          const description = name + ', ' + salon.name;
          const price = marketPrice(offer.priceGrosze * quantity, offer.currency, locale);
          const before = previousPrice(item);
          return (
            <View key={item.id} style={styles.item}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={description + ', ' + price}
                disabled={lock.busy}
                onPress={() => props.onOpen(item.id)}
                style={styles.row}
              >
                <View style={styles.photo}>
                  <ProductPhoto id={offer.variantPhotoId ?? item.photoId} name={name} />
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={{ fontSize: 15 }}>{name}</Text>
                  {!!item.brand && <Text style={styles.muted}>{item.brand}</Text>}
                </View>
              </Pressable>
              {!offer.available ? (
                <Text style={styles.warning}>{t.shop.soldOut}</Text>
              ) : before !== undefined ? (
                <Text style={styles.warning}>
                  {fill(words.priceChanged, {
                    before: marketPrice(before, offer.currency, locale),
                    now: marketPrice(offer.priceGrosze, offer.currency, locale),
                  })}
                </Text>
              ) : null}
              {!!offer.variantLabel && (
                <Sizes
                  current={offer}
                  soldOut={t.shop.soldOut}
                  disabled={lock.busy}
                  offers={props.items
                    .filter(
                      (row) =>
                        row.channel === item.channel &&
                        row.country === item.country &&
                        cardId(row) === cardId(item) &&
                        row.offers[0]?.salon.slug === salon.slug &&
                        (!basket.has(row.id) || row.id === item.id),
                    )
                    .flatMap((row) => row.offers)}
                  choose={(id) => props.onChange(setQuantity(basket, item.id, quantity, id))}
                />
              )}
              <View style={styles.controls}>
                <View style={styles.row}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      (quantity === 1 ? market.remove : labels.decrease) + ': ' + description
                    }
                    disabled={lock.busy}
                    style={styles.step}
                    onPress={() => props.onChange(setQuantity(basket, item.id, quantity - 1))}
                  >
                    <Text allowFontScaling={false} style={styles.symbol}>
                      −
                    </Text>
                  </Pressable>
                  <Text>{quantity}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={labels.increase + ': ' + description}
                    disabled={lock.busy || quantity >= 999}
                    style={styles.step}
                    onPress={() => props.onChange(setQuantity(basket, item.id, quantity + 1))}
                  >
                    <Text allowFontScaling={false} style={styles.symbol}>
                      +
                    </Text>
                  </Pressable>
                </View>
                <Text style={styles.bold}>{price}</Text>
              </View>
            </View>
          );
        })}
      </Card>
      <Text style={styles.bold}>{labels.method}</Text>
      {order.courier ? (
        <View style={styles.tabs}>
          {[false, true].map((value) => (
            <Pressable
              key={String(value)}
              accessibilityRole="button"
              accessibilityState={{ selected: delivery === value }}
              aria-pressed={delivery === value}
              disabled={lock.busy}
              style={[styles.tab, delivery === value && styles.active]}
              onPress={() => {
                setDelivery(value);
                if (value) setOpenedCourier(true);
              }}
            >
              <Text style={styles.tabLabel}>
                {value ? marketWords[locale].courier : labels.pickup}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <Text>{labels.pickup}</Text>
      )}
      {order.courier && openedCourier && (
        <View style={!shipping && styles.hidden}>
          <ShippingCheckout
            api={api}
            signedIn={signedIn}
            t={t}
            locale={locale}
            offer={order.offer}
            cart={checkout}
          />
        </View>
      )}
      <View style={shipping && styles.hidden}>
        <PickupTime api={api} signedIn={signedIn} t={t} locale={locale} {...checkout} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
  title: { fontSize: 23, fontWeight: '800', color: colors.ink, flexShrink: 1 },
  badge: {
    fontWeight: '700',
    fontSize: 13,
    color: colors.card,
    backgroundColor: colors.ink,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 18,
    overflow: 'hidden',
  },
  close: {
    marginLeft: 'auto',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: colors.card,
  },
  seller: { fontSize: 13, textTransform: 'uppercase', color: colors.muted, fontWeight: '600' },
  item: { gap: 2, marginTop: 8 },
  photo: {
    width: 58,
    height: 58,
    backgroundColor: colors.card,
    borderColor: colors.soft,
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginLeft: 48,
  },
  step: { alignItems: 'center', justifyContent: 'center' },
  symbol: {
    minWidth: 30,
    lineHeight: 28,
    textAlign: 'center',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors.line,
    fontSize: 18,
  },
  muted: { fontSize: 13, color: colors.muted },
  warning: { fontSize: 14, color: colors.danger },
  bold: { fontSize: 16, fontWeight: '700', color: colors.ink },
  tabs: {
    flexDirection: 'row',
    borderRadius: 16,
    backgroundColor: colors.categorySurface,
    padding: 4,
  },
  tab: { flex: 1, justifyContent: 'center', paddingHorizontal: 6, paddingVertical: 6 },
  active: { backgroundColor: colors.card, borderRadius: 12 },
  tabLabel: { fontWeight: '600', textAlign: 'center', fontSize: 14, color: colors.ink },
});
