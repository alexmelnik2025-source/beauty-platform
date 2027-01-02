import { useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { firstRefundDay, refundAmounts, returnRows } from '../../../shared/orderReturns';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type OrderReturn,
  type OrderReturns,
  type ReturnAction,
  type ShippingOrder,
} from '../api';
import { visitMoney } from '../checkout';
import { addDays, calendarDate, todayIn } from '../day';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { orderReturnWords } from '../orderReturnWords';
import { themedStyles } from '../theme';
import { parseTillAmount } from '../tillCheck';
import { cashInput } from '../tillClose';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';

type Shared = { api: BusinessApi; salon: SalonChoice; t: Dictionary; locale: Locale };
const REASON_MAX = 2000;

function checked(result: { orders: OrderReturns[] }) {
  if (
    !Array.isArray(result?.orders) ||
    result.orders.some(
      (order) =>
        typeof order?.orderId !== 'string' ||
        !Array.isArray(order.items) ||
        !Array.isArray(order.returns) ||
        order.returns.some((claim) => typeof claim?.id !== 'string' || !Array.isArray(claim.items)),
    )
  )
    throw new Error('Invalid returns');
  return result.orders;
}

/**
 * N51: returns and complaints beside the orders, for whoever runs the shop. The name and the
 * contacts come from the list of orders, where the server has left out what this person may not
 * see; the returns themselves carry none.
 */
export function OrderReturnsSection({
  open,
  orders,
  ...shared
}: Shared & { open: boolean; orders: readonly ShippingOrder[] | null }) {
  const { api, salon, t, locale } = shared;
  const w = orderReturnWords[locale];
  const [rows, setRows] = useState<OrderReturns[]>();
  const [failure, fail] = useState('');
  const [revision, reload] = useState(0);
  useEffect(() => {
    const read = screenRead(() => reload((n) => n + 1));
    withNetworkTimeout(
      api.orderReturns(salon.orgId, salon.locationId, read.signal),
      read.signal,
    ).then(
      (result) => {
        if (read.signal.aborted) return;
        try {
          setRows(checked(result));
          fail('');
        } catch (error) {
          fail(errorText(error, t));
        }
      },
      (error: unknown) => {
        // A server older than returns has none to show.
        if (!read.signal.aborted && !(error instanceof ApiError && error.status === 404))
          fail(errorText(error, t));
      },
    );
    return () => read.abort();
  }, [api, salon, t, revision]);

  const shown = returnRows(rows ?? [], open);
  if (!shown.length && !failure) return null;
  return (
    <View role="group" accessibilityLabel={w.title} style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={s.section}>
        {w.title + (open && shown.length ? ' · ' + shown.length : '')}
      </Text>
      {!!failure && (
        <>
          <ErrorText>{failure}</ErrorText>
          <Button kind="link" label={t.retry} onPress={() => reload((n) => n + 1)} />
        </>
      )}
      {shown.map(({ order, claim }) => (
        <ReturnCard
          key={claim.id + claim.status}
          {...shared}
          order={order}
          claim={claim}
          buyer={orders?.find((row) => row.id === order.orderId)}
          onChanged={(updated) => {
            setRows((list) =>
              list?.map((row) =>
                row.orderId === updated.orderId
                  ? { ...row, returns: row.returns.map((c) => (c.id === updated.id ? updated : c)) }
                  : row,
              ),
            );
            reload((n) => n + 1);
          }}
          onStale={() => reload((n) => n + 1)}
        />
      ))}
    </View>
  );
}

