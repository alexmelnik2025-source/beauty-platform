import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import type { BusinessApi, Locale, ShopOrders } from '../api';
import { errorText } from '../errors';
import { formatPrice } from '../day';
import type { Dictionary } from '../i18n';
import { Button, Card, ErrorText, Heading } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { invalidateVisitReservations } from './ToHandSection';
import { invalidateSaleStock } from './ProductSalesSection';

export function ShopOrdersScreen({
  api,
  t,
  locale,
  salon,
  onBack,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
}) {
  const o = t.businessMenu.orders;
  const [status, setStatus] = useState<'open' | 'done'>('open');
  const [revision, refresh] = useState(0);
  const [data, setData] = useState<ShopOrders | null>(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    let current = true;
    setError('');
    setData(null);
    api.shopOrders(salon.orgId, salon.locationId, status).then(
      (result) => {
        if (current) setData(result);
      },
      (cause) => {
        if (current) setError(errorText(cause, t));
      },
    );
    return () => {
      current = false;
    };
  }, [api, salon, status, revision, t]);

  async function act(order: ShopOrders['orders'][number], action: 'hand-over' | 'cancel') {
    if (submitting.current) return;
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
      setActionError({ id: order.id, message: errorText(cause, t) });
    } finally {
      invalidateVisitReservations(salon);
      invalidateSaleStock(salon, action === 'hand-over');
      refresh((n) => n + 1);
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Button label={t.shop.back} kind="link" onPress={onBack} />
      <Heading>{o.title}</Heading>
      {(['open', 'done'] as const).map((mode) => (
        <Button
          key={mode}
          kind="secondary"
          selected={mode === status}
          disabled={busy}
          label={mode === 'open' ? o.tabOpen : o.tabDone}
          onPress={() => {
            setActionError(null);
            setStatus(mode);
          }}
        />
      ))}
      {actionError && data && !data.orders.some((order) => order.id === actionError.id) && (
        <ErrorText>{actionError.message}</ErrorText>
      )}
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.day.refresh} onPress={() => refresh((n) => n + 1)} />
        </>
      ) : !data ? (
        <Text>{t.loading}</Text>
      ) : data.orders.length === 0 ? (
        <>
          <Text accessibilityLiveRegion="polite">
            {status === 'open' ? o.emptyOpen : o.emptyDone}
          </Text>
          <Button kind="link" label={t.day.refresh} onPress={() => refresh((n) => n + 1)} />
        </>
      ) : (
        data.orders.map((order) => (
          <Card key={order.id}>
            <Text>
              {order.clientName ?? t.day.walkIn} · {order.visitDate} {order.visitTime} ·{' '}
              {order.staffName}
            </Text>
            <Text>
              {order.name} × {order.quantity} ·{' '}
              {formatPrice(order.totalGrosze, data.currency, locale)}
            </Text>
            <Text>{o[order.status]}</Text>
            {order.canHandOver && (
              <Button disabled={busy} label={o.handOver} onPress={() => act(order, 'hand-over')} />
            )}
            {order.canCancel && (
              <Button
                disabled={busy}
                kind="link"
                label={o.cancel}
                onPress={() => act(order, 'cancel')}
              />
            )}
            {actionError?.id === order.id && <ErrorText>{actionError.message}</ErrorText>}
          </Card>
        ))
      )}
    </ScrollView>
  );
}
