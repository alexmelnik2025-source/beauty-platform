import { reservationAction } from '../orderSales';
import { currencySign } from '../money';
import { HandoverSheet, OrderPhoto, orderTime } from './OrderSheet';
import { splitVolume } from '../productVolume';
import { usedProductsWords } from './usedProductsWords';
import { visitProductsWords } from '../visitProductsWords';
import { screenRead } from '../network';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  ApiError,
  type AppointmentDetail,
  type BusinessApi,
  type Locale,
  type VisitReservations,
} from '../api';
import { formatPrice, wrapAmount } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, colors } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { invalidateSaleStock } from './ProductSalesSection';
import { themedStyles } from '../theme';

const reservationCache = new SalonReadCache<VisitReservations>();

export function invalidateVisitReservations(salon: SalonChoice) {
  reservationCache.clear(salon);
}

function checkedReservations(data: VisitReservations) {
  if (
    !Array.isArray(data?.reservations) ||
    data.reservations.some(
      (row) =>
        typeof row?.id !== 'string' ||
        !row.id.trim() ||
        ((row.status === 'reserved' || row.status === 'handed') &&
          (typeof row.name !== 'string' ||
            !row.name.trim() ||
            !Number.isSafeInteger(row.quantity) ||
            row.quantity < 1)) ||
        !['reserved', 'handed', 'cancelled', 'expired'].includes(row.status),
    )
  )
    throw new ApiError(200, 'Incomplete visit reservations');
  return data;
}

function hasVisibleReservations(data: VisitReservations) {
  return data.reservations.some((row) => row.status === 'reserved' || row.status === 'handed');
}

type Action = 'hand-over' | 'cancel';

function validAmount(grosze: number) {
  return Number.isSafeInteger(grosze) && grosze >= 0;
}

function InlineError({ label, message }: { label: string; message: string }) {
  return (
    <Text
      role="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${label}. ${message}`}
      style={styles.error}
    >
      ! {message}
    </Text>
  );
}

/** The server refuses to hand over a product no longer sold. An older one does not say it. */
function canHand(r: VisitReservations['reservations'][number]) {
  return (r.productActive as boolean | undefined) !== false;
}

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  visit: Pick<AppointmentDetail, 'customer' | 'date' | 'time' | 'staff'>;
  timeZone: string;
  appointmentId: string;
  canChange: boolean;
  completed: boolean;
  onHanded: () => void;
  /**
   * Runs before a product is handed over: marks the visit as "came". False: that did not work and
   * the reason is already on the screen.
   */
  prepare?: () => Promise<unknown>;
  /** At checkout one tap hands the product over; whose sale it is follows the usual rule. */
  checkout?: {
    disabled: boolean;
    /** The sales on the bill; absent while they are read again. */
    saleIds?: string[];
    /** True while a product is being handed over, so nobody pays the old sum. */
    onBusy: (busy: boolean) => void;
  };
};

export function ToHandSection(props: Props) {
  const { salon, appointmentId } = props;
  return (
    <VisitProducts
      key={JSON.stringify([salon.orgId, salon.locationId, appointmentId])}
      {...props}
    />
  );
}

