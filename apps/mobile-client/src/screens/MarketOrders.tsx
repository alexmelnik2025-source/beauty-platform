import { wrapText } from './profile/text';
import {
  type ReactNode,
  lazy,
  memo,
  Suspense,
  useMemo,
  useLayoutEffect,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AppState, Linking, Platform, ScrollView, Text, View } from 'react-native';
import { ApiError, type Locale } from '../api';
import { formatInstant, formatPrice } from '../format';
import { errorText, isNetworkError } from '../errors';
import type { Dictionary } from '../i18n';
import { visitCopy } from '../locales/visitCopy';
import { cartText, marketText, trackingLink } from '../shop';
import { directionsUrl } from '../salon';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { QrView } from '../QrView';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { orderReturnWords } from './orderReturnWords';
import { PickupPicker } from './PickupTime';
import {
  invalidateOrders,
  marketOrders,
  refreshGuest,
  editPickup,
  type Ticket,
} from './pickupOrder';
import { guestOrders, rememberGuestOrder } from './market/guestMarket';
import { pickupMessage, pickupWords } from './pickupWords';
import { isActive, orderCode, orderStages, orderWords, statusText } from './orderWords';
import { marketWords, productCount } from './marketWords';
import { ProductPhoto } from './market/ProductCard';
import { carrierName, TrackingAction, orderFreshMs, reuseOrders } from './ShippingOrders';
import { themedStyles, useTheme } from '../theme';

type Copy = { t: Dictionary; locale: Locale };
type TabProps = Copy & {
  count: number;
  onCart: () => void;
  onOrders: () => void;
  selected?: boolean;
};

function orderError(error: unknown, t: Dictionary) {
  return error instanceof ApiError && error.status === 401
    ? t.book.signInButton
    : errorText(error, t);
}

function checkedOrder(order: Ticket) {
  if (
    typeof order?.id !== 'string' ||
    !order.id.trim() ||
    !['new', 'accepted', 'shipped', 'delivered', 'cancelled'].includes(order.status)
  ) {
    throw new ApiError(502, 'Invalid order');
  }
  return order;
}

function canRefreshGuest(order: Ticket) {
  return !!order.statusToken && isActive(order);
}

export function useMarketOrders(signedIn: boolean, t: Dictionary) {
  const [rows, setRows] = useState<Ticket[]>([]);
  const [failure, setFailure] = useState('');
  const [loading, setLoading] = useState(signedIn);
  const active = useRef<AbortController | null>(null);
  const guests = useRef<Ticket[]>([]);
  const freshUntil = useRef(0);
  async function refresh(force = false) {
    if (active.current && !active.current.signal.aborted) return;
    if (!force && Date.now() < freshUntil.current) return;
    freshUntil.current = 0;
    if (!signedIn && !guests.current.some(canRefreshGuest)) return;
    const request = new AbortController();
    active.current = request;
    setFailure('');
    setLoading(true);
    try {
      if (signedIn) {
        const result = await withNetworkTimeout(
          marketOrders(request.signal, { ttl: orderFreshMs, force }),
        );
        result.orders.forEach(checkedOrder);
        if (!request.signal.aborted) setRows((old) => reuseOrders(old, result.orders));
        return;
      }
      const previous = guests.current;
      const results = await Promise.allSettled(
        previous.map((order) =>
          isActive(order)
            ? withNetworkTimeout(refreshGuest(order, request.signal)).then(checkedOrder)
            : order,
        ),
      );
      if (request.signal.aborted) return;
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) setFailure(orderError(failed.reason, t));
      if (!failed) freshUntil.current = Date.now() + orderFreshMs;
      guests.current = reuseOrders(
        previous,
        results.map((result, index) =>
          result.status === 'fulfilled' ? result.value : previous[index]!,
        ),
      );
      setRows(guests.current);
      void guestOrders.save(guests.current);
    } catch (e) {
      if (!request.signal.aborted) setFailure(orderError(e, t));
    } finally {
      if (!request.signal.aborted) {
        request.abort();
        setLoading(false);
      }
    }
  }
  useEffect(() => {
    freshUntil.current = 0;
    let live = true;
    if (signedIn) {
      guests.current = [];
      void guestOrders.save([]);
    } else invalidateOrders();
    setRows(guests.current);
    setLoading(signedIn);
    setFailure('');
    if (signedIn) void refresh();
    else {
      void guestOrders.load().then((saved) => {
        if (!live) return;
        // A checkout may have completed while the secure store was opening.
        const known = new Set(guests.current.map((row) => row.id));
        guests.current = [...guests.current, ...saved.filter((row) => !known.has(row.id))];
        setRows(guests.current);
        void refresh();
      });
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      live = false;
      active.current?.abort();
      sub.remove();
    };
  }, [signedIn, t]);
  function update(order: Ticket) {
    freshUntil.current = 0;
    if (signedIn) invalidateOrders();
    active.current?.abort();
    setLoading(false);
    setFailure('');
    const upsert = (old: Ticket[]) => [order, ...old.filter((o) => o.id !== order.id)];
    if (!signedIn) {
      guests.current = upsert(guests.current);
      void rememberGuestOrder(order);
    }
    setRows(upsert);
  }
  return {
    rows,
    loading,
    failure,
    refresh: signedIn || rows.some(canRefreshGuest) ? refresh : undefined,
    update,
    count: rows.filter(isActive).length,
  };
}

