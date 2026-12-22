import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type ShopOrders,
  type ShippingOrder,
} from '../api';
import { businessMenuAccess } from '../businessMenu';
import { shippingDone } from '../shipping';
import { OrderRowMenu, ShippingOrderRow } from './ShippingOrderRow';
import { errorText } from '../errors';
import { calendarDate, formatPrice, todayIn, timeIn } from '../day';
import { PickupSearch } from './PickupSearch';
import { matchPickup, isPickupCode, normalizeCode } from '../pickupCode';
import { pickupDesk, pickupWords } from '../pickupWords';
import type { Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { invalidateVisitReservations } from './ToHandSection';
import { invalidateSaleStock } from './ProductSalesSection';

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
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
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [pendingShipments, setPendingShipments] = useState(0);
  const busy = acting || pendingShipments > 0;
  const submitting = useRef(false);

  useEffect(() => {
    const read = screenRead(() => refresh((n) => n + 1));
    setError(null);
    setData(null);
    withNetworkTimeout(
      api.shopOrders(salon.orgId, salon.locationId, status, read.signal),
      read.signal,
    ).then(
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
  function reloadShipping() {
    setReading(true);
    refreshShipping((n) => n + 1);
  }
  useEffect(() => {
    const read = screenRead(reloadShipping);
    setReading(true);
    setShippingError(null);
    async function load() {
      if (!canShip) return [];
      return (
        await withNetworkTimeout(
          api.shippingOrders(salon.orgId, salon.locationId, read.signal),
          read.signal,
        )
      ).orders;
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
  }, [api, salon, t, shippingRevision, canShip]);
  const [code, setCode] = useState('');
  const searching = canShip && status === 'open' && !!code.trim();
  const stale = reading || shippingError !== null;
  const match = matchPickup(shipping ?? [], code);
  const visibleShipping = searching
    ? match
      ? [match]
      : []
    : (shipping?.filter((order) => shippingDone(order) === (status === 'done')) ?? []);

  async function collect(order: ShippingOrder, status: 'accepted' | 'delivered' | 'cancelled') {
    if (submitting.current || busy || stale) return;
    submitting.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const updated = await api.updateShippingOrder(salon.orgId, salon.locationId, order.id, {
        status,
      });
      if (status !== 'accepted') setCode('');
      setShipping((rows) => rows?.map((row) => (row.id === order.id ? updated : row)) ?? null);
    } catch (cause) {
      setActionError({
        id: order.id,
        message:
          cause instanceof ApiError && cause.code === 'OUT_OF_STOCK'
            ? t.products.outOfStock
            : errorText(cause, t) || t.error.network,
      });
      pending.current = { id: order.id, status };
      reloadShipping();
    } finally {
      invalidateSaleStock(salon, status === 'delivered');
      setConfirmId(null);
      submitting.current = false;
      setBusy(false);
    }
  }

  async function act(order: ShopOrders['orders'][number], action: 'hand-over' | 'cancel') {
    if (submitting.current || busy) return;
    submitting.current = true;
    setBusy(true);
    setActionError(null);
    try {
      await api.reservationAction(
        salon.orgId,
        salon.locationId,
        order.appointmentId,
        order.id,
        action,
      );
    } catch (cause) {
      // A lost response can follow a committed sale or cancellation. Check that exact row
      // before offering the action again.
      if (!(cause instanceof ApiError) || cause.status < 400 || cause.status >= 500) {
        const check = new AbortController();
        const visit = await withNetworkTimeout(
          api.visitReservations(salon.orgId, salon.locationId, order.appointmentId, check.signal),
          check.signal,
        )
          .catch(() => null)
          .finally(() => check.abort());
        const expected = action === 'hand-over' ? 'handed' : 'cancelled';
        if (visit?.reservations.some((row) => row.id === order.id && row.status === expected))
          return;
      }
      const message =
        cause instanceof ApiError && cause.code === 'OUT_OF_STOCK'
          ? t.products.outOfStock
          : errorText(cause, t) || t.error.network;
      setActionError({ id: order.id, message });
    } finally {
      setConfirmId(null);
      invalidateVisitReservations(salon);
      invalidateSaleStock(salon, action === 'hand-over');
      setData(null);
      refresh((n) => n + 1);
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <Button label={t.shop.back} kind="link" onPress={onBack} />
      <Heading>{o.title}</Heading>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(['open', 'done'] as const).map((mode) => (
          <Button
            key={mode}
            kind="secondary"
            selected={mode === status}
            disabled={busy}
            label={mode === 'open' ? o.tabOpen : o.tabDone}
            onPress={() => {
              setActionError(null);
              setConfirmId(null);
              setCode('');
              if (status !== mode) setData(null);
              setStatus(mode);
            }}
          />
        ))}
      </View>
      {canShip && status === 'open' && (
        <PickupSearch
          locale={locale}
          value={code}
          orders={stale ? null : shipping}
          disabled={busy}
          close={t.shipping.back}
          change={(value) => {
            setConfirmId(null);
            setActionError(null);
            if (isPickupCode(value) && normalizeCode(value) !== normalizeCode(code))
              reloadShipping();
            setCode(value);
          }}
        />
      )}
      {searching && reading && !match && <Text role="status">{t.loading}</Text>}
      {shippingError && (
        <>
          <ErrorText>{t.shipping.title + ' · ' + shippingError}</ErrorText>
          <Button kind="link" label={t.retry} onPress={reloadShipping} />
        </>
      )}
      {visibleShipping
        .filter((order) => order.pickupAt)
        .sort((a, b) => a.pickupAt!.localeCompare(b.pickupAt!))
        .map((order) => {
          const words = pickupWords[locale];
          const zone = order.pickupTimezone!;
          const date = calendarDate(todayIn(zone, new Date(order.pickupAt!)), locale);
          const time = timeIn(order.pickupAt!, zone);
          const number = '#' + order.id.slice(0, 8).toUpperCase();
          return (
            <Card key={order.id}>
              <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink }}>
                {words.label} {date} ~{time} (±15 min)
              </Text>
              <Text>{order.name === number ? number : order.name + ' · ' + number}</Text>
              {order.email && <Text>{order.email}</Text>}
              {order.items.map((item, i) => (
                <Text key={item.productId ?? i}>
                  {item.name} × {item.quantity}
                </Text>
              ))}
              <Text>
                {formatPrice(order.totalGrosze, order.currency, locale)} · {words.payment}
              </Text>
              {shippingDone(order) ? (
                <Text>{order.status === 'delivered' ? o.handed : o.cancelled}</Text>
              ) : confirmId === order.id ? (
                <>
                  <Text role="alert">{t.shipping.confirm}</Text>
                  <Button
                    disabled={busy || stale}
                    label={o.cancel}
                    onPress={() => void collect(order, 'cancelled')}
                  />
                  <Button
                    disabled={busy || stale}
                    label={t.shipping.back}
                    kind="link"
                    onPress={() => setConfirmId(null)}
                  />
                </>
              ) : (
                <>
                  {order.status === 'new' ? (
                    <Button
                      kind="secondary"
                      disabled={busy || stale}
                      label={pickupDesk[locale].ready}
                      a11yLabel={pickupDesk[locale].ready + ' · ' + number}
                      onPress={() => void collect(order, 'accepted')}
                    />
                  ) : (
                    <Text role="status">{pickupDesk[locale].ready}</Text>
                  )}
                  <Button
                    disabled={busy || stale}
                    label={words.hand}
                    a11yLabel={words.hand + ' · ' + number}
                    onPress={() => void collect(order, 'delivered')}
                  />
                  <OrderRowMenu
                    t={t}
                    label={o.cancel}
                    disabled={busy || stale}
                    onCancel={() => setConfirmId(order.id)}
                  />
                </>
              )}
              {!reading && actionError?.id === order.id && (
                <ErrorText>{actionError.message}</ErrorText>
              )}
            </Card>
          );
        })}
      {visibleShipping
        .filter((order) => !order.pickupAt)
        .map((order) => (
          <ShippingOrderRow
            key={order.id + '/' + order.status}
            disabled={busy || stale}
            onVerify={() => {
              invalidateSaleStock(salon, true);
              reloadShipping();
            }}
            api={api}
            salon={salon}
            t={t}
            locale={locale}
            order={order}
            onBusyChange={(pending) => setPendingShipments((n) => n + (pending ? 1 : -1))}
            onChanged={(updated) => {
              setShipping(
                (rows) => rows?.map((row) => (row.id === updated.id ? updated : row)) ?? null,
              );
              if (updated.status === 'delivered') invalidateSaleStock(salon, true);
            }}
          />
        ))}
      {searching ? null : error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.day.refresh} onPress={() => refresh((n) => n + 1)} />
        </>
      ) : error !== null ? null : !data || (!data.orders.length && !shipping && reading) ? (
        <Text role="status" accessibilityLiveRegion="polite">
          {t.loading}
        </Text>
      ) : data.orders.length === 0 && shipping && !stale && !visibleShipping.length ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ flex: 1 }} role="status" accessibilityLiveRegion="polite">
            {status === 'open' ? o.emptyOpen : o.emptyDone}
          </Text>
          <Button
            kind="secondary"
            label="↻"
            a11yLabel={t.day.refresh}
            onPress={() => {
              refresh((n) => n + 1);
              reloadShipping();
            }}
          />
        </View>
      ) : (
        data.orders.map((order) => (
          <View
            key={order.id}
            role="group"
            accessibilityLabel={`${order.name} · ${order.clientName ?? t.day.walkIn} · ${order.visitDate} ${order.visitTime}`}
          >
            <Card>
              <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink }}>
                {order.name} × {order.quantity} ·{' '}
                {formatPrice(order.totalGrosze, data.currency, locale)}
              </Text>
              <Text>{order.clientName ?? t.day.walkIn}</Text>
              {order.status !== 'reserved' && (
                <Text style={{ color: colors.muted }}>{o[order.status]}</Text>
              )}
              {confirmId === order.id && order.canCancel ? (
                <>
                  <Text role="alert" accessibilityLiveRegion="polite">
                    {t.shipping.confirm}
                  </Text>
                  <Button disabled={busy} label={o.cancel} onPress={() => act(order, 'cancel')} />
                  <Button
                    disabled={busy}
                    kind="link"
                    label={t.shipping.back}
                    onPress={() => setConfirmId(null)}
                  />
                </>
              ) : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {order.canHandOver && (
                    <Button
                      disabled={busy}
                      label={o.handOver}
                      onPress={() => act(order, 'hand-over')}
                    />
                  )}
                  <OrderRowMenu
                    t={t}
                    label={o.cancel}
                    disabled={busy}
                    onCancel={order.canCancel ? () => setConfirmId(order.id) : undefined}
                  >
                    <Text>
                      {order.visitDate} {order.visitTime} · {order.staffName}
                    </Text>
                    {order.status === 'reserved' && <Text>{o.reserved}</Text>}
                  </OrderRowMenu>
                </View>
              )}
              {actionError?.id === order.id && <ErrorText>{actionError.message}</ErrorText>}
            </Card>
          </View>
        ))
      )}
    </ScrollView>
  );
}