function ReturnCard({
  api,
  salon,
  t,
  locale,
  order,
  claim,
  buyer,
  onChanged,
  onStale,
}: Shared & {
  order: OrderReturns;
  claim: OrderReturn;
  buyer?: ShippingOrder;
  onChanged: (claim: OrderReturn) => void;
  onStale: () => void;
}) {
  const w = orderReturnWords[locale];
  const today = todayIn(order.timezone);
  const firstDay = firstRefundDay(order) ?? today;
  const { most, offered } = refundAmounts(order, claim);
  const [form, setForm] = useState<'reject' | 'receive' | 'refund'>();
  const [reason, setReason] = useState('');
  const [resale, setResale] = useState<Record<string, number>>({});
  const [amount, setAmount] = useState(cashInput(offered));
  const [day, setDay] = useState(today);
  const [invalid, setInvalid] = useState(false);
  const [failure, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const money = (grosze: number) => visitMoney(grosze, order.currency, locale, true);
  const paid = order.status === 'delivered';
  const number = '#' + order.orderId.slice(0, 8).toUpperCase();
  const name = (id: string) => order.items.find((item) => item.orderItemId === id)?.name ?? '—';

  async function decide(action: ReturnAction) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    fail('');
    try {
      const updated = await withNetworkTimeout(
        api.decideReturn(salon.orgId, salon.locationId, claim, action),
      );
      if (updated?.id !== claim.id || updated.status !== action.status)
        throw new Error('Unconfirmed decision');
      onChanged(updated);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'INVALID_RETURN') {
        fail(w.changed);
        onStale();
      } else fail(errorText(error, t));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function show(next?: typeof form) {
    setForm(next);
    setInvalid(false);
    fail('');
  }

  const status = {
    submitted: w.submitted,
    accepted: w.accepted,
    received: paid ? w.received : w.returned,
    refunded: fill(w.refunded, {
      amount: money(claim.refundGrosze ?? 0),
      date: claim.refundDate ? calendarDate(claim.refundDate.slice(0, 10), locale) : '',
    }),
    rejected: w.rejected,
  }[claim.status];

  return (
    <View role="group" accessibilityLabel={w[claim.kind] + ' · ' + number}>
      <Card>
        <Text style={s.title}>{w[claim.kind]}</Text>
        <Text style={s.muted}>
          {[number, buyer?.name, buyer?.phone, buyer?.email].filter(Boolean).join(' · ')}
        </Text>
        {claim.items.map((line) => (
          <Text key={line.orderItemId} style={s.text}>
            {name(line.orderItemId)} × {line.quantity}
          </Text>
        ))}
        {!!claim.description && <Text style={s.text}>{claim.description}</Text>}
        {claim.photoSlots.length > 0 && (
          <View style={s.photos}>
            {claim.photoSlots.map((slot) => (
              <ReturnPhoto
                key={slot}
                api={api}
                salon={salon}
                claim={claim}
                slot={slot}
                label={fill(w.photo, { n: String(slot) })}
                failed={w.photoError}
              />
            ))}
          </View>
        )}
        <Text role="status" style={[s.title, claim.status === 'refunded' && s.good]}>
          {status}
        </Text>
        {!!claim.rejectionReason && <Text style={s.text}>{claim.rejectionReason}</Text>}

        {!form && claim.status === 'submitted' && (
          <Button label={w.accept} busy={busy} onPress={() => decide({ status: 'accepted' })} />
        )}
        {!form && claim.status === 'accepted' && (
          <Button label={w.arrived} disabled={busy} onPress={() => show('receive')} />
        )}
        {!form && claim.status === 'received' && paid && (
          <Button label={w.refund} disabled={busy} onPress={() => show('refund')} />
        )}
        {claim.status === 'received' && !paid && <Text style={s.muted}>{w.unpaid}</Text>}
        {!form && (claim.status === 'submitted' || claim.status === 'accepted') && (
          <Button
            kind="secondary"
            label={w.reject}
            disabled={busy}
            onPress={() => show('reject')}
          />
        )}

        {form === 'reject' && (
          <>
            <Text style={s.title}>{w.reason}</Text>
            <FormField
              accessibilityLabel={w.reason}
              multiline
              maxLength={REASON_MAX}
              editable={!busy}
              value={reason}
              onChangeText={(text) => {
                setReason(text);
                setInvalid(false);
              }}
              error={invalid ? t.day.tillMoveReasonRequired : undefined}
              style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]}
            />
            <Text style={s.muted}>{w.reasonHint}</Text>
            <Button
              label={w.reject}
              busy={busy}
              onPress={() => {
                const rejectionReason = reason.trim();
                if (!rejectionReason) setInvalid(true);
                else return decide({ status: 'rejected', rejectionReason });
              }}
            />
          </>
        )}
        {form === 'receive' && (
          <>
            <Text style={s.title}>{w.resale}</Text>
            {claim.items.map((line) => {
              const pieces = resale[line.orderItemId] ?? 0;
              const change = (next: number) => setResale({ ...resale, [line.orderItemId]: next });
              return (
                <View key={line.orderItemId} style={s.stepper}>
                  <Text style={[s.text, s.name]}>{name(line.orderItemId)}</Text>
                  <Step
                    label={w.fewer + ': ' + name(line.orderItemId)}
                    sign="−"
                    disabled={busy || pieces === 0}
                    onPress={() => change(pieces - 1)}
                  />
                  <Text style={s.title} accessibilityLiveRegion="polite">
                    {pieces} / {line.quantity}
                  </Text>
                  <Step
                    label={w.more + ': ' + name(line.orderItemId)}
                    sign="+"
                    disabled={busy || pieces === line.quantity}
                    onPress={() => change(pieces + 1)}
                  />
                </View>
              );
            })}
            <Text style={s.muted}>{w.resaleHint}</Text>
            <Button
              label={w.arrived}
              busy={busy}
              onPress={() =>
                decide({
                  status: 'received',
                  resellable: claim.items.flatMap(({ orderItemId }) =>
                    resale[orderItemId] ? [{ orderItemId, quantity: resale[orderItemId] }] : [],
                  ),
                })
              }
            />
          </>
        )}
        {form === 'refund' && (
          <>
            <Text style={s.title}>{w.amount}</Text>
            <FormField
              accessibilityLabel={w.amount}
              keyboardType="decimal-pad"
              editable={!busy}
              value={amount}
              onChangeText={(text) => {
                setAmount(text);
                setInvalid(false);
              }}
              error={invalid ? fill(w.badAmount, { amount: money(most) }) : undefined}
              style={s.input}
            />
            <Text style={s.title}>{w.day}</Text>
            <View style={s.stepper}>
              <Step
                label={w.earlier}
                sign="‹"
                disabled={busy || day <= firstDay}
                onPress={() => setDay(addDays(day, -1))}
              />
              <Text style={[s.title, s.day]} accessibilityLiveRegion="polite">
                {day === today ? t.day.today : calendarDate(day, locale)}
              </Text>
              <Step
                label={w.later}
                sign="›"
                disabled={busy || day >= today}
                onPress={() => setDay(addDays(day, 1))}
              />
            </View>
            <Text style={s.muted}>{w.refundHint}</Text>
            <Button
              label={w.refund}
              busy={busy}
              onPress={() => {
                const refundGrosze = parseTillAmount(amount);
                if (!refundGrosze || refundGrosze > most) setInvalid(true);
                else return decide({ status: 'refunded', refundDate: day, refundGrosze });
              }}
            />
          </>
        )}
        {form && (
          <Button kind="link" label={t.shipping.back} disabled={busy} onPress={() => show()} />
        )}
        {!!failure && <ErrorText>{failure}</ErrorText>}
      </Card>
    </View>
  );
}