export function MarketTabs({ locale, count, selected = false, onCart, onOrders }: TabProps) {
  return (
    <View style={s.tabs}>
      {[marketText[locale].cart, visitCopy[locale].ordersTab + ' (' + count + ')'].map(
        (label, i) => {
          const chosen = selected === (i === 1);
          return (
            <Pressable
              key={i}
              accessibilityRole="tab"
              accessibilityState={{ selected: chosen }}
              aria-selected={chosen}
              accessibilityLabel={label}
              onPress={i ? onOrders : onCart}
              style={[s.tab, chosen && s.selected]}
            >
              <Text style={[s.center, { maxWidth: '100%' }, chosen && s.bold]}>{label}</Text>
            </Pressable>
          );
        },
      )}
    </View>
  );
}

/** The only way to the orders from the Market home. The basket opens from its bag icon. */
export function OrdersRow({
  locale,
  count,
  onPress,
}: {
  locale: Locale;
  count: number;
  onPress: () => void;
}) {
  const label = visitCopy[locale].ordersTab + ' (' + count + ')';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={s.ordersRow}
    >
      <Text style={s.ordersLabel}>{label}</Text>
      <Text aria-hidden style={s.ordersArrow}>
        ›
      </Text>
    </Pressable>
  );
}

function when(o: Ticket, locale: Locale) {
  if (!o.pickupAt) return marketWords[locale].courier;
  return formatInstant(o.pickupAt, locale, {
    timeZone: o.pickupTimezone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}
function validQuantity(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}
function summary(o: Ticket, locale: Locale) {
  const count =
    Array.isArray(o.items) && o.items.every((row) => validQuantity(row?.quantity))
      ? productCount(
          locale,
          o.items.reduce((n, row) => n + row.quantity, 0),
        )
      : '—';
  return count + ' · ' + formatPrice(o.totalGrosze, o.currency, locale);
}
function Badge({ order: o, locale, t }: Copy & { order: Ticket }) {
  const cancelled = o.status === 'cancelled';
  const waiting = o.status === 'new';
  return (
    <Text
      style={[
        s.badge,
        {
          color: cancelled ? colors.danger : waiting ? colors.warning : colors.success,
          backgroundColor: cancelled
            ? colors.dangerSurface
            : waiting
              ? colors.warningSurface
              : colors.successSurface,
        },
      ]}
    >
      {statusText(o, locale, t)}
    </Text>
  );
}

const OrderRow = memo(function OrderRow({
  order: o,
  t,
  locale,
  open,
}: Copy & { order: Ticket; open: (order: Ticket) => void }) {
  useTheme();
  const name = o.salonName ?? marketWords[locale].courier;
  const line =
    (o.pickupAt ? cartText[locale].collection + ' ' : '') +
    when(o, locale) +
    ' · ' +
    summary(o, locale);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, line, statusText(o, locale, t)].join(', ')}
      onPress={() => open(o)}
      style={s.row}
    >
      <View style={[s.initial, !isActive(o) && { backgroundColor: colors.muted }]}>
        <Text style={{ color: colors.onAccent, fontWeight: '700' }}>{Array.from(name)[0]}</Text>
      </View>
      <View style={{ flex: 1, gap: 5 }}>
        <Text style={s.bold}>{name}</Text>
        <Text style={s.muted}>{line}</Text>
        <Badge order={o} t={t} locale={locale} />
      </View>
      <Text style={s.muted}>›</Text>
    </Pressable>
  );
});

