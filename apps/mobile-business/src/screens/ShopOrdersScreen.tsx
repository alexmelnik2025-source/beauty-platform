import { changeSaleStaff, reservationAction } from '../orderSales';
import { OrderCard, OrderTab } from './OrderCard';
import { HandoverSheet, OrderSheet, OrderDetails, SaleCredit, orderTime } from './OrderSheet';
import { pluralForm } from '../plural';
import { screenRead } from '../network';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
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
import { DEFAULT_TIME_ZONE, formatPrice, todayIn, timeIn } from '../day';
import { PickupSearch } from './PickupSearch';
import { matchPickup, isPickupCode, normalizeCode } from '../pickupCode';
import { pickupDesk, pickupWords } from '../pickupWords';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, Heading, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { invalidateVisitReservations } from './ToHandSection';
import { invalidateSaleStock } from './ProductSalesSection';

export const shippingCache = new SalonReadCache<ShippingOrder[]>();
// A verified status change discards the old tracking form, including after a lost response.
const DeliveryRow = memo(function DeliveryRow(props: Parameters<typeof ShippingOrderRow>[0]) {
  return <ShippingOrderRow key={props.order.status} {...props} />;
});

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

// Without an answer, or with a server error, the change can still have been saved.
function mayHaveSaved(cause: unknown) {
  return !(cause instanceof ApiError) || cause.status < 400 || cause.status >= 500;
}

function validDate(value: unknown) {
  return value == null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
}

function validCurrency(value: unknown) {
  return typeof value === 'string' && /^[a-z]{3}$/i.test(value);
}

function validShippingOrder(row: ShippingOrder) {
  return (
    typeof row?.id === 'string' &&
    !!row.id.trim() &&
    typeof row.name === 'string' &&
    ['new', 'accepted', 'shipped', 'delivered', 'cancelled'].includes(row.status) &&
    validCurrency(row.currency) &&
    Number.isFinite(row.totalGrosze) &&
    Array.isArray(row.items) &&
    row.items.every(
      (item) =>
        typeof item?.name === 'string' && Number.isSafeInteger(item.quantity) && item.quantity > 0,
    ) &&
    [row.pickupAt, row.createdAt, row.deliveredAt, row.cancelledAt].every(validDate)
  );
}

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice & { timeZone?: string };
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
        <Text role="status">{t.loading}</Text>
      ) : null}
    </ScrollView>
  );
}