function Step(props: { label: string; sign: string; disabled: boolean; onPress: () => void }) {
  return (
    <Button
      kind="secondary"
      compact
      label={props.sign}
      a11yLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
    />
  );
}

/** A tap makes the photo as wide as the card, a second one small again. */
function ReturnPhoto({
  api,
  salon,
  claim,
  slot,
  label,
  failed,
}: Pick<Shared, 'api' | 'salon'> & {
  claim: OrderReturn;
  slot: number;
  label: string;
  failed: string;
}) {
  const [uri, setUri] = useState<string>();
  const [broken, setBroken] = useState(false);
  const [large, setLarge] = useState(false);
  const { id, orderId } = claim;
  const { orgId, locationId } = salon;
  useEffect(() => {
    const request = new AbortController();
    withNetworkTimeout(
      api.returnPhoto(orgId, locationId, { id, orderId }, slot, request.signal),
      request.signal,
    )
      .then(
        (photo) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error('Unreadable photo'));
            reader.readAsDataURL(photo);
          }),
      )
      .then(
        (data) => {
          if (!request.signal.aborted) setUri(data);
        },
        () => {
          if (!request.signal.aborted) setBroken(true);
        },
      );
    return () => request.abort();
  }, [api, orgId, locationId, id, orderId, slot]);
  if (broken) return <ErrorText>{failed}</ErrorText>;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      aria-expanded={large}
      disabled={!uri}
      onPress={() => setLarge(!large)}
      style={large ? { width: '100%' } : undefined}
    >
      <Image
        source={uri ? { uri } : undefined}
        resizeMode={large ? 'contain' : 'cover'}
        style={[s.photo, large && { width: '100%', height: 360 }]}
      />
    </Pressable>
  );
}

const s = themedStyles(() => ({
  section: { marginTop: 6, fontWeight: '700', fontSize: 15, color: colors.muted },
  title: { fontWeight: '700', fontSize: 16, color: colors.ink },
  text: { fontSize: 15, color: colors.text },
  muted: { fontSize: 14, color: colors.muted },
  good: { color: colors.success },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photo: { width: 84, height: 84, borderRadius: 10, backgroundColor: colors.soft },
  stepper: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  day: { flexGrow: 1, textAlign: 'center' },
  input: {
    padding: 12,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    color: colors.ink,
    fontSize: 16,
  },
}));