export function MarketOrders(
  props: TabProps & {
    data: ReturnType<typeof useMarketOrders>;
    open: (o: Ticket) => void;
    back: () => void;
  },
) {
  const { t, locale, data, back } = props;
  const groups = useMemo(() => {
    const active: Ticket[] = [],
      done: Ticket[] = [];
    for (const order of data.rows) (isActive(order) ? active : done).push(order);
    return [active, done];
  }, [data.rows]);
  const latestOpen = useRef(props.open);
  useLayoutEffect(() => {
    latestOpen.current = props.open;
  }, [props.open]);
  const open = useCallback((order: Ticket) => latestOpen.current(order), []);
  const w = orderWords[locale];
  return (
    <ScrollView contentContainerStyle={s.list}>
      <Button label={t.shop.backToShop} kind="link" onPress={back} />
      <Heading>{marketText[locale].title}</Heading>
      <MarketTabs {...props} selected />
      {data.failure ? (
        <ErrorText>{data.failure}</ErrorText>
      ) : data.loading ? (
        <Text style={{ color: colors.plain }} role="status">
          {t.loading}
        </Text>
      ) : !data.rows.length ? (
        <Text style={{ color: colors.plain }} role="status">
          {w.empty}
        </Text>
      ) : null}
      {groups.map((rows, index) => {
        const active = index === 0;
        return rows.length ? (
          <View key={String(active)} style={{ gap: 8 }}>
            <Text role="heading" style={s.caption}>
              {active ? w.active : w.done}
            </Text>
            {rows.map((o) => (
              <OrderRow key={o.id} order={o} t={t} locale={locale} open={open} />
            ))}
          </View>
        ) : null;
      })}
      {data.refresh && (
        <Button
          kind="secondary"
          disabled={data.loading}
          label={data.failure ? t.retry : t.visits.refresh}
          onPress={() => void data.refresh?.(true)}
        />
      )}
    </ScrollView>
  );
}

// Opened seldom, and it brings the gallery with it.
const OrderReturn = lazy(() => import('./OrderReturn').then((m) => ({ default: m.OrderReturn })));
export function OrderTicket(props: Parameters<typeof TicketForm>[0]) {
  return <TicketForm key={String(props.signedIn) + ':' + props.order.id} {...props} />;
}

