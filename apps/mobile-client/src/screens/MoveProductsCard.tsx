import { useLargeText } from './useLargeText';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import type { ClientApi, Locale, VisitProducts } from '../api';
import type { BookingPreset } from '../booking';
import { errorText } from '../errors';
import { formatPrice } from '../format';
import type { Dictionary } from '../i18n';
import { visitProductLists } from '../shop';
import { canMove, moveRows, productIdsForBooking } from '../shopTransfer';
import { Button, colors, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

/**
 * Task Q3 in the app: "Przenieść produkty na nowy termin?" — the visit was cancelled while
 * products waited for it at the salon. One button opens the booking with the same service and
 * specialist and the products come along (put aside right after booking), like on the visit page
 * by link. An empty visit keeps its regular rebooking action.
 */
type MoveProps = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visitId: string;
  serviceId: string;
  staffId: string | null;
  /** Offer ordinary rebooking only after the list confirms there is nothing to transfer. */
  emptyAction: ReactNode;
  onBook: (preset: BookingPreset) => void;
};
export function MoveProductsCard(props: MoveProps) {
  return <MoveProductsContent key={props.visitId} {...props} />;
}

// A partial list must not be mistaken for an empty visit or a smaller booking.
function hasTransferDetails(result: VisitProducts) {
  const seen = new Map<string, VisitProducts['reservations'][number]>();
  return (
    Array.isArray(result?.reservations) &&
    result.reservations.every((row) => {
      if (!row) return false;
      // moveRows keeps the first copy. Only trust it if both copies agree on the transfer.
      const previous = seen.get(row.id);
      if (
        previous &&
        (canMove(previous) || canMove(row)) &&
        (previous.status !== row.status ||
          previous.productId !== row.productId ||
          previous.quantity !== row.quantity)
      )
        return false;
      seen.set(row.id, row);
      if (row.status !== 'reserved') return ['handed', 'expired', 'cancelled'].includes(row.status);
      if (row.productId === null) return true;
      // Both reserveProduct and booking accept up to ten pieces per reservation.
      return (
        typeof row.id === 'string' &&
        row.id.trim() !== '' &&
        typeof row.productId === 'string' &&
        row.productId.trim() !== '' &&
        typeof row.name === 'string' &&
        row.name.trim() !== '' &&
        Number.isInteger(row.quantity) &&
        row.quantity > 0 &&
        row.quantity <= 10
      );
    })
  );
}

function MoveProductsContent(props: MoveProps) {
  const { api, t, locale, visitId } = props;
  const large = useLargeText();
  const s = t.visitProducts;
  // The visit can stay mounted under the booking screen. Allow another tap on return.
  const bookAfter = useRef(0);
  const [response, setResponse] = useState<
    { api: ClientApi; data: VisitProducts } | { api: ClientApi; cause: unknown } | null
  >(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    let reading = false;
    visitProductLists
      .read(api, visitId, () => {
        reading = true;
        return withNetworkTimeout(api.visitProducts(visitId));
      })
      .then(
        (result) => {
          reading = false;
          if (live) {
            if (!hasTransferDetails(result)) {
              visitProductLists.clear(api, visitId);
              setResponse({ api, cause: new TypeError('Incomplete visit products') });
              return;
            }
            // A newly reserved product must appear on return to an initially empty visit.
            if (!result.reservations.some(canMove)) visitProductLists.clear(api, visitId);
            setResponse({ api, data: result });
          }
        },
        (cause: unknown) => {
          reading = false;
          if (live) setResponse({ api, cause });
        },
      );
    return () => {
      live = false;
      if (reading) visitProductLists.clear(api, visitId);
    };
  }, [api, visitId, attempt]);

  if (!response || response.api !== api)
    return (
      <ActivityIndicator
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={s.title}
        color={colors.ink}
      />
    );
  if ('cause' in response)
    return (
      <View>
        <ErrorText>{errorText(response.cause, t)}</ErrorText>
        <Button
          kind="secondary"
          label={t.retry}
          onPress={() => {
            setResponse(null);
            setAttempt((n) => n + 1);
          }}
        />
      </View>
    );

  const { data } = response;
  const waiting = moveRows(data.reservations);
  if (!waiting.length) return <>{props.emptyAction}</>;

  return (
    <View role="region" aria-label={s.moveTitle} style={styles.card} testID="move-products">
      <Text role="heading" aria-level={2} style={styles.title}>
        {s.moveTitle}
      </Text>
      {waiting.map((r) => (
        <View key={r.id} accessible style={[styles.row, large && styles.stacked]}>
          <Text style={styles.name}>{r.quantity > 1 ? `${r.name} × ${r.quantity}` : r.name}</Text>
          <Text style={styles.price}>{formatPrice(r.totalGrosze, data.currency, locale)}</Text>
        </View>
      ))}
      <Text style={styles.muted}>{s.moveLead}</Text>
      <Button
        label={s.moveBook}
        onPress={() => {
          if (Date.now() < bookAfter.current) return;
          bookAfter.current = Date.now() + 400;
          props.onBook({
            serviceId: props.serviceId,
            staffId: props.staffId,
            productIds: productIdsForBooking(waiting),
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 12,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  name: { maxWidth: '100%', flexShrink: 1, fontSize: 15, fontWeight: '600', color: colors.ink },
  price: { maxWidth: '100%', fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
});
