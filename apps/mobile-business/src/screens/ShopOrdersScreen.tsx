import { clockText, plainLocale } from '../american';
import type { PaymentMethod } from '../payment';
import { changeSaleStaff, reservationAction } from '../orderSales';
import { ClientOrdersCard, OrderCard, OrderTab } from './OrderCard';
import {
  openOrderCount,
  readReservations,
  readShipping,
  shippingCache,
  validShippingOrder,
} from './orderReads';
import { simpleShopWords } from './simpleShopWords';
import {
  groupOrders,
  handable,
  orderCount,
  type ClientOrders,
  type VisitOrder,
  type WaitingOrder,
} from '../orderGroups';
import { HandoverSheet, OrderSheet, OrderDetails, SaleCredit, orderTime } from './OrderSheet';
import { pluralForm } from '../plural';
import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import { memo, useMemo, type ReactElement, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type ShopOrders,
  type ShippingOrder,
  type VisitProductSales,
} from '../api';
import { businessMenuAccess } from '../businessMenu';
import { shippingDone } from '../shipping';
import { reservations, OrdersBusy, OrderButton, ShippingOrderRow } from './ShippingOrderRow';
import { errorText } from '../errors';
import { visitMoney } from '../checkout';
import { calendarDate, DEFAULT_TIME_ZONE, todayIn, timeIn } from '../day';
import { OrderReturnsSection } from './OrderReturnsSection';
import { PickupSearch } from './PickupSearch';
import { matchPickup, isPickupCode, normalizeCode } from '../pickupCode';
import { pickupDesk, pickupWords } from '../pickupWords';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, Heading, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { taxLabel } from './taxLines';
import { invalidateVisitReservations } from './ToHandSection';
import { invalidateSaleStock } from './ProductSalesSection';

export { shippingCache };
// A verified status change discards the old tracking form, including after a lost response.
const DeliveryRow = memo(function DeliveryRow(props: Parameters<typeof ShippingOrderRow>[0]) {
  return <ShippingOrderRow key={props.order.status} {...props} />;
});

/** What the client pays at the desk: in the USA with the sales tax. */
const orderTotal = (row: ShippingOrder) => row.salesTax?.totalGrosze ?? row.totalGrosze;

// Preserve the JSX (including handlers) for unchanged rows. Confirmations,
// errors and stale reads render separately from the normal row.
function rowCache() {
  const rows = new WeakMap<object, ReactElement>();
  return (order: object, transient: boolean, render: () => ReactElement) => {
    if (transient) return render();
    let row = rows.get(order);
    if (!row) {
      row = render();
      rows.set(order, row);
    }
    return row;
  };
}

// The same for a client's card: it is kept while its orders are the same objects.
function groupCache() {
  const groups = new WeakMap<object, { rows: object[]; element: ReactElement }>();
  return (group: ClientOrders, transient: boolean, render: () => ReactElement) => {
    if (transient) return render();
    const rows = group.orders.map((order) => order.row);
    const cached = groups.get(rows[0]!);
    if (cached?.rows.length === rows.length && rows.every((row, i) => row === cached.rows[i]))
      return cached.element;
    const element = render();
    groups.set(rows[0]!, { rows, element });
    return element;
  };
}

// Without an answer, or with a server error, the change can still have been saved.
function mayHaveSaved(cause: unknown) {
  return !(cause instanceof ApiError) || cause.status < 400 || cause.status >= 500;
}

type Failure = { message: string; uncertain: boolean };

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice & { timeZone?: string };
  timeZone?: string;
  onBack: () => void;
};

export function ShopOrdersScreen(props: Props) {
  const { api, salon, t } = props;
  const [attempt, retry] = useState(0);
  const [access, setAccess] = useState<ReturnType<typeof businessMenuAccess> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (salon.role !== 'staff') return;
    const read = screenRead(() => retry((n) => n + 1));
    setAccess(null);
    setError(null);
    withNetworkTimeout(api.permissions(salon.orgId, read.signal), read.signal).then(
      ({ me }) => {
        if (!read.signal.aborted) setAccess(businessMenuAccess(salon.role, me.permissions));
      },
      (cause) => {
        if (!read.signal.aborted) setError(errorText(cause, t));
      },
    );
    return () => {
      read.abort();
    };
  }, [api, salon, attempt, t]);

  if (salon.role !== 'staff' || access?.orders)
    return (
      <Orders
        key={salon.orgId + '/' + salon.locationId}
        {...props}
        canShip={salon.role !== 'staff' || !!access?.shop}
      />
    );

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Button label={t.shop.back} kind="link" onPress={props.onBack} />
      <Heading>{t.businessMenu.orders.title}</Heading>
      {error || access ? (
        <>
          <ErrorText>{error || t.error.generic}</ErrorText>
          <Button label={t.retry} onPress={() => retry((n) => n + 1)} />
        </>
      ) : error === null ? (
        <Text style={{ color: colors.text }} role="status">
          {t.loading}
        </Text>
      ) : null}
    </ScrollView>
  );
}