function VisitProducts(props: Props) {
  const { api, t, salon, appointmentId, canChange, completed, onHanded } = props;
  const p = t.products;
  const [selected, open] = useState<string>();

  const [data, setData] = useState<VisitReservations | null>(null);
  const current = data?.reservations.find((r) => r.id === selected && r.status === 'reserved');
  const [readError, setReadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);
  const [unverified, setUnverified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id: string; action: Action; message: string } | null>(null);
  const money = (n: number) => formatPrice(n, salon.currency, props.locale);

  const lifetime = useScreenLifetime(salon, appointmentId);
  const load = useCallback(
    (signal?: AbortSignal) =>
      reservationCache.read(
        salon,
        () =>
          withNetworkTimeout(
            api.visitReservations(salon.orgId, salon.locationId, appointmentId, signal),
          ).then(checkedReservations),
        appointmentId,
      ),
    [api, salon, appointmentId],
  );

  useEffect(() => {
    let active = true;
    let reusable = false;
    setData(null);
    open(undefined);
    setUnverified(false);
    setError(null);
    setReadError(null);
    const controller = screenRead(() => setAttempt((n) => n + 1));
    void load(controller.signal).then(
      (result) => {
        if (!active) return;
        reusable = hasVisibleReservations(result);
        setData(result);
      },
      (cause: unknown) => {
        if (active) setReadError(errorText(cause, t));
      },
    );
    return () => {
      active = false;
      controller.abort();
      // The client can reserve their first product while the visit is closed.
      if (!reusable) reservationCache.clear(salon);
    };
  }, [load, salon, t, attempt]);

  // If both responses are lost, retry only the read and keep the original row in place.
  async function verify(id: string, action: Action, signal: AbortSignal) {
    const next = await load(signal).catch(() => null);
    if (signal.aborted) return;
    setUnverified(!next);
    if (!next) return;
    setData(next);
    if (
      action === 'hand-over' &&
      next.reservations.some((row) => row.id === id && row.status === 'handed')
    ) {
      setError(null);
      onHanded();
    }
  }

  const report = props.checkout?.onBusy;
  useLayoutEffect(() => {
    if (!busy || !report) return;
    report(true);
    return () => report(false);
  }, [busy, report]);

  const run = async (reservationId: string, action: Action, saleStaffId?: string | null) => {
    const signal = lifetime.current?.signal;
    if (
      unverified ||
      !canChange ||
      (action === 'hand-over' &&
        !(completed && data?.reservations.some((r) => r.id === reservationId && canHand(r)))) ||
      !signal ||
      signal.aborted ||
      submitting.current
    )
      return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      if (action === 'hand-over' && (await props.prepare?.()) === false) return;
      if (signal.aborted) return;
      const updated = checkedReservations(
        await reservationAction(api, salon, appointmentId, reservationId, action, saleStaffId),
      );
      const expected = action === 'hand-over' ? 'handed' : 'cancelled';
      if (!updated.reservations.some((row) => row.id === reservationId && row.status === expected))
        throw new ApiError(200, 'Unconfirmed reservation action');
      if (signal.aborted) {
        reservationCache.clear(salon);
        invalidateSaleStock(salon, action === 'hand-over');
        return;
      }
      if (hasVisibleReservations(updated)) reservationCache.set(salon, updated, appointmentId);
      else reservationCache.clear(salon);
      invalidateSaleStock(salon, action === 'hand-over');
      setData(updated);
      if (action === 'hand-over') onHanded();
    } catch (e) {
      reservationCache.clear(salon);
      invalidateSaleStock(salon, action === 'hand-over');
      if (signal.aborted) return;
      const message =
        e instanceof ApiError && e.code === 'OUT_OF_STOCK'
          ? p.outOfStock
          : errorText(e, t) || t.error.network;
      setError({ id: reservationId, action, message });
      await verify(reservationId, action, signal);
    } finally {
      submitting.current = false;
      if (!signal.aborted) {
        open(undefined);
        setBusy(false);
      }
    }
  };

  const words = usedProductsWords[props.locale];
  const title = props.checkout ? words.aside : p.toHandTitle;
  if (readError !== null) {
    return (
      <View style={styles.card} testID="visit-to-hand">
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {readError ? (
          <>
            <Text role="status" accessibilityLiveRegion="polite" style={styles.error}>
              {readError}
            </Text>
            <Button
              kind="secondary"
              label={t.day.refresh}
              a11yLabel={`${t.day.refresh}: ${title}`}
              onPress={() => setAttempt((n) => n + 1)}
            />
          </>
        ) : null}
      </View>
    );
  }
  if (!data) return null;
  const waiting = data.reservations.filter((r) => r.status === 'reserved');
  const handed = data.reservations.filter((r) => r.status === 'handed');
  if (waiting.length === 0 && handed.length === 0) return null;

  const priceLabel = fill(p.priceIn, { currency: currencySign(salon.currency) });
  const showTotal =
    waiting.length > 0 &&
    validAmount(data.toHandGrosze) &&
    data.toHandGrosze > 0 &&
    waiting.every((r) => validAmount(r.totalGrosze));

  const total = showTotal ? fill(p.toHandTotal, { amount: money(data.toHandGrosze) }) : null;

  function actionButton(r: VisitReservations['reservations'][number], action: Action) {
    const give = action === 'hand-over';
    const label = fill(give ? p.toHandGiveFor : p.toHandCancelFor, { name: r.name });
    const failed = error?.id === r.id && error.action === action && !!error.message;
    return (
      <View style={styles.feedback}>
        <View style={failed && styles.invalid}>
          <Button
            kind={give ? 'primary' : 'link'}
            label={give ? p.toHandGive : p.toHandCancel}
            a11yLabel={label}
            disabled={
              busy ||
              props.checkout?.disabled ||
              unverified ||
              (give && !validAmount(r.totalGrosze))
            }
            onPress={() => (props.checkout ? void run(r.id, action) : open(r.id))}
          />
        </View>
        {failed && <InlineError label={label} message={error.message} />}
        {failed && unverified && (
          <Button
            kind="secondary"
            label={t.day.refresh}
            a11yLabel={t.day.refresh + ' · ' + r.name}
            onPress={() => {
              const signal = lifetime.current?.signal;
              if (!signal || signal.aborted || submitting.current) return;
              submitting.current = true;
              return verify(r.id, action, signal).finally(() => {
                submitting.current = false;
              });
            }}
          />
        )}
      </View>
    );
  }

  if (props.checkout) {
    const { saleIds } = props.checkout;
    // Ignore stale handovers while the reservations refresh after a removal.
    const given = handed.filter(
      (r) => r.saleId !== null && (!saleIds || !r.saleId || saleIds.includes(r.saleId)),
    );
    const rows = data.reservations.filter((r) => waiting.includes(r) || given.includes(r));
    if (!rows.length) return null;
    return (
      <View style={styles.aside} testID="checkout-to-hand">
        <Text style={styles.title} accessibilityRole="header">
          {rows.length > 1 ? words.asideMany : words.aside}
        </Text>
        {rows.map((r) => {
          const done = r.status === 'handed';
          const { name, volume } = splitVolume(r.name.trim());
          const price = validAmount(r.totalGrosze) ? money(r.totalGrosze) : null;
          return (
            <View
              key={r.id}
              style={[styles.asideCard, done && styles.given]}
              testID="to-hand-product"
            >
              <OrderPhoto api={api} id={r.photoId} />
              <View style={styles.asideText}>
                <Text style={styles.asideName}>
                  {r.quantity > 1 ? `${name} × ${r.quantity}` : name}
                </Text>
                {volume || price ? (
                  <Text style={styles.muted}>{[volume, price].filter(Boolean).join(' · ')}</Text>
                ) : null}
                {price ? null : <InlineError label={r.name} message={t.error.generic} />}
                {done || canHand(r) ? null : (
                  <Text style={styles.muted}>{t.businessMenu.orders.reserved}</Text>
                )}
              </View>
              {done ? (
                <Text accessibilityLiveRegion="polite" style={styles.done}>
                  ✓ {words.handed}
                </Text>
              ) : canChange && canHand(r) ? (
                actionButton(r, 'hand-over')
              ) : null}
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View style={styles.card} testID="visit-to-hand">
      <Text style={styles.title} accessibilityRole="header" accessibilityLabel={p.toHandTitle}>
        🛍️ {p.toHandTitle}
      </Text>
      {[...waiting, ...handed].map((r) => (
        <View key={r.id} style={styles.item} testID="to-hand-product">
          <View accessible={validAmount(r.totalGrosze)} style={styles.row}>
            <Text style={styles.name}>
              {r.status === 'reserved' && `${visitProductsWords[props.locale]} `}
              <Text style={{ fontWeight: '600' }}>
                {r.quantity > 1 ? `${r.name} × ${r.quantity}` : r.name}
              </Text>
            </Text>
            {validAmount(r.totalGrosze) ? (
              <Text style={styles.muted} accessibilityLabel={money(r.totalGrosze)}>
                {wrapAmount(money(r.totalGrosze))}
              </Text>
            ) : (
              <View style={styles.feedback}>
                <Text style={[styles.muted, styles.invalid]}>{priceLabel}</Text>
                <InlineError label={`${r.name}, ${priceLabel}`} message={t.error.generic} />
              </View>
            )}
          </View>
          {r.status === 'handed' ? (
            <Text style={styles.muted}>{p.toHandHanded}</Text>
          ) : canChange ? (
            <View style={styles.row}>
              {completed &&
                (canHand(r) ? (
                  actionButton(r, 'hand-over')
                ) : (
                  <View style={styles.feedback}>
                    <Text style={styles.muted}>{t.businessMenu.orders.reserved}</Text>
                    {error?.id === r.id && error.action === 'hand-over' && !!error.message && (
                      <InlineError
                        label={fill(p.toHandGiveFor, { name: r.name })}
                        message={error.message}
                      />
                    )}
                  </View>
                ))}
              {(!completed ||
                !canHand(r) ||
                !validAmount(r.totalGrosze) ||
                (error?.id === r.id && error.action === 'cancel')) &&
                actionButton(r, 'cancel')}
            </View>
          ) : null}
        </View>
      ))}
      {current && canChange && (
        <HandoverSheet
          key={current.id}
          api={api}
          t={t}
          salon={salon}
          busy={busy || unverified}
          items={[current]}
          client={props.visit.customer?.name ?? t.day.walkIn}
          when={orderTime(t, props.locale, props.visit.date, props.visit.time, props.timeZone)}
          amount={validAmount(current.totalGrosze) ? money(current.totalGrosze) : '—'}
          visitName={props.visit.staff?.displayName}
          visitStaffId={props.visit.staff?.id}
          credit={current}
          onClose={() => open(undefined)}
          onHand={
            completed && canHand(current) && validAmount(current.totalGrosze)
              ? (id) => void run(current.id, 'hand-over', id)
              : undefined
          }
          onCancel={() => void run(current.id, 'cancel')}
        >
          {completed && !canHand(current) && (
            <Text style={{ color: colors.text }}>{t.businessMenu.orders.reserved}</Text>
          )}
        </HandoverSheet>
      )}
      {total ? (
        <Text style={styles.muted} accessibilityLabel={total}>
          {wrapAmount(total)}
        </Text>
      ) : null}
      {waiting.length > 0 && canChange && !completed ? (
        <Text style={styles.muted}>{p.toHandAfterCame}</Text>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    gap: 8,
    marginTop: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  aside: { gap: 8 },
  asideCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.card,
  },
  given: { borderWidth: 1, borderColor: colors.successBorder, padding: 13 },
  asideText: { flexGrow: 1, flexShrink: 1, flexBasis: 110, minWidth: 0, gap: 2 },
  asideName: { fontSize: 16, fontWeight: '600', color: colors.ink },
  done: { marginLeft: 'auto', fontSize: 16, fontWeight: '700', color: colors.success },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  item: { gap: 4 },
  error: { color: colors.danger, fontSize: 15 },
  feedback: { maxWidth: '100%', gap: 4 },
  invalid: { borderWidth: 1, borderColor: colors.danger, borderRadius: 12, padding: 2 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'space-between',
  },
  name: {
    paddingEnd: 8,
    fontSize: 16,
    color: colors.ink,
    flexBasis: 144,
    maxWidth: '100%',
    flexShrink: 1,
    flexGrow: 1,
  },
  muted: { color: colors.muted, fontSize: 14, maxWidth: '100%' },
}));