function TicketForm({
  order: o,
  t,
  locale,
  onChange,
  receipt = false,
  signedIn,
  onRefresh,
  header,
}: Copy & {
  order: Ticket;
  onChange: (o: Ticket) => void;
  receipt?: boolean;
  signedIn: boolean;
  /** What stands above the order; hidden while "Anuluj lub zwróć" has its own way back. */
  header?: ReactNode;
  onRefresh?: (force?: boolean) => void;
}) {
  const w = orderWords[locale],
    cart = cartText[locale];
  const [expanded, expand] = useState(false);
  const [action, choose] = useState<'time' | 'cancel'>();
  const [time, pick] = useState('');
  const [failure, fail] = useState('');
  const [revision, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [returning, setReturning] = useState(false);
  const active = useRef<AbortController | null>(null);
  const uncertain = useRef(false);
  useEffect(() => () => active.current?.abort(), []);
  const items = Array.isArray(o.items) ? o.items.filter(Boolean) : [];
  const code = orderCode(o.id);
  const { labels, step } = orderStages(o, locale, t);
  const price = (n: number) => formatPrice(n, o.currency, locale);
  const tracking = trackingLink(o.carrier, o.trackingNumber);
  const address = o.pickupAt
    ? o.salonAddress
    : [o.street, o.postalCode, o.city].filter(Boolean).join(', ');
  const editable = isActive(o) && o.pickupAt && (signedIn || !!o.editToken);
  const openingDirections = useRef(false);
  async function openDirections() {
    if (!address || openingDirections.current) return;
    openingDirections.current = true;
    fail('');
    try {
      await Linking.openURL(
        directionsUrl(
          { name: o.salonName ?? '', addressLine: address, city: '', postalCode: '' },
          Platform.OS,
        ),
      );
    } catch {
      fail(visitCopy[locale].openLinkError);
    } finally {
      openingDirections.current = false;
    }
  }
  function setAction(next?: 'time' | 'cancel') {
    reload(0);
    choose(next);
    fail('');
    pick('');
  }
  async function submit() {
    if (!action || active.current) return;
    setBusy(true);
    fail('');
    const request = new AbortController();
    active.current = request;
    const { signal } = request;

    async function reconcile() {
      const current = signedIn
        ? (await withNetworkTimeout(marketOrders(signal))).orders.find((row) => row.id === o.id)
        : await withNetworkTimeout(refreshGuest(o, signal));
      if (signal.aborted) return true;
      if (!current || (!signedIn && !o.statusToken)) throw new TypeError('Order unavailable');
      checkedOrder(current);
      if (
        !isActive(current) ||
        (action === 'time' && current.pickupAt && Date.parse(current.pickupAt) === Date.parse(time))
      ) {
        onChange(current);
        setAction();
        uncertain.current = false;
        return true;
      }
      return false;
    }

    try {
      // A late commit can land between the first status check and the retry.
      if (uncertain.current && (await reconcile())) return;
      const write = new AbortController();
      signal.addEventListener('abort', () => write.abort(), { once: true });
      try {
        const changed = await withNetworkTimeout(
          editPickup(
            o,
            action === 'time' ? { pickupAt: time } : { status: 'cancelled' },
            write.signal,
          ),
        );
        if (signal.aborted) return;
        // editPickup merges the response into the old ticket, even for an empty body.
        if (action === 'cancel' && (changed.id !== o.id || changed.status !== 'cancelled')) {
          throw new TypeError('Unconfirmed cancellation');
        }
        uncertain.current = false;
        onChange(changed);
        setAction();
      } catch (e) {
        if (signal.aborted) return;
        if (!isNetworkError(e) && !(e instanceof SyntaxError)) throw e;
        write.abort();
        uncertain.current = true;
        if (!(await reconcile())) throw e;
      }
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof ApiError && e.code === 'INVALID_PICKUP_TIME') {
        pick('');
        reload((n) => n + 1);
      } else {
        fail(orderError(e, t));
        if (!uncertain.current && e instanceof ApiError && e.status !== 401) onRefresh?.(true);
      }
    } finally {
      if (active.current === request && !signal.aborted) {
        active.current = null;
        request.abort();
        setBusy(false);
      }
    }
  }
  if (returning)
    return (
      <Suspense fallback={<Text style={{ color: colors.plain }}>{t.loading}</Text>}>
        <OrderReturn
          order={o}
          t={t}
          locale={locale}
          onChange={onChange}
          onClose={() => setReturning(false)}
        />
      </Suspense>
    );
  return (
    <View style={{ gap: 12 }}>
      {header}
      <Card>
        <Text style={[s.caption, s.center]}>
          {o.pickupAt ? cart.pickup : marketWords[locale].courier} · {o.salonName}
        </Text>
        {o.pickupAt ? (
          <>
            <Text style={s.date}>{when(o, locale)}</Text>
            {isActive(o) && (
              <>
                {receipt ? (
                  <Text role="status" style={[s.muted, s.center]}>
                    {pickupMessage(o, locale)}
                  </Text>
                ) : (
                  <Text style={[s.muted, s.center]}>
                    {pickupWords[locale].margin} · {w.payment}
                  </Text>
                )}
                <QrView text={code} label={w.show + ' ' + code} module={5} />
                <Text selectable style={s.code}>
                  {code.slice(0, 4)} {code.slice(4)}
                </Text>
                <Text style={[s.muted, s.center]}>{w.show}</Text>
              </>
            )}
            {o.status === 'cancelled' ? (
              <Badge order={o} locale={locale} t={t} />
            ) : (
              <View
                accessible
                accessibilityLabel={statusText(o, locale, t)}
                style={{ flexDirection: 'row', gap: 5 }}
              >
                {labels.map((label, i) => (
                  <View key={label} style={{ flex: i === 1 ? 1.5 : 1, gap: 5 }}>
                    <View
                      style={{
                        height: 5,
                        borderRadius: 4,
                        backgroundColor: i <= step ? colors.ink : colors.line,
                      }}
                    />
                    <Text style={[s.center, { fontSize: 12 }, i === step ? s.bold : s.muted]}>
                      {label}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </>
        ) : (
          <>
            {receipt && (
              <Text style={{ color: colors.plain }} role="status">
                {t.shipping.done}
              </Text>
            )}
            <Badge order={o} locale={locale} t={t} />
            <Text style={s.bold}>{cart.address}</Text>
            <Text style={{ ...wrapText, color: colors.plain }}>{address}</Text>
            {o.status === 'shipped' && (
              <>
                <Text style={{ ...wrapText, color: colors.plain }}>
                  {carrierName(o.carrier, t)} {o.trackingNumber}
                </Text>
                {tracking && o.trackingNumber && (
                  <TrackingAction url={tracking} number={o.trackingNumber} t={t} />
                )}
              </>
            )}
            {!signedIn && <Text style={{ color: colors.plain }}>{t.shipping.emailStatus}</Text>}
          </>
        )}
      </Card>
      <Card>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={summary(o, locale)}
          accessibilityState={{ expanded }}
          aria-expanded={expanded}
          onPress={() => expand(!expanded)}
          style={s.summary}
        >
          <Text style={[s.bold, { flex: 1 }]}>{summary(o, locale)}</Text>
          <Text style={{ color: colors.plain }}>{expanded ? '⌃' : '⌄'}</Text>
        </Pressable>
        {expanded ? (
          <>
            {items.map((row, i) => (
              <View key={row.productId ?? i} style={s.item}>
                <View style={{ width: 48, height: 48 }}>
                  <ProductPhoto id={row.photoId ?? null} />
                </View>
                <View style={{ flex: 1 }}>
                  {!!row.brand && <Text style={s.caption}>{row.brand}</Text>}
                  <Text style={{ ...wrapText, color: colors.plain }}>{row.name || '—'}</Text>
                  <Text style={{ color: colors.plain }}>
                    {validQuantity(row.quantity) ? row.quantity : '—'} ×{' '}
                    {price(row.unitPriceGrosze)}
                  </Text>
                </View>
              </View>
            ))}
            {!o.pickupAt && (
              <Text style={{ color: colors.plain }}>
                {cart.delivery} · {price(o.shippingGrosze)}
              </Text>
            )}
            <Text style={s.bold}>
              {o.pickupAt && isActive(o) ? w.due : cart.total} · {price(o.totalGrosze)}
            </Text>
          </>
        ) : (
          items.map((row, i) => (
            <Text key={row.productId ?? i} style={s.muted}>
              {row.name || '—'} × {validQuantity(row.quantity) ? row.quantity : '—'}
            </Text>
          ))
        )}
      </Card>
      {o.pickupAt && !!address && (
        <Text style={[s.center, { color: colors.plain }]}>{address}</Text>
      )}
      {action && editable ? (
        <Card>
          {action === 'time' && o.salonSlug ? (
            <PickupPicker
              key={revision}
              expired={revision > 0}
              initialOpen
              slug={o.salonSlug}
              t={t}
              locale={locale}
              busy={busy}
              pickupAt={time}
              onChange={(v) => {
                pick(v);
                fail('');
              }}
            />
          ) : (
            <Text style={{ color: colors.plain }} role="alert">
              {w.question}
            </Text>
          )}
          {!!failure && <ErrorText>{failure}</ErrorText>}
          <Button
            disabled={busy || (action === 'time' && (!time || time === o.pickupAt))}
            label={action === 'time' ? w.save : w.confirm}
            onPress={submit}
          />
          <Button
            kind="link"
            label={t.salon.back}
            onPress={() => {
              if (active.current) uncertain.current = true;
              active.current?.abort();
              active.current = null;
              setBusy(false);
              setAction();
            }}
          />
        </Card>
      ) : (
        <View style={s.actions}>
          {o.pickupAt && !!address && <Button label={w.route} onPress={openDirections} />}
          {editable && o.salonSlug && (
            <Button kind="secondary" label={w.change} onPress={() => setAction('time')} />
          )}
          {editable && (
            <Button kind="secondary" label={w.cancel} onPress={() => setAction('cancel')} />
          )}
        </View>
      )}
      {!o.pickupAt &&
        o.status !== 'cancelled' &&
        // A link that follows the parcel never opens returns.
        (signedIn ? (
          <Button
            kind="secondary"
            label={orderReturnWords[locale].open}
            onPress={() => setReturning(true)}
          />
        ) : (
          <Text style={[s.muted, s.center]}>{orderReturnWords[locale].signIn}</Text>
        ))}
      {!!failure && !(action && editable) && <ErrorText>{failure}</ErrorText>}
      {onRefresh && (
        <Button
          kind="link"
          disabled={busy}
          label={t.visits.refresh}
          onPress={() => onRefresh(true)}
        />
      )}
    </View>
  );
}
const s = themedStyles(() => ({
  list: { padding: 16, gap: 16, paddingBottom: 50, backgroundColor: colors.background },
  ordersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: colors.background,
  },
  ordersLabel: { ...wrapText, flex: 1, fontSize: 16, fontWeight: '600', color: colors.ink },
  ordersArrow: { fontSize: 20, fontWeight: '600', color: colors.ink },
  tabs: { flexDirection: 'row', backgroundColor: colors.soft, padding: 4, borderRadius: 14 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 11, padding: 4 },
  selected: { backgroundColor: colors.segment },
  center: { ...wrapText, textAlign: 'center' },
  bold: { ...wrapText, fontWeight: '700', color: colors.ink },
  muted: { ...wrapText, color: colors.muted },
  caption: {
    ...wrapText,
    color: colors.muted,
    textTransform: 'uppercase',
    fontWeight: '600',
    fontSize: 13,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 20,
    padding: 14,
  },
  initial: {
    minWidth: 42,
    minHeight: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  badge: {
    ...wrapText,
    maxWidth: '100%',
    fontWeight: '600',
    fontSize: 13,
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    overflow: 'hidden',
  },
  date: { ...wrapText, fontWeight: '800', fontSize: 28, textAlign: 'center', color: colors.ink },
  code: {
    ...wrapText,
    letterSpacing: 3,
    color: colors.plain,
    fontSize: 23,
    fontWeight: '800',
    textAlign: 'center',
    backgroundColor: colors.background,
    padding: 8,
    borderRadius: 12,
  },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'center' },
}));
