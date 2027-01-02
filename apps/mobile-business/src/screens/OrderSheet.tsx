import { clockText } from '../american';
import type { PaymentMethod } from '../payment';
import { PaymentMethodPicker } from './PaymentMethodPicker';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type { BusinessApi, Locale, StaffCommissions, VisitReservations } from '../api';
import { addDays, calendarDate, todayIn } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type Item = { name: string; quantity: number; photoId?: string | null };
type Credit = Pick<
  VisitReservations['reservations'][number],
  'saleStaffId' | 'saleStaffName' | 'earnsProductCommission'
>;
type Context = { api: BusinessApi; salon: SalonChoice; t: Dictionary; busy: boolean };
type Choice = { id: string | null; name: string; earns: boolean };

export function orderTime(
  t: Dictionary,
  locale: Locale,
  date: string,
  time: string,
  zone?: string,
  short = false,
) {
  time = clockText(time);
  if (!date) return time;
  const today = todayIn(zone);
  if (date === today) return short ? time : t.day.today.toLowerCase() + ', ' + time;
  return (
    (date === addDays(today, 1) ? t.businessMenu.orders.tomorrow : calendarDate(date, locale)) +
    ' ' +
    time
  );
}

export function OrderPhoto({ api, id }: { api: BusinessApi; id?: string | null }) {
  const [failed, setFailed] = useState<string>();
  return (
    <View style={styles.photo}>
      {id && id !== failed ? (
        <Image
          accessible={false}
          style={styles.photo}
          source={{ uri: api.absoluteUrl('/v1/public/photos/' + encodeURIComponent(id)) }}
          onError={() => setFailed(id)}
        />
      ) : (
        <View style={{ width: 30, height: 8, backgroundColor: colors.parcel, borderRadius: 2 }} />
      )}
    </View>
  );
}

export function OrderSheet({
  title,
  back,
  busy,
  onClose,
  children,
}: {
  title: string;
  back: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessible={false}
          disabled={busy}
          onPress={onClose}
        />
        <View style={styles.sheet} accessibilityViewIsModal testID="order-sheet">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={back}
            disabled={busy}
            style={styles.handle}
            onPress={onClose}
          >
            <View style={{ width: 40, height: 4, backgroundColor: colors.grip, borderRadius: 2 }} />
          </Pressable>
          <ScrollView
            key={title}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 34, gap: 12 }}
          >
            <Text accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Detail({
  label,
  value,
  onPress,
  disabled,
}: {
  label: string;
  value: string;
  onPress?: () => void;
  disabled?: boolean;
}) {
  const description = [label, value].filter(Boolean).join(' · ');
  const content = (
    <>
      <Text style={styles.key}>{label}</Text>
      <Text style={styles.value}>
        {value}
        {onPress ? ' ›' : ''}
      </Text>
    </>
  );
  return onPress ? (
    <Pressable
      style={styles.detail}
      accessibilityRole="button"
      accessibilityLabel={description}
      disabled={disabled}
      onPress={onPress}
    >
      {content}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={description} style={styles.detail}>
      {content}
    </View>
  );
}

function validItems(items: Item[]) {
  return (
    Array.isArray(items) &&
    items.length > 0 &&
    items.every(
      (item) =>
        typeof item?.name === 'string' &&
        item.name.trim() &&
        Number.isSafeInteger(item.quantity) &&
        item.quantity > 0,
    )
  );
}