function Orders({ api, t, locale, salon, onBack, canShip }: Props & { canShip: boolean }) {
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
  const zone = salon.timeZone;
  const pendingShipments = useRef(0);
  const [shippingBusy, setShippingBusy] = useState(false);
  const busy = acting || shippingBusy;
  const submitting = useRef(false);
  const scope = salon.orgId + '/' + salon.locationId;
  // Browser text autosizing changes the rendered back label even when fontScale stays at 1.
  const [largeText, setLargeText] = useState(false);
  const reservationRow = useMemo(rowCache, [api, salon, t, locale, data?.currency, largeText]);
  const pickupRow = useMemo(rowCache, [api, salon, t, locale]);

  useEffect(() => {
    const read = screenRead(() => refresh((n) => n + 1));
    setError(null);
    setData(null);
    reservations[status]
      .read(
        salon,
        async () => {
          const result = await api.shopOrders(salon.orgId, salon.locationId, status, read.signal);
          if (
            !Array.isArray(result?.orders) ||
            !validCurrency(result.currency ?? salon.currency) ||
            result.orders.some(
              (row) =>
                typeof row?.id !== 'string' ||
                !row.id.trim() ||
                ((row.canHandOver || row.canCancel || row.saleId) &&
                  (typeof row.appointmentId !== 'string' || !row.appointmentId.trim())) ||
                (row.clientName != null && typeof row.clientName !== 'string') ||
                !Number.isFinite(row.totalGrosze) ||
                !validDate(row.visitDate) ||
                !validDate(row.updatedAt),
            )
          )
            throw new Error('Invalid visit orders');
          return result;
        },
        scope,
        read.signal,
      )
      .then(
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
  }, [api, salon, status, revision, t, scope]);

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
    async function load() {
      if (!canShip) return [];
      return shippingCache.read(
        salon,
        async () => {
          const { orders } = await api.shippingOrders(salon.orgId, salon.locationId, read.signal);
          if (!Array.isArray(orders) || !orders.every(validShippingOrder))
            throw new Error('Invalid shipping orders');
          return orders;
        },
        scope,
        read.signal,
      );
    }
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
  }, [api, salon, t, shippingRevision, canShip, scope, reloadShipping]);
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
  const openCount =
    data?.openCount ??
    (status === 'open' ? data?.orders.length : reservations.open.peek(salon, scope)?.openCount);
  const count =
    openCount !== undefined && shipping
      ? openCount + shipping.filter((row) => !shippingDone(row)).length
      : undefined;
  const visit = visibleVisits.find((row) => row.id === selected);
  const shop = visibleShipping.find((row) => row.id === selected);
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

  async function collect(order: ShippingOrder, status: 'accepted' | 'delivered' | 'cancelled') {
    if (submitting.current || pendingShipments.current > 0 || stale) return;
    submitting.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const updated = await api.updateShippingOrder(salon.orgId, salon.locationId, order.id, {
        status,
      });
      // A partial reply cannot replace the pickup or confirm a handover.
      if (
        !validShippingOrder(updated) ||
        updated.id !== order.id ||
        updated.status !== status ||
        !updated.pickupAt ||
        (order.items.length && !updated.items.length)
      )
        throw new Error('Invalid pickup response');
      if (status !== 'accepted') setCode('');
      shipment.onChanged(updated);
    } catch (cause) {
      setActionError({
        id: order.id,
        message:
          cause instanceof ApiError && cause.code === 'OUT_OF_STOCK'
            ? t.products.outOfStock
            : errorText(cause, t) || t.error.network,
      });
      invalidateSaleStock(salon, status === 'delivered');
      pending.current = { id: order.id, status };
      reloadShipping();
    } finally {
      close();
      submitting.current = false;
      setBusy(false);
    }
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
    let confirmed = false;
    try {
      await reservationAction(api, salon, order.appointmentId, order.id, action, saleStaffId);
      confirmed = true;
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
        ) {
          confirmed = true;
          return;
        }
      }
      const message =
        cause instanceof ApiError && cause.code === 'OUT_OF_STOCK'
          ? t.products.outOfStock
          : errorText(cause, t) || t.error.network;
      setActionError({ id: order.id, message });
    } finally {
      close();
      invalidateVisitReservations(salon);
      const cached = reservations.open.peek(salon, scope);
      invalidateSaleStock(salon, action === 'hand-over');
      if (confirmed) {
        setCode('');
        if (action === 'hand-over') notify((n) => n + 1);
        const remove = (list: ShopOrders) => ({
          ...list,
          openCount: Math.max(0, list.openCount - 1),
          orders: list.orders.filter((row) => row.id !== order.id),
        });
        if (cached) reservations.open.set(salon, remove(cached), scope);
        setData((list) => (list ? remove(list) : null));
      } else {
        // Reconcile uncertain or rejected writes with the server.
        reservations.open.clear(salon);
        setData(null);
        refresh((n) => n + 1);
      }
      submitting.current = false;
      setBusy(false);
    }
  }

  type VisitOrder = ShopOrders['orders'][number];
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
    formatPrice(row.totalGrosze, data?.currency ?? salon.currency, locale);
  const shopAmount = (row: ShippingOrder) => formatPrice(row.totalGrosze, row.currency, locale);
  function visitCard(row: VisitOrder) {
    return reservationRow(row, actionError?.id === row.id, () => {
      const client = row.clientName ?? t.day.walkIn;
      const name = row.saleStaffName ?? (row.saleStaffId === null ? null : row.staffName);
      const label = [row.name, client, row.visitDate, row.visitTime].join(' · ');
      const detail = [
        name ? fill(o.specialist, { name }) : o.withoutStaff,
        visitTime(row, true),
        visitAmount(row),
      ]
        .filter(Boolean)
        .join(' · ');
      return (
        <View key={row.id} role="group" accessibilityLabel={label}>
          <OrderCard
            api={api}
            photoId={row.photoId}
            label={[
              done
                ? o[row.status]
                : row.canHandOver
                  ? o.handOver
                  : row.visitStatus === 'completed'
                    ? o.reserved
                    : o.afterVisit,
              client,
              row.name + (row.quantity > 1 ? ' × ' + row.quantity : ''),
              detail,
            ].join(' · ')}
            client={client}
            product={row.name + (row.quantity > 1 ? ' × ' + row.quantity : '')}
            detail={done ? visitAmount(row) : detail}
            action={!done && row.canHandOver ? o.handOver : undefined}
            finished={done ? o[row.status] : undefined}
            success={row.status === 'handed'}
            onPress={() => open(row.id)}
          >
            <Text style={{ maxWidth: largeText ? '100%' : 80, color: colors.muted }}>
              {row.visitStatus === 'completed' ? o.reserved : o.afterVisit}
            </Text>
          </OrderCard>
          {actionError?.id === row.id && <ErrorText>{actionError.message}</ErrorText>}
        </View>
      );
    });
  }
  function shopCard(row: ShippingOrder) {
    return pickupRow(row, stale || actionError?.id === row.id, () => {
      const pickup = !!row.pickupAt;
      const action = pickup
        ? o.handOver
        : row.status === 'new'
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
      const detail = [pickup ? pickupTime(row, true) : t.shipping.title, shopAmount(row)].join(
        ' · ',
      );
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
            photoId={row.items[0]?.photoId}
            detail={done ? shopAmount(row) : detail}
            label={[done ? finished : action, number(row), row.name, product, detail].join(' · ')}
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
  function history() {
    const today = todayIn(zone);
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
    const format = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    return [...groups].map(([date, rows]) => (
      <View key={date} style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={{ fontWeight: '700', fontSize: 16 }}>
          {date === today ? t.day.today : format.format(new Date(date))}
        </Text>
        <View style={{ backgroundColor: colors.card, borderRadius: 16, overflow: 'hidden' }}>
          {rows}
        </View>
      </View>
    ));
  }
  function heading(title: string, subtitle: string) {
    return (
      <View style={{ marginTop: 6 }}>
        <Text accessibilityRole="header" style={{ fontWeight: '800', fontSize: 16 }}>
          {title}
        </Text>
        <Text style={{ color: colors.muted, fontSize: 14 }}>{subtitle}</Text>
      </View>
    );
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
        <Heading>{o.title}</Heading>
        <View
          style={{
            flexDirection: 'row',
            padding: 4,
            borderRadius: 28,
            backgroundColor: colors.card,
          }}
        >
          {(['open', 'done'] as const).map((mode) => (
            <OrderTab
              key={mode}
              label={mode === 'open' ? o.handOver : o.tabDone}
              count={mode === 'open' ? count : undefined}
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
          <Text role="status">{t.loading}</Text>
        )}
        {!searching &&
          data &&
          !data.orders.length &&
          shipping &&
          !stale &&
          !visibleShipping.length && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ flex: 1 }} role="status" accessibilityLiveRegion="polite">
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
        {done ? (
          history()
        ) : (
          <>
            {visibleVisits.length > 0 && heading(o.forVisit, o.byStaff)}
            {visibleVisits.map(visitCard)}
            {visibleShipping.length > 0 && heading(o.fromShop, o.noStaff)}
            {visibleShipping.map(shopCard)}
          </>
        )}
      </ScrollView>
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
              <Text>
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
            onHand={() => void collect(shop, 'delivered')}
            onCancel={() => void collect(shop, 'cancelled')}
          >
            <Text>{[number(shop), shop.email].filter(Boolean).join(' · ')}</Text>
            <Text style={{ color: colors.muted }}>
              {pickupWords[locale].payment}. {o.shopPayment}
            </Text>
            {shop.status === 'new' ? (
              <OrderButton
                kind="secondary"
                disabled={stale}
                label={pickupDesk[locale].ready}
                a11yLabel={pickupDesk[locale].ready + ' · ' + number(shop)}
                onPress={() => void collect(shop, 'accepted')}
              />
            ) : (
              <Text role="status">{pickupDesk[locale].ready}</Text>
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
                <Text>{[number(shop), shop.email].filter(Boolean).join(' · ')}</Text>
                <Text>{pickupWords[locale].payment}</Text>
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