function Orders({
  api,
  t,
  locale,
  salon,
  timeZone,
  onBack,
  canShip,
}: Props & { canShip: boolean }) {
  const o = t.businessMenu.orders;
  const [status, setStatus] = useState<'open' | 'done'>('open');
  const [revision, refresh] = useState(0);
  const [data, setData] = useState<ShopOrders | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const [acting, setBusy] = useState(false);
  const [selected, open] = useState<string | null>(null);
  const [notice, notify] = useState(0);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(0), 2000);
    return () => clearTimeout(timer);
  }, [notice]);
  const words = simpleShopWords[locale];
  const zone = salon.timeZone ?? timeZone;
  const pendingShipments = useRef(0);
  const [shippingBusy, setShippingBusy] = useState(false);
  const busy = acting || shippingBusy;
  const submitting = useRef(false);
  const scope = salon.orgId + '/' + salon.locationId;
  // Browser text autosizing changes the rendered back label even when fontScale stays at 1.
  const [largeText, setLargeText] = useState(false);
  const reservationRow = useMemo(rowCache, [api, salon, t, locale, data?.currency, largeText]);
  const pickupRow = useMemo(rowCache, [api, salon, t, locale]);
  const groupRow = useMemo(groupCache, [api, salon, t, locale, data?.currency]);

  useEffect(() => {
    const read = screenRead(() => refresh((n) => n + 1));
    setError(null);
    setData(null);
    readReservations(api, salon, status, read.signal).then(
      (result) => {
        if (!read.signal.aborted) setData(result);
      },
      (cause) => {
        if (!read.signal.aborted) setError(errorText(cause, t));
      },
    );
    return () => {
      read.abort();
    };
  }, [api, salon, status, revision, t]);

  const [shippingRevision, refreshShipping] = useState(0);
  const [shipping, setShipping] = useState<ShippingOrder[] | null>(null);
  const [shippingError, setShippingError] = useState<string | null>(null);
  const [reading, setReading] = useState(true);
  const pending = useRef<{ id: string; status: ShippingOrder['status'] } | null>(null);
  const reloadShipping = useMemo(
    () => () => {
      shippingCache.clear(salon);
      setReading(true);
      refreshShipping((n) => n + 1);
    },
    [salon],
  );
  useEffect(() => {
    const read = screenRead(reloadShipping);
    setReading(true);
    setShippingError(null);
    const load = async () => (canShip ? readShipping(api, salon, read.signal) : []);
    load().then(
      (rows) => {
        if (read.signal.aborted) return;
        setShipping(rows);
        setReading(false);
        // A dropped response can hide a successful handover. Verify the same order before retrying.
        const action = pending.current;
        pending.current = null;
        if (action && rows.some((row) => row.id === action.id && row.status === action.status)) {
          setActionError((prev) => (prev?.id === action.id ? null : prev));
          if (action.status === 'delivered') notify((n) => n + 1);
          if (action.status !== 'accepted')
            setCode((prev) =>
              normalizeCode(prev) === action.id.slice(0, 8).toUpperCase() ? '' : prev,
            );
        }
      },
      (cause) => {
        if (!read.signal.aborted) {
          setReading(false);
          setShippingError(errorText(cause, t));
        }
      },
    );
    return () => {
      read.abort();
    };
  }, [api, salon, t, shippingRevision, canShip, reloadShipping]);
  const [code, setCode] = useState('');
  const query = status === 'open' ? code.trim().toLowerCase() : '';
  const searching = !!query;
  const stale = reading || shippingError !== null;
  // A cancelled pickup disappears from the open list, including its inline error.
  // Exact code searches already report the verified status in PickupSearch.
  const cancelledPickup =
    actionError && !stale && status === 'open' && !isPickupCode(code)
      ? shipping?.find(
          (row) => row.id === actionError.id && row.pickupAt && row.status === 'cancelled',
        )
      : undefined;
  const match = matchPickup(shipping ?? [], code);
  const visibleShipping = (shipping ?? [])
    .filter((order) => {
      if (shippingDone(order) !== (status === 'done')) return false;
      return (
        !query || (isPickupCode(code) ? order === match : order.name.toLowerCase().includes(query))
      );
    })
    .sort((a, b) => (a.pickupAt ?? '~').localeCompare(b.pickupAt ?? '~'));
  const visibleVisits = (data?.orders ?? []).filter(
    (row) =>
      !query ||
      (!isPickupCode(code) && (row.clientName ?? t.day.walkIn).toLowerCase().includes(query)),
  );
  const today = todayIn(zone);
  const waiting: WaitingOrder[] =
    status === 'open'
      ? [
          ...visibleVisits.map((row) => ({
            kind: 'visit' as const,
            id: row.id,
            row,
            date: row.visitDate ?? '',
            time: row.visitTime ?? '',
            currency: data?.currency ?? salon.currency,
          })),
          ...visibleShipping
            .filter((row) => row.pickupAt)
            .map((row) => {
              const pickupZone = row.pickupTimezone ?? zone ?? DEFAULT_TIME_ZONE;
              return {
                kind: 'pickup' as const,
                id: row.id,
                row,
                date: todayIn(pickupZone, new Date(row.pickupAt!)),
                time: timeIn(row.pickupAt!, pickupZone),
                currency: row.currency,
              };
            }),
        ]
      : [];
  const sections = groupOrders(waiting, today);
  const deliveries = visibleShipping.filter((row) => status === 'open' && !row.pickupAt);
  const openCount =
    data?.openCount ??
    (status === 'open' ? data?.orders.length : reservations.open.peek(salon, scope)?.openCount);
  const count =
    openCount !== undefined && shipping
      ? openOrderCount({ openCount, orders: [], currency: '' }, shipping)
      : undefined;
  const visit = visibleVisits.find((row) => row.id === selected);
  const shop = visibleShipping.find((row) => row.id === selected);
  const together = [...sections.today, ...sections.earlier, ...sections.later].find(
    (group) => group.key === selected,
  );
  const close = () => open(null);

  const shipment = useMemo(
    () => ({
      onBusyChange: (pending: boolean) => {
        pendingShipments.current += pending ? 1 : -1;
        setShippingBusy(pendingShipments.current > 0);
      },
      onVerify: () => {
        invalidateSaleStock(salon, true);
        reloadShipping();
      },
      onChanged: (updated: ShippingOrder) => {
        if (shippingDone(updated)) open(null);
        if (updated.status === 'delivered') notify((n) => n + 1);
        const replace = (rows: ShippingOrder[]) =>
          rows.map((row) => (row.id === updated.id ? updated : row));
        const cached = shippingCache.peek(salon, scope);
        if (cached) shippingCache.set(salon, replace(cached), scope);
        setShipping((rows) => (rows ? replace(rows) : null));
        if (updated.status === 'delivered' || updated.status === 'cancelled')
          invalidateSaleStock(salon, updated.status === 'delivered');
      },
    }),
    [salon, scope, reloadShipping],
  );

  async function collect(
    order: ShippingOrder,
    status: 'accepted' | 'delivered' | 'cancelled',
    method?: PaymentMethod,
  ) {
    if (submitting.current || pendingShipments.current > 0 || stale) return;
    submitting.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const failed = await tryPickup(order, status, method);
      if (!failed && status !== 'accepted') setCode('');
      if (failed) setActionError({ id: order.id, message: failed.message });
    } finally {
      close();
      submitting.current = false;
      setBusy(false);
    }
  }

  /** Returns what went wrong; nothing when the server confirmed the new status. */
  async function tryPickup(
    order: ShippingOrder,
    status: 'accepted' | 'delivered' | 'cancelled',
    pickupPaymentMethod?: PaymentMethod,
  ): Promise<Failure | null> {
    try {
      const updated = await api.updateShippingOrder(
        salon.orgId,
        salon.locationId,
        order.id,
        status === 'delivered'
          ? {
              status,
              pickupPaymentMethod,
              // The server refuses another sum than the one on the screen.
              ...(order.salesTax ? { totalGrosze: order.salesTax.totalGrosze } : {}),
            }
          : { status },
      );
      // A partial reply cannot replace the pickup or confirm a handover.
      if (
        !validShippingOrder(updated) ||
        updated.id !== order.id ||
        updated.status !== status ||
        !updated.pickupAt ||
        updated.items.length !== order.items.length
      )
        throw new Error('Invalid pickup response');
      shipment.onChanged(updated);
      return null;
    } catch (cause) {
      invalidateSaleStock(salon, status === 'delivered');
      pending.current = { id: order.id, status };
      reloadShipping();
      return failure(cause);
    }
  }

  function failure(cause: unknown): Failure {
    return {
      message:
        cause instanceof ApiError && cause.code === 'OUT_OF_STOCK'
          ? t.products.outOfStock
          : errorText(cause, t) || t.error.network,
      uncertain: mayHaveSaved(cause),
    };
  }

  async function act(
    order: ShopOrders['orders'][number],
    action: 'hand-over' | 'cancel',
    saleStaffId?: string | null,
  ) {
    if (submitting.current || pendingShipments.current > 0) return;
    submitting.current = true;
    setBusy(true);
    setActionError(null);
    let failed: Failure | null = null;
    try {
      failed = await tryReservation(order, action, saleStaffId);
      if (failed) setActionError({ id: order.id, message: failed.message });
    } finally {
      close();
      if (!failed) {
        setCode('');
        if (action === 'hand-over') notify((n) => n + 1);
      }
      settleReservations(failed ? [] : [order.id], !!failed, action === 'hand-over');
      submitting.current = false;
      setBusy(false);
    }
  }

  async function tryReservation(
    order: VisitOrder,
    action: 'hand-over' | 'cancel',
    saleStaffId?: string | null,
  ): Promise<Failure | null> {
    try {
      await reservationAction(api, salon, order.appointmentId, order.id, action, saleStaffId);
      return null;
    } catch (cause) {
      // A lost response can follow a committed sale or cancellation. Check that exact row
      // before offering the action again.
      if (mayHaveSaved(cause)) {
        const check = new AbortController();
        const visit = await withNetworkTimeout(
          api.visitReservations(salon.orgId, salon.locationId, order.appointmentId, check.signal),
          check.signal,
        )
          .catch(() => null)
          .finally(() => check.abort());
        const expected = action === 'hand-over' ? 'handed' : 'cancelled';
        if (
          Array.isArray(visit?.reservations) &&
          visit.reservations.some((row) => row?.id === order.id && row.status === expected)
        )
          return null;
      }
      return failure(cause);
    }
  }

  /** Take the confirmed orders off the list; after a failure read it again. */
  function settleReservations(ids: string[], failed: boolean, sold: boolean) {
    invalidateVisitReservations(salon);
    const cached = reservations.open.peek(salon, scope);
    invalidateSaleStock(salon, sold);
    if (failed) {
      // Reconcile uncertain or rejected writes with the server.
      reservations.open.clear(salon);
      setData(null);
      refresh((n) => n + 1);
      return;
    }
    const remove = (list: ShopOrders) => ({
      ...list,
      openCount: Math.max(0, list.openCount - ids.length),
      orders: list.orders.filter((row) => !ids.includes(row.id)),
    });
    if (cached) reservations.open.set(salon, remove(cached), scope);
    setData((list) => (list ? remove(list) : null));
  }

  /** "Wydaj" on a card of one client: every order that is ready, one after another. */
  async function handAll(ready: WaitingOrder[], method?: PaymentMethod) {
    if (submitting.current || pendingShipments.current > 0) return;
    if (stale && ready.some((order) => order.kind === 'pickup')) return;
    submitting.current = true;
    setBusy(true);
    setActionError(null);
    const handed: string[] = [];
    const visits: string[] = [];
    let first: { order: WaitingOrder; failed: Failure } | null = null;
    let visitFailed = false;
    try {
      for (const order of ready) {
        const failed =
          order.kind === 'visit'
            ? await tryReservation(order.row, 'hand-over')
            : await tryPickup(order.row, 'delivered', method);
        if (!failed) {
          handed.push(order.id);
          if (order.kind === 'visit') visits.push(order.id);
          continue;
        }
        first ??= { order, failed };
        if (order.kind === 'visit') visitFailed = true;
        // Without a connection the rest would only wait for the same answer.
        if (failed.uncertain) break;
      }
      if (first) {
        const missed = ready.filter((order) => !handed.includes(order.id));
        setActionError({
          id: first.order.id,
          message: fill(words.partial, {
            done: String(handed.length),
            all: String(ready.length),
            names: missed.map(orderName).join(', '),
            reason: first.failed.message,
          }),
        });
      } else {
        setCode('');
      }
      if (handed.length) notify((n) => n + 1);
    } finally {
      close();
      if (visits.length || visitFailed) settleReservations(visits, visitFailed, true);
      submitting.current = false;
      setBusy(false);
    }
  }

  async function changeStaff(row: VisitOrder, id: string | null) {
    if (!row.saleId || salon.role !== 'owner' || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setActionError(null);
    const show = (result: VisitProductSales) => {
      const sale = result.sales.find((s) => s.id === row.saleId);
      if (!sale) throw new Error('Missing sale');
      const updated = {
        ...row,
        saleStaffId: sale.saleStaffId,
        saleStaffName: sale.saleStaffName,
        earnsProductCommission: sale.earnsProductCommission,
      };
      setData(
        (current) =>
          current && {
            ...current,
            orders: current.orders.map((r) => (r.id === row.id ? updated : r)),
          },
      );
      return sale.saleStaffId;
    };
    try {
      show(await changeSaleStaff(api, salon, row.appointmentId, row.saleId, id));
    } catch (cause) {
      // Show what the server has, without closing the open window.
      if (mayHaveSaved(cause)) {
        const saved = await withNetworkTimeout(
          api.productSales(salon.orgId, salon.locationId, row.appointmentId),
        )
          .then(show)
          .catch(() => undefined);
        if (saved === id) return;
      }
      setActionError({ id: row.id, message: errorText(cause, t) || t.error.network });
    } finally {
      invalidateVisitReservations(salon);
      invalidateSaleStock(salon, true);
      submitting.current = false;
      setBusy(false);
    }
  }

  const done = status === 'done';
  const number = (row: ShippingOrder) => '#' + row.id.slice(0, 8).toUpperCase();
  const pickupTime = (row: ShippingOrder, short = false) => {
    if (!row.pickupAt) return '';
    const pickupZone = row.pickupTimezone ?? zone ?? DEFAULT_TIME_ZONE;
    return orderTime(
      t,
      locale,
      todayIn(pickupZone, new Date(row.pickupAt)),
      timeIn(row.pickupAt, pickupZone),
      pickupZone,
      short,
    );
  };
  const visitTime = (row: VisitOrder, short = false) =>
    orderTime(t, locale, row.visitDate, row.visitTime, zone, short);
  const visitAmount = (row: VisitOrder) =>
    visitMoney(row.totalGrosze, data?.currency ?? salon.currency, locale, true);
  const shopAmount = (row: ShippingOrder) =>
    visitMoney(orderTotal(row), row.currency, locale, true);
  const orderItems = (order: WaitingOrder) =>
    (order.kind === 'visit' ? [order.row] : order.row.items).map((item) => ({
      name: item.name + (item.quantity > 1 ? ' × ' + item.quantity : ''),
      photoId: item.photoId,
    }));
  const orderName = (order: WaitingOrder) =>
    orderItems(order)
      .map((item) => item.name)
      .join(', ');
  const orderAmount = (order: WaitingOrder) =>
    order.kind === 'visit' ? visitAmount(order.row) : shopAmount(order.row);
  const clientName = (order: WaitingOrder) =>
    order.kind === 'visit' ? (order.row.clientName ?? t.day.walkIn) : order.row.name;
  const specialist = (name: string | null | undefined) => {
    if (!name) return '';
    const text = fill(o.specialist, { name });
    return text.charAt(0).toLocaleLowerCase(locale) + text.slice(1);
  };
  /** "11:40 · мастер Ilian", and for an earlier day "25.12 · мастер Alexandr". */
  const orderDetail = (order: WaitingOrder) =>
    [
      !order.date || order.date >= today
        ? orderTime(t, locale, order.date, order.time, zone, true)
        : calendarDate(order.date, locale),
      order.kind === 'pickup'
        ? number(order.row)
        : // Whoever gets the sale: it can be another specialist than the one of the visit.
          specialist(order.row.saleStaffName ?? order.row.staffName),
    ]
      .filter(Boolean)
      .join(' · ');
  const notReady = (order: WaitingOrder) =>
    order.kind === 'visit' && order.row.visitStatus !== 'completed' ? o.afterVisit : o.reserved;

  function visitCard(row: VisitOrder) {
    return reservationRow(row, false, () => {
      const client = row.clientName ?? t.day.walkIn;
      const product = row.name + (row.quantity > 1 ? ' × ' + row.quantity : '');
      const name = row.saleStaffName ?? (row.saleStaffId === null ? null : row.staffName);
      const detail = [
        name ? fill(o.specialist, { name }) : o.withoutStaff,
        visitTime(row, true),
        visitAmount(row),
      ];
      return (
        <View
          key={row.id}
          role="group"
          accessibilityLabel={[
            row.name,
            client,
            row.visitDate,
            row.visitTime && clockText(row.visitTime),
          ].join(' · ')}
        >
          <OrderCard
            api={api}
            label={[o[row.status], client, product, ...detail].filter(Boolean).join(' · ')}
            client={client}
            product={product}
            detail={visitAmount(row)}
            finished={o[row.status]}
            success={row.status === 'handed'}
            onPress={() => open(row.id)}
          />
        </View>
      );
    });
  }
  function shopCard(row: ShippingOrder) {
    return pickupRow(row, stale || actionError?.id === row.id, () => {
      const pickup = !!row.pickupAt;
      const action =
        row.status === 'new'
          ? t.shipping.accept
          : row.status === 'accepted'
            ? t.shipping.ship
            : t.shipping.deliver;
      const n = row.items.reduce((sum, item) => sum + item.quantity, 0);
      const form = pluralForm(locale, n);
      const product =
        row.items.length === 1
          ? row.items[0]!.name + (n > 1 ? ' × ' + n : '')
          : n + ' ' + o[form === 'other' ? 'many' : form];
      const detail = pickup ? pickupTime(row, true) : t.shipping.title;
      const finished =
        row.status === 'cancelled' ? o.cancelled : pickup ? o.handed : t.shipping.delivered;
      return (
        <View
          key={row.id}
          role="group"
          accessibilityLabel={row.name + ' · ' + (pickup ? number(row) : t.shipping.title)}
        >
          <OrderCard
            api={api}
            client={row.name}
            product={product}
            items={row.items.map((item) => ({
              name: item.name + (item.quantity > 1 ? ' × ' + item.quantity : ''),
              photoId: item.photoId,
            }))}
            detail={done ? shopAmount(row) : number(row)}
            amount={shopAmount(row)}
            label={[
              done ? finished : action,
              number(row),
              row.name,
              product,
              detail,
              shopAmount(row),
            ].join(' · ')}
            disabled={stale}
            action={action}
            finished={done ? finished : undefined}
            success={row.status === 'delivered'}
            onPress={() => open(row.id)}
          />
          {!reading && actionError?.id === row.id && <ErrorText>{actionError.message}</ErrorText>}
        </View>
      );
    });
  }
  /** Everything one client ordered: a single order opens at once, several have a common button. */
  function clientCard(group: ClientOrders) {
    const { orders } = group;
    const order = orders[0]!;
    const pickups = orders.some((row) => row.kind === 'pickup');
    const failed = orders.find((row) => row.id === actionError?.id);
    const off = pickups && stale;
    return groupRow(group, off || !!failed, () => {
      const client = clientName(order);
      const message = failed && !(reading && failed.kind === 'pickup') && (
        <ErrorText>{actionError!.message}</ErrorText>
      );
      if (orders.length === 1)
        return (
          <View
            key={group.key}
            role="group"
            accessibilityLabel={
              order.kind === 'visit'
                ? [order.row.name, client, order.date, clockText(order.time)].join(' · ')
                : client + ' · ' + number(order.row)
            }
          >
            <OrderCard
              api={api}
              client={client}
              product={orderName(order)}
              items={orderItems(order)}
              detail={orderDetail(order)}
              amount={orderAmount(order)}
              label={[
                handable(order) ? words.hand : notReady(order),
                client,
                orderName(order),
                orderDetail(order),
                orderAmount(order),
              ].join(' · ')}
              disabled={off}
              action={handable(order) ? words.hand : undefined}
              onPress={() => open(order.id)}
            >
              <Text style={{ maxWidth: '100%', color: colors.muted, fontSize: 14 }}>
                {notReady(order)}
              </Text>
            </OrderCard>
            {message}
          </View>
        );
      const ready = orders.filter(handable);
      const waits = orders.filter((row) => !handable(row));
      const count = fill(words.several, { n: String(orders.length) });
      return (
        <View key={group.key} role="group" accessibilityLabel={client + ' · ' + count}>
          <ClientOrdersCard
            api={api}
            client={client}
            detail={orderDetail(order)}
            amount={total(orders)}
            count={count}
            items={orders.flatMap(orderItems)}
            action={ready.length ? words.hand : undefined}
            actionLabel={[words.hand, client, total(ready)].join(' · ')}
            disabled={off}
            onAction={() => open(group.key)}
            note={
              waits.length
                ? waits.map((row) => orderName(row) + ' — ' + notReady(row)).join('\n')
                : undefined
            }
            orders={orders.map((row) => ({
              id: row.id,
              text: orderName(row) + ' · ' + orderDetail(row),
              amount: orderAmount(row),
              onPress: () => open(row.id),
            }))}
          />
          {message}
        </View>
      );
    });
  }
  const total = (orders: WaitingOrder[]) =>
    visitMoney(
      orders.reduce(
        (sum, order) =>
          sum + (order.kind === 'visit' ? order.row.totalGrosze : orderTotal(order.row)),
        0,
      ),
      orders[0]?.currency ?? salon.currency,
      locale,
      true,
    );
  function history() {
    const entries = [
      ...visibleVisits.map((row) => ({ at: row.updatedAt, card: visitCard(row) })),
      ...visibleShipping.map((row) => ({
        at: row.deliveredAt ?? row.cancelledAt ?? row.createdAt,
        card: shopCard(row),
      })),
    ];
    const groups = new Map<string, ReactElement[]>();
    for (const entry of entries.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))) {
      const date = entry.at ? todayIn(zone, new Date(entry.at)) : today;
      const rows = groups.get(date) ?? [];
      rows.push(entry.card);
      groups.set(date, rows);
    }
    const format = new Intl.DateTimeFormat(plainLocale(locale), {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    return [...groups].map(([date, rows]) => (
      <View key={date} style={{ gap: 8 }}>
        <Text
          accessibilityRole="header"
          style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}
        >
          {date === today ? t.day.today : format.format(new Date(date))}
        </Text>
        <View style={{ backgroundColor: colors.card, borderRadius: 16, overflow: 'hidden' }}>
          {rows}
        </View>
      </View>
    ));
  }
  function section(title: string, cards: ReactElement[]) {
    return cards.length ? (
      <>
        <Text
          accessibilityRole="header"
          style={{ marginTop: 6, fontWeight: '700', fontSize: 15, color: colors.muted }}
        >
          {title}
        </Text>
        {cards}
      </>
    ) : null;
  }
  return (
    <OrdersBusy.Provider value={busy}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={{ padding: 16, gap: 10 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.shop.back}
          onPress={onBack}
          style={{ justifyContent: 'center', alignSelf: 'flex-start', maxWidth: '100%' }}
        >
          <Text
            onLayout={({ nativeEvent }) => setLargeText(nativeEvent.layout.height >= 28)}
            style={{ fontWeight: '700', fontSize: 15, color: colors.ink }}
          >
            {canShip ? '‹ ' + t.shop.title : t.shop.back}
          </Text>
        </Pressable>
        <Heading>{words.hand + (count === undefined ? '' : ' · ' + count)}</Heading>
        <View
          style={{
            flexDirection: 'row',
            padding: 4,
            borderRadius: 16,
            backgroundColor: colors.soft,
          }}
        >
          {(['open', 'done'] as const).map((mode) => (
            <OrderTab
              key={mode}
              label={mode === 'open' ? words.waiting : words.given}
              selected={mode === status}
              disabled={busy}
              onPress={() => {
                setActionError(null);
                close();
                setCode('');
                notify(0);
                if (status !== mode) setData(null);
                setStatus(mode);
              }}
            />
          ))}
        </View>
        {!done && (
          <PickupSearch
            locale={locale}
            value={code}
            orders={stale ? null : shipping}
            disabled={busy}
            close={t.shipping.back}
            canScan={canShip}
            hasMatches={
              !!cancelledPickup ||
              (!data && !isPickupCode(code)) ||
              !!visibleVisits.length ||
              !!visibleShipping.length
            }
            change={(value) => {
              close();
              setActionError(null);
              if (canShip && isPickupCode(value) && normalizeCode(value) !== normalizeCode(code))
                reloadShipping();
              setCode(value);
            }}
          />
        )}
        {cancelledPickup && <ErrorText>{number(cancelledPickup) + ' · ' + o.cancelled}</ErrorText>}
        {notice > 0 && (
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: colors.success, fontWeight: '700' }}
          >
            {o.success}
          </Text>
        )}
        {shippingError && (
          <>
            <ErrorText>{t.shipping.title + ' · ' + shippingError}</ErrorText>
            <Button kind="link" label={t.retry} onPress={reloadShipping} />
          </>
        )}
        {error && (
          <>
            <ErrorText>{error}</ErrorText>
            <Button label={t.day.refresh} onPress={() => refresh((n) => n + 1)} />
          </>
        )}
        {((error === null && !data) ||
          (reading && !visibleVisits.length && !visibleShipping.length)) && (
          <Text style={{ color: colors.text }} role="status">
            {t.loading}
          </Text>
        )}
        {!searching &&
          data &&
          !data.orders.length &&
          shipping &&
          !stale &&
          !visibleShipping.length && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text
                style={{ color: colors.text, flex: 1 }}
                role="status"
                accessibilityLiveRegion="polite"
              >
                {done ? o.emptyDone : o.emptyOpen}
              </Text>
              <Button
                kind="secondary"
                label="↻"
                a11yLabel={t.day.refresh}
                onPress={() => {
                  reservations[status].clear(salon);
                  refresh((n) => n + 1);
                  reloadShipping();
                }}
              />
            </View>
          )}
        {canShip && !searching && (
          <OrderReturnsSection
            api={api}
            salon={salon}
            t={t}
            locale={locale}
            open={!done}
            orders={shipping}
          />
        )}
        {done ? (
          history()
        ) : (
          <>
            {section(t.day.today, sections.today.map(clientCard))}
            {section(words.courier, deliveries.map(shopCard))}
            {section(
              words.earlier + ' · ' + orderCount(sections.earlier),
              sections.earlier.map(clientCard),
            )}
            {section(words.later, sections.later.map(clientCard))}
          </>
        )}
      </ScrollView>
      {together && (
        <HandoverSheet
          key={together.key}
          api={api}
          t={t}
          salon={salon}
          busy={busy || (stale && together.orders.some((order) => order.kind === 'pickup'))}
          items={together.orders
            .filter(handable)
            .flatMap((order) => (order.kind === 'visit' ? [order.row] : order.row.items))}
          client={clientName(together.orders[0]!)}
          when={orderDetail(together.orders[0]!)}
          amount={total(together.orders.filter(handable))}
          onClose={close}
          collectPayment={together.orders.some(
            (order) => order.kind === 'pickup' && handable(order),
          )}
          onHand={(_, method) => void handAll(together.orders.filter(handable), method)}
        >
          <Text style={{ color: colors.muted }}>
            {[
              together.orders.some((order) => order.kind === 'visit' && handable(order)) &&
                o.visitPayment,
              together.orders.some((order) => order.kind === 'pickup') && o.shopPayment,
            ]
              .filter(Boolean)
              .join(' ')}
          </Text>
        </HandoverSheet>
      )}
      {visit &&
        (done ? (
          <SaleCredit
            title={o[visit.status]}
            onClose={close}
            api={api}
            salon={salon}
            t={t}
            credit={visit.status === 'handed' && visit.saleId ? visit : {}}
            visitStaffId={visit.staffId}
            busy={busy}
            onSelect={(id) => void changeStaff(visit, id)}
          >
            <OrderDetails
              api={api}
              t={t}
              items={[visit]}
              client={visit.clientName ?? t.day.walkIn}
              when={visitTime(visit)}
              amount={visitAmount(visit)}
            />
            {actionError?.id === visit.id && <ErrorText>{actionError.message}</ErrorText>}
          </SaleCredit>
        ) : (
          <HandoverSheet
            key={visit.id}
            api={api}
            t={t}
            salon={salon}
            busy={busy}
            credit={visit}
            items={[visit]}
            client={visit.clientName ?? t.day.walkIn}
            when={visitTime(visit)}
            amount={visitAmount(visit)}
            visitName={visit.staffName}
            visitStaffId={visit.staffId}
            onClose={close}
            onHand={visit.canHandOver ? (id) => void act(visit, 'hand-over', id) : undefined}
            onCancel={visit.canCancel ? () => void act(visit, 'cancel') : undefined}
          >
            {!visit.canHandOver && (
              <Text style={{ color: colors.text }}>
                {visit.visitStatus === 'completed' ? o.reserved : t.products.toHandAfterCame}
              </Text>
            )}
          </HandoverSheet>
        ))}
      {shop &&
        (shop.pickupAt && !done ? (
          <HandoverSheet
            key={shop.id}
            api={api}
            t={t}
            salon={salon}
            busy={busy || stale}
            items={shop.items}
            client={shop.name}
            when={`${pickupTime(shop)} (±15 ${t.touch.minuteUnit})`}
            amount={shopAmount(shop)}
            onClose={close}
            collectPayment
            onHand={(_, method) => void collect(shop, 'delivered', method)}
            onCancel={() => void collect(shop, 'cancelled')}
          >
            <Text style={{ color: colors.text }}>
              {[number(shop), shop.email].filter(Boolean).join(' · ')}
            </Text>
            <Text style={{ color: colors.muted }}>
              {pickupWords[locale].payment}. {o.shopPayment}
            </Text>
            {shop.salesTax?.taxGrosze ? (
              <Text style={{ color: colors.muted }}>
                {taxLabel(shop.salesTax.percent, locale)}:{' '}
                {visitMoney(shop.salesTax.taxGrosze, shop.currency, locale)}
              </Text>
            ) : null}
            {shop.status === 'new' ? (
              <OrderButton
                kind="secondary"
                disabled={stale}
                label={pickupDesk[locale].ready}
                a11yLabel={pickupDesk[locale].ready + ' · ' + number(shop)}
                onPress={() => void collect(shop, 'accepted')}
              />
            ) : (
              <Text style={{ color: colors.text }} role="status">
                {pickupDesk[locale].ready}
              </Text>
            )}
          </HandoverSheet>
        ) : (
          <OrderSheet
            title={shop.pickupAt ? pickupWords[locale].label : t.shipping.title}
            busy={busy}
            back={t.shipping.back}
            onClose={close}
          >
            {shop.pickupAt ? (
              <>
                <OrderDetails
                  api={api}
                  items={shop.items}
                  client={shop.name}
                  amount={shopAmount(shop)}
                  t={t}
                  when={pickupTime(shop)}
                  pickup
                />
                <Text style={{ color: colors.text }}>
                  {[number(shop), shop.email].filter(Boolean).join(' · ')}
                </Text>
                <Text style={{ color: colors.text }}>
                  {shop.status === 'delivered'
                    ? t.visit.paymentMethods[shop.pickupPaymentMethod ?? 'other']
                    : pickupWords[locale].payment}
                </Text>
              </>
            ) : (
              <DeliveryRow
                largeText={largeText}
                disabled={stale}
                {...shipment}
                api={api}
                salon={salon}
                t={t}
                locale={locale}
                order={shop}
              />
            )}
          </OrderSheet>
        ))}
    </OrdersBusy.Provider>
  );
}