export function OrderDetails({
  api,
  items,
  client,
  when,
  amount,
  t,
  pickup,
}: {
  api: BusinessApi;
  items: Item[];
  client: string;
  when?: string;
  amount: string;
  t: Dictionary;
  pickup?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const o = t.businessMenu.orders;
  return (
    <>
      {validItems(items) ? (
        items.map((item, index) => {
          const name = item.name.trim();
          const quantity = fill(o.quantity, { n: String(item.quantity) });
          return (
            <View
              key={index}
              accessible
              accessibilityLabel={[name, quantity].filter(Boolean).join(' · ')}
              style={[
                styles.product,
                fontScale >= 1.5 && { flexDirection: 'column', alignItems: 'stretch' },
              ]}
            >
              <OrderPhoto api={api} id={item.photoId} />
              <View style={fontScale >= 1.5 ? undefined : { flex: 1 }}>
                <Text style={styles.name}>{name}</Text>
                <Text style={styles.note}>{quantity}</Text>
              </View>
            </View>
          );
        })
      ) : (
        <ErrorText>{t.error.network}</ErrorText>
      )}
      <Detail label={o.client} value={client} />
      {when && <Detail label={pickup ? o.pickup : o.visit} value={when} />}
      <Detail label={o.pays} value={amount} />
    </>
  );
}

// Content of an OrderSheet that is already open. iOS refuses to present a second
// native Modal while the first is being dismissed.
function StaffPicker({
  api,
  t,
  salon,
  busy,
  credit,
  currentId,
  reserved,
  visitStaffId,
  onSelect,
}: Context & {
  credit: Credit;
  currentId?: string | null;
  reserved?: boolean;
  visitStaffId?: string;
  onSelect: (choice: Choice) => void;
}) {
  const o = t.businessMenu.orders;
  const [staff, setStaff] = useState<StaffCommissions['staff']>();
  const [attempt, retry] = useState(0);
  const [error, setError] = useState('');
  const [selected, select] = useState(currentId === undefined ? credit.saleStaffId : currentId);
  useEffect(() => {
    let active = true;
    setStaff(undefined);
    setError('');
    withNetworkTimeout(api.commissions(salon.orgId, salon.locationId)).then(
      (result) => {
        if (!active) return;
        const rows = result?.staff;
        if (
          !Array.isArray(rows) ||
          !rows.every(
            (row) =>
              typeof row?.staffId === 'string' &&
              row.staffId.trim() &&
              typeof row.displayName === 'string' &&
              row.displayName.trim() &&
              typeof row.active === 'boolean' &&
              Number.isFinite(row.productCommissionPercent),
          )
        ) {
          setError(t.error.network);
          return;
        }
        setStaff(rows);
      },
      (cause) => {
        if (active) setError(errorText(cause, t) || t.error.network);
      },
    );
    return () => {
      active = false;
    };
  }, [api, salon, t, attempt]);
  const options = staff
    ?.filter((s) => s.active || s.staffId === credit.saleStaffId)
    .map((s) => ({ id: s.staffId, name: s.displayName, earns: s.productCommissionPercent > 0 }))
    .sort((a, b) => Number(b.id === credit.saleStaffId) - Number(a.id === credit.saleStaffId));
  const choices: Choice[] = options
    ? [...options, { id: null, name: o.withoutStaff, earns: false }]
    : [];
  const choice = choices.find((c) => c.id === selected);
  return (
    <>
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.retry} onPress={() => retry((n) => n + 1)} />
        </>
      ) : !staff ? (
        <Text style={{ color: colors.text }} role="status">
          {t.loading}
        </Text>
      ) : null}
      {choices.map((c) => {
        const checked = c.id === selected;
        const hint =
          c.id === null
            ? o.noCommission
            : c.id === visitStaffId
              ? o.visitStaff
              : reserved && c.id === credit.saleStaffId
                ? o.recommended
                : undefined;
        return (
          <Pressable
            key={c.id ?? 'none'}
            accessibilityRole="radio"
            accessibilityState={{ checked }}
            accessibilityLabel={[c.name, hint].filter(Boolean).join(' · ')}
            disabled={busy}
            onPress={() => select(c.id)}
            style={styles.detail}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{c.name}</Text>
              {hint && <Text style={styles.note}>{hint}</Text>}
            </View>
            <View style={[styles.radio, checked && styles.checked]} />
          </Pressable>
        );
      })}
      {staff && (
        <Button
          label={o.tabDone}
          disabled={busy || !choice}
          onPress={() => {
            if (choice) onSelect(choice);
          }}
        />
      )}
    </>
  );
}

export function SaleCredit(
  props: Context & {
    credit: Credit;
    visitStaffId?: string;
    onSelect: (id: string | null) => void;
    children?: ReactNode;
    onClose?: () => void;
    title?: string;
  },
) {
  const { credit, salon, t, busy, onSelect } = props;
  const [editing, setEditing] = useState(false);
  const o = t.businessMenu.orders;
  const row =
    credit.saleStaffId !== undefined ? (
      <Detail
        label={o.sale}
        value={credit.saleStaffName ?? o.withoutStaff}
        disabled={busy}
        onPress={salon.role === 'owner' ? () => setEditing(true) : undefined}
      />
    ) : null;
  const close = editing ? () => setEditing(false) : props.onClose;
  // On a visit the row stands alone and only the picker has a window.
  if (!close) return row;
  return (
    <OrderSheet
      title={editing ? o.whose : (props.title ?? o.handed)}
      back={t.shipping.back}
      busy={busy}
      onClose={close}
    >
      {editing ? (
        <StaffPicker
          {...props}
          onSelect={(choice) => {
            setEditing(false);
            if (choice.id !== credit.saleStaffId) onSelect(choice.id);
          }}
        />
      ) : (
        <>
          {props.children}
          {row}
        </>
      )}
    </OrderSheet>
  );
}

