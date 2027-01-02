import {
  createContext,
  useContext,
  useEffect,
  type ComponentProps,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { inUsa } from '../american';
import { Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type ShopOrders,
  type ShippingAction,
  type ShippingOrder,
} from '../api';
import { OrderDetails } from './OrderSheet';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { FormField, FieldError, FieldGroup } from '../formFields';
import type { Dictionary } from '../i18n';
import { shippingDone, shippingErrorPath } from '../shipping';
import { Button as ActionButton, Card, colors } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache } from './HistoryScreen';

export const reservations = {
  open: new SalonReadCache<ShopOrders>(),
  done: new SalonReadCache<ShopOrders>(),
};

// Only controls need to observe the screen-wide write lock.
export const OrdersBusy = createContext(false);
export function OrderButton(props: ComponentProps<typeof ActionButton>) {
  const busy = useContext(OrdersBusy);
  return <ActionButton {...props} disabled={busy || props.disabled} />;
}

function TrackingField(props: ComponentProps<typeof FormField>) {
  const busy = useContext(OrdersBusy);
  return <FormField {...props} editable={!busy && props.editable} />;
}

export function OrderRowMenu({
  t,
  label,
  disabled,
  onCancel,
  children,
}: {
  t: Dictionary;
  label: string;
  disabled?: boolean;
  onCancel?: () => void;
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const busy = useContext(OrdersBusy);
  useEffect(() => {
    // Keep actions visible but disabled while a lost response is being verified.
    if (!busy) setExpanded(false);
  }, [busy]);
  return (
    <View style={{ maxWidth: '100%' }}>
      <View style={{ minWidth: 44, alignSelf: 'flex-start' }}>
        <OrderButton
          kind="secondary"
          compact
          label="⋯"
          a11yLabel={t.navigation.more}
          expanded={expanded}
          disabled={disabled}
          onPress={() => setExpanded(!expanded)}
        />
      </View>
      {expanded && children}
      {expanded && onCancel && (
        <OrderButton kind="link" disabled={disabled} label={label} onPress={onCancel} />
      )}
    </View>
  );
}

function cleanPart(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function validOrderContents(order: ShippingOrder) {
  return (
    Number.isSafeInteger(order.totalGrosze) &&
    order.totalGrosze >= 0 &&
    Array.isArray(order.items) &&
    order.items.every(
      (item) =>
        typeof item?.name === 'string' &&
        item.name.trim().length > 0 &&
        Number.isSafeInteger(item.quantity) &&
        item.quantity > 0,
    )
  );
}

function incompleteDelivery(order: ShippingOrder, updated: ShippingOrder) {
  // A status change must not erase the address or shipment details already on file.
  const fields = ['street', 'postalCode', 'city', 'country', 'carrier', 'trackingNumber'] as const;
  if (fields.some((key) => order[key] && !updated[key]?.trim())) return true;
  if (updated.status === 'shipped' && (!updated.carrier?.trim() || !updated.trackingNumber?.trim()))
    return true;

  // History falls back to createdAt for older orders without a completion timestamp.
  if (order.createdAt && !updated.createdAt) return true;
  return [updated.createdAt, updated.deliveredAt, updated.cancelledAt].some(
    (date) => date != null && (typeof date !== 'string' || !Number.isFinite(Date.parse(date))),
  );
}

export function ShippingOrderRow({
  api,
  salon,
  t,
  locale,
  order,
  onChanged,
  onBusyChange,
  disabled,
  onVerify,
  largeText,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  order: ShippingOrder;
  disabled: boolean;
  onVerify: () => void;
  largeText?: boolean;
  onBusyChange: (busy: boolean) => void;
  onChanged: (updated: ShippingOrder) => void;
}) {
  const s = t.shipping;
  const carriers = { inpost: 'InPost', dpd: 'DPD', poczta_polska: 'Poczta Polska', other: s.other };
  type Carrier = keyof typeof carriers;
  // The named ones carry parcels in Poland.
  const offered = inUsa() ? (['other'] as const) : (Object.keys(carriers) as Carrier[]);
  const client = cleanPart(order.name);
  const address = [order.street, order.postalCode, order.city, order.country]
    .map(cleanPart)
    .filter(Boolean)
    .join(' ');
  const code = cleanPart(order.carrier);
  const carrierName = Object.hasOwn(carriers, code) ? carriers[code as Carrier] : code;
  const trackingNumber = cleanPart(order.trackingNumber);
  const [form, setForm] = useState<'ship' | 'cancel' | null>(null);
  const [carrier, setCarrier] = useState<Carrier>(offered[0]!);
  const [tracking, setTracking] = useState('');
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [saving, setBusy] = useState(false);
  const busy = saving || disabled;
  const lock = useRef(false);
  async function change(action: ShippingAction) {
    if (lock.current || disabled) return;
    if (action.status === 'shipped' && !action.trackingNumber) {
      setError({ field: 'trackingNumber', text: s.missingTracking });
      return;
    }
    lock.current = true;
    onBusyChange(true);
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateShippingOrder(
        salon.orgId,
        salon.locationId,
        order.id,
        action,
      );
      // The parent replaces the entire cached row. Verify an incomplete reply before doing so.
      if (
        updated?.id !== order.id ||
        updated.status !== action.status ||
        typeof updated.name !== 'string' ||
        !validOrderContents(updated) ||
        updated.items.length === 0 ||
        updated.items.length !== order.items.length ||
        incompleteDelivery(order, updated) ||
        !/^[a-z]{3}$/i.test(updated.currency)
      ) {
        throw new Error('Invalid shipping order response');
      }
      setForm(null);
      onChanged(updated);
    } catch (cause) {
      // A lost response or a concurrent update can leave the row on its old status.
      const field = shippingErrorPath(cause);
      if (
        !(cause instanceof ApiError) ||
        cause.status === 408 ||
        cause.status === 409 ||
        cause.status >= 500
      ) {
        // Keep the tracking form until the parent confirms a different status.
        onVerify();
      }
      setError({
        field:
          form === 'ship' && (field === 'carrier' || field === 'trackingNumber')
            ? field
            : undefined,
        text:
          cause instanceof ApiError && cause.code === 'OUT_OF_STOCK'
            ? t.products.outOfStock
            : errorText(cause, t) || t.error.network,
      });
    } finally {
      lock.current = false;
      onBusyChange(false);
      setBusy(false);
    }
  }
  function show(next: typeof form) {
    setForm(next);
    setError(null);
  }
  return (
    <View role="group" accessibilityLabel={[client, s.title].filter(Boolean).join(' · ')}>
      <Card>
        <OrderDetails
          api={api}
          t={t}
          items={order.items}
          client={client}
          amount={formatPrice(order.totalGrosze, order.currency, locale)}
        />
        <Text style={{ color: colors.muted }}>{t.businessMenu.orders.shopPayment}</Text>
        {address ? (
          <Text style={{ color: colors.text }} accessibilityLabel={s.title + ' · ' + address}>
            {address}
          </Text>
        ) : null}
        <Text style={{ color: colors.text }}>{s[order.status]}</Text>
        {trackingNumber ? (
          <Text
            style={{ color: colors.text }}
            accessibilityLabel={[carrierName && s.carrier, carrierName, s.tracking, trackingNumber]
              .filter(Boolean)
              .join(' · ')}
          >
            {[carrierName, trackingNumber].filter(Boolean).join(largeText ? '\n' : ' · ')}
          </Text>
        ) : null}
        {!form && !shippingDone(order) && (
          <>
            {order.status === 'new' && (
              <OrderButton
                disabled={busy}
                label={s.accept}
                onPress={() => change({ status: 'accepted' })}
              />
            )}
            {order.status === 'accepted' && (
              <OrderButton disabled={busy} label={s.ship} onPress={() => show('ship')} />
            )}
            {order.status === 'shipped' && (
              <OrderButton
                disabled={busy}
                label={s.deliver}
                onPress={() => change({ status: 'delivered' })}
              />
            )}
            <OrderRowMenu t={t} disabled={busy} label={s.cancel} onCancel={() => show('cancel')} />
          </>
        )}
        {form === 'ship' && (
          <>
            <FieldGroup error={error?.field === 'carrier' ? error.text : undefined}>
              <Text style={{ color: colors.text }}>{s.carrier}</Text>
              {offered.map((key) => (
                <OrderButton
                  key={key}
                  disabled={busy}
                  kind="secondary"
                  selected={key === carrier}
                  label={carriers[key]}
                  onPress={() => {
                    setCarrier(key);
                    if (error?.field !== 'trackingNumber') setError(null);
                  }}
                />
              ))}
            </FieldGroup>
            <Text style={{ color: colors.text }}>{s.tracking}</Text>
            <TrackingField
              multiline={largeText}
              numberOfLines={largeText ? 3 : undefined}
              accessibilityLabel={s.tracking}
              value={tracking}
              editable={!busy}
              maxLength={100}
              onChangeText={(value) => {
                setTracking(value.replace(/[\r\n]/g, ''));
                if (error?.field !== 'carrier') setError(null);
              }}
              error={error?.field === 'trackingNumber' ? error.text : undefined}
              style={{
                padding: 12,
                minHeight: 44,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.line,
              }}
            />
            <OrderButton
              busy={saving}
              disabled={disabled}
              label={s.ship}
              onPress={() =>
                change({ status: 'shipped', carrier, trackingNumber: tracking.trim() })
              }
            />
          </>
        )}
        {form === 'cancel' && (
          <>
            <Text style={{ color: colors.text }} role="alert" accessibilityLiveRegion="polite">
              {s.confirm}
            </Text>
            <OrderButton
              busy={saving}
              disabled={disabled}
              label={s.cancel}
              a11yLabel={[s.cancel, client].filter(Boolean).join(' · ')}
              onPress={() => change({ status: 'cancelled' })}
            />
          </>
        )}
        {form && (
          <OrderButton kind="link" disabled={busy} label={s.back} onPress={() => show(null)} />
        )}
        {error && !error.field && <FieldError message={error.text} />}
      </Card>
    </View>
  );
}