export function HandoverSheet(
  props: Context & {
    items: Item[];
    client: string;
    when: string;
    amount: string;
    visitName?: string;
    visitStaffId?: string;
    credit?: Credit;
    onClose: () => void;
    collectPayment?: boolean;
    onHand?: (saleStaffId?: string | null, method?: PaymentMethod) => void;
    onCancel?: () => void;
    children?: ReactNode;
  },
) {
  const { t, salon, busy, credit, onClose, onHand, onCancel } = props;
  const o = t.businessMenu.orders;
  const [choice, choose] = useState<Choice>();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const name =
    choice?.name ??
    credit?.saleStaffName ??
    (credit?.saleStaffId === null ? o.withoutStaff : props.visitName);
  const picking = editing && credit;
  const earns = choice?.earns ?? credit?.earnsProductCommission;
  return (
    <OrderSheet
      title={picking ? o.whose : o.handTitle}
      back={t.shipping.back}
      busy={busy}
      onClose={picking ? () => setEditing(false) : onClose}
    >
      {picking ? (
        <StaffPicker
          {...props}
          credit={credit}
          reserved
          currentId={choice?.id}
          onSelect={(next) => {
            choose(next);
            setEditing(false);
          }}
        />
      ) : (
        <>
          <OrderDetails {...props} pickup={!credit} />
          {credit && name && (
            <Detail
              label={o.sale}
              value={name}
              disabled={busy || confirm}
              onPress={
                onHand && salon.role === 'owner' && credit.saleStaffId !== undefined
                  ? () => setEditing(true)
                  : undefined
              }
            />
          )}

          {confirm && onCancel ? (
            <>
              <Text style={{ color: colors.text }} role="alert">
                {t.shipping.confirm}
              </Text>
              <Button label={o.cancel} disabled={busy} onPress={onCancel} />
              <Button
                label={t.shipping.back}
                kind="link"
                disabled={busy}
                onPress={() => setConfirm(false)}
              />
            </>
          ) : (
            <>
              {credit && onHand && (
                <Text style={styles.note}>
                  {o.visitPayment}
                  {earns && name ? ' ' + fill(o.commission, { name }) : ''}
                </Text>
              )}
              {props.children}
              {props.collectPayment && (
                <PaymentMethodPicker t={t} value={method} onChange={setMethod} disabled={busy} />
              )}
              {onHand && (
                <Button
                  label={o.confirmHand}
                  disabled={busy || !validItems(props.items) || (props.collectPayment && !method)}
                  // Keep Button’s press lock until the parent can render its busy state.
                  onPress={async () =>
                    onHand(
                      choice && choice.id !== credit?.saleStaffId ? choice.id : undefined,
                      method ?? undefined,
                    )
                  }
                />
              )}
              {onCancel && (
                <Button
                  kind="link"
                  label={o.cancel}
                  disabled={busy}
                  onPress={() => setConfirm(true)}
                />
              )}
            </>
          )}
        </>
      )}
    </OrderSheet>
  );
}

const styles = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '94%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  handle: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  title: { fontSize: 20, fontWeight: '800', color: colors.ink },
  photo: {
    width: 52,
    height: 52,
    borderRadius: 10,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  product: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  note: { fontSize: 14, color: colors.muted },
  detail: {
    borderTopColor: colors.line,
    borderTopWidth: 1,
    paddingTop: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    maxWidth: '100%',
  },
  key: { fontSize: 16, color: colors.muted, maxWidth: '100%' },
  value: { minWidth: 0, fontSize: 16, color: colors.ink, fontWeight: '700', maxWidth: '100%' },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.ring },
  checked: { borderWidth: 7, borderColor: colors.accent },
}));
