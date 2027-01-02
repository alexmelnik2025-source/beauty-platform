import {
  useContext,
  useSyncExternalStore,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { Platform, Text, TextInput, useWindowDimensions, View } from 'react-native';
import {
  ApiError,
  type AppointmentDetail,
  type BusinessApi,
  type Locale,
  type VisitCoupons,
} from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { couponCode, couponErrorText, hasCoupons } from '../visitCoupons';
import { OfflineBanner } from '../OfflineBanner';
import { BusinessNetworkContext, Button, Card, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import { themedStyles } from '../theme';

function validVisitAmount(value: number | null) {
  return value === null || (Number.isSafeInteger(value) && value >= 0);
}

function checkedOffers(data: VisitCoupons) {
  const validTierProblem = (problem: unknown) =>
    problem === null || problem === 'NO_DISCOUNT' || problem === 'NOT_COMBINABLE';
  const validCoupon = (item: VisitCoupons['applied'][number]) =>
    typeof item?.id === 'string' &&
    item.id.trim() &&
    typeof item.code === 'string' &&
    item.code.trim() &&
    typeof item.name === 'string' &&
    validVisitAmount(item.discountGrosze);
  const { tier, applied, available } = data;
  if (
    !Array.isArray(applied) ||
    !applied.every(validCoupon) ||
    !Array.isArray(available) ||
    !available.every(
      (item) =>
        validCoupon(item) &&
        (validTierProblem(item.problem) ||
          item.problem === 'EXPIRED' ||
          item.problem === 'NOT_FOR_SERVICE'),
    ) ||
    (tier !== null &&
      (typeof tier?.name !== 'string' ||
        typeof tier.applied !== 'boolean' ||
        !Number.isInteger(tier.discountPercent) ||
        tier.discountPercent < 0 ||
        tier.discountPercent > 100 ||
        !validVisitAmount(tier.discountGrosze) ||
        !validTierProblem(tier.problem)))
  ) {
    throw new Error('Incomplete visit coupons');
  }
  return data;
}

function checkVisit(next: AppointmentDetail, id: string) {
  if (
    next?.id !== id ||
    !Number.isSafeInteger(next.version) ||
    !validVisitAmount(next.priceGrosze) ||
    !validVisitAmount(next.discountGrosze)
  ) {
    throw new Error('Incomplete visit');
  }
}

const couponCache = new SalonReadCache<VisitCoupons>();
const uncertainCoupons = new WeakMap<SalonChoice, Map<string, string | undefined>>();
const completedWhileAway = new WeakMap<SalonChoice, Map<string, AppointmentDetail>>();

interface Props {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  visit: AppointmentDetail;
  onVisit: (visit: AppointmentDetail) => void;
}

/**
 * Task 343: "Kupony i rabat klienta" in the visit card — the client's tier discount, the coupons
 * used (with "Zdejmij") and the other unused ones with what each takes off or why it cannot be
 * used, plus a field for the code the client shows. Price, service and applied discounts determine the available offers.
 */
export function VisitCouponsSection(props: Props) {
  const key = JSON.stringify([props.salon.orgId, props.salon.locationId, props.visit.id]);
  return <VisitCouponsCard key={key} {...props} />;
}

function VisitCouponsCard(props: Props) {
  const { api, t, salon, visit } = props;
  const c = t.visit.coupons;
  const [coupons, setCoupons] = useState<VisitCoupons | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const [readFailure, setReadFailure] = useState<{ cause: unknown; attempt: number } | null>(null);
  const draftKey = `visitCoupons.${visit.id}.code`;
  // The field handles typing locally. A successful list or code action clears the matching input.
  const [, setCode] = useFormDraft(draftKey, '');
  const [codeReset, setCodeReset] = useState(0);
  const submitting = useRef(false);
  const [writing, setWriting] = useState(false);
  const [checking, setChecking] = useState(false);
  const busy = writing || checking;
  const [note, setNote] = useState<{ text: string; bad: boolean; couponId?: string } | null>(null);

  const { orgId, locationId } = salon;
  const scope = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => controller.abort();
  }, [api, orgId, locationId, visit.id]);

  // Attendance and tips change the visit version without changing these offers.
  const offersKey = JSON.stringify([
    visit.id,
    visit.customer?.id,
    visit.service?.id,
    visit.priceGrosze,
    visit.discountGrosze,
    visit.tierDiscount,
    visit.coupons,
  ]);
  const syncVisit = useEffectEvent(() => {
    const updates = completedWhileAway.get(salon);
    const updated = updates?.get(visit.id);
    updates?.delete(visit.id);
    if (updated && updated.version > visit.version) props.onVisit(updated);
  });
  const acceptVisit = useEffectEvent((next: AppointmentDetail) => {
    if (next.version > visit.version) props.onVisit(next);
  });
  useEffect(() => {
    let alive = true;
    let reusable = false;
    pendingCouponWrites
      .waitFor(salon, visit.id)
      .then(async () => {
        if (!alive) return;
        syncVisit();
        const pending = uncertainCoupons.get(salon);
        if (pending?.has(visit.id)) {
          const latest = await withNetworkTimeout(api.appointment(orgId, locationId, visit.id));
          if (!alive) return;
          checkVisit(latest, visit.id);
          acceptVisit(latest);
        }
        const data = await couponCache.read(
          salon,
          () =>
            withNetworkTimeout(api.visitCoupons(orgId, locationId, visit.id)).then(checkedOffers),
          offersKey,
        );
        if (!alive) return;
        const submitted = pending?.get(visit.id);
        if (submitted && data.applied.some((item) => couponCode(item.code) === submitted)) {
          setCode((current) => (couponCode(current) === submitted ? '' : current));
          setNote({ text: c.applied, bad: false });
        }
        pending?.delete(visit.id);
        reusable = hasCoupons(data);
        setCoupons(data);
        setChecking(false);
        setReadFailure(null);
      })
      .catch((cause: unknown) => {
        if (alive) setReadFailure({ cause, attempt: readAttempt });
      });
    return () => {
      alive = false;
      // A client can claim their first coupon elsewhere without changing this visit.
      if (!reusable) couponCache.clear(salon);
    };
  }, [
    api,
    salon,
    orgId,
    locationId,
    visit.id,
    offersKey,
    codeReset,
    readAttempt,
    c.applied,
    setCode,
  ]);

  const money = (grosze: number) => formatPrice(grosze, salon.currency, props.locale);

  async function run(
    action: () => Promise<AppointmentDetail>,
    done: string,
    applied?: { code: string; couponId?: string; onError?: (text: string) => void },
  ) {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || checking || submitting.current) return;
    submitting.current = true;
    setWriting(true);
    setNote(null);
    try {
      const next = await pendingCouponWrites.track(
        salon,
        visit.id,
        action().then((updated) => {
          checkVisit(updated, visit.id);
          // Every coupon or tier change increments the visit version.
          if (updated.version <= visit.version) throw new Error('Unconfirmed visit discount');
          couponCache.clear(salon);
          if (applied) setCode((current) => (couponCode(current) === applied.code ? '' : current));
          // A reopened card may have loaded the previous visit version while this write was pending.
          if (signal.aborted) {
            const updates = completedWhileAway.get(salon) ?? new Map<string, AppointmentDetail>();
            updates.set(visit.id, updated);
            completedWhileAway.set(salon, updates);
          }
          return updated;
        }),
      );
      if (signal.aborted) return;
      props.onVisit(next);
      setNote({ text: done, bad: false });
      setCodeReset((n) => n + 1);
    } catch (e) {
      const message = couponErrorText(e, t) ?? errorText(e, t);
      if (!(e instanceof ApiError) || e.status < 400 || e.status === 408 || e.status >= 500) {
        couponCache.clear(salon);
        const pending = uncertainCoupons.get(salon) ?? new Map<string, string | undefined>();
        pending.set(visit.id, applied?.code);
        uncertainCoupons.set(salon, pending);
        if (signal.aborted) return;
        setChecking(true);
        setNote({ text: t.error.network, bad: true, couponId: applied?.couponId });
        setReadAttempt((n) => n + 1);
      } else if (signal.aborted) return;
      else if (applied?.onError) applied.onError(message);
      else setNote({ text: message, bad: true, couponId: applied?.couponId });
    } finally {
      submitting.current = false;
      if (!signal.aborted) setWriting(false);
    }
  }

  if (readFailure) {
    return (
      <Card>
        <View style={styles.form} testID="visit-coupons">
          <VisitReadError
            title={c.title}
            message={errorText(readFailure.cause, t) || t.error.network}
            refresh={t.day.refresh}
            retrying={readFailure.attempt !== readAttempt}
            onRetry={() => setReadAttempt(readAttempt + 1)}
          />
        </View>
      </Card>
    );
  }
  if (!coupons) return null;
  if (!hasCoupons(coupons) && !note) {
    return null;
  }
  const tier = coupons.tier;
  const at = [salon.orgId, salon.locationId, visit.id, visit.version] as const;

  return (
    <Card>
      <Text style={styles.label} role="heading">
        {c.title}
      </Text>
      <Text style={styles.muted}>{c.hint}</Text>

      {tier ? (
        <View style={styles.item}>
          <Text style={styles.value}>
            {tier.applied ? '✓ ' : ''}
            {fill(c.tier, { name: tier.name, percent: String(tier.discountPercent) })}
            {tier.discountGrosze !== null
              ? ` · ${fill(c.off, { amount: money(tier.discountGrosze) })}`
              : ''}
          </Text>
          {tier.problem && !tier.applied ? (
            <Text style={styles.muted}>{c.problem[tier.problem]}</Text>
          ) : null}
          {tier.applied ? (
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={c.removeTier}
                busy={busy}
                onPress={() => void run(() => api.setTierDiscount(...at, false), c.removed)}
              />
            </View>
          ) : tier.problem ? null : (
            <View style={styles.row}>
              <Button
                label={c.useTier}
                busy={busy}
                onPress={() => void run(() => api.setTierDiscount(...at, true), c.applied)}
              />
            </View>
          )}
        </View>
      ) : null}

      {coupons.applied.map((coupon) => (
        <View key={coupon.id} style={styles.item}>
          <Text style={styles.value}>
            {fill(c.used, { name: coupon.name })} <Text style={styles.muted}>{coupon.code}</Text>
            {coupon.discountGrosze !== null
              ? ` · ${fill(c.off, { amount: money(coupon.discountGrosze) })}`
              : ''}
          </Text>
          <View style={styles.row}>
            <Button
              kind="secondary"
              label={c.remove}
              a11yLabel={fill(c.removeOne, { code: coupon.code })}
              busy={busy}
              onPress={() => void run(() => api.removeVisitCoupon(...at, coupon.id), c.removed)}
            />
          </View>
        </View>
      ))}

      {coupons.available.map((coupon) => (
        <View key={coupon.id} style={styles.item}>
          <Text style={styles.value}>
            {coupon.name} <Text style={styles.muted}>{coupon.code}</Text>
            {coupon.problem ? (
              <Text style={styles.muted}> · {c.problem[coupon.problem]}</Text>
            ) : null}
          </Text>
          {coupon.problem ? null : (
            <View style={styles.row}>
              <Button
                label={
                  coupon.discountGrosze !== null
                    ? `${c.use} ${fill(c.off, { amount: money(coupon.discountGrosze) })}`
                    : c.use
                }
                a11yLabel={fill(c.useOne, { code: coupon.code })}
                busy={busy}
                onPress={() =>
                  void run(() => api.applyVisitCoupon(...at, { couponId: coupon.id }), c.applied, {
                    code: coupon.code,
                    couponId: coupon.id,
                  })
                }
              />
            </View>
          )}
          {note?.couponId === coupon.id ? <ErrorText>! {note.text}</ErrorText> : null}
        </View>
      ))}

      <CouponCodeForm
        key={codeReset}
        c={c}
        busy={busy}
        draftKey={draftKey}
        onApply={(code, onError) =>
          void run(() => api.applyVisitCoupon(...at, { code }), c.applied, { code, onError })
        }
      />

      {note && !coupons.available.some((item) => item.id === note.couponId) ? (
        note.bad ? (
          <CouponWriteError message={note.text} t={t} checking={checking} />
        ) : (
          <Text role="status" style={styles.info}>
            {note.text}
          </Text>
        )
      ) : null}

      {visit.priceGrosze !== null && visit.discountGrosze ? (
        <Text style={styles.total}>
          {fill(c.toPay, { amount: money(Math.max(0, visit.priceGrosze - visit.discountGrosze)) })}
        </Text>
      ) : null}
    </Card>
  );
}

// A successful reconciliation clears the app-wide notice even when the write
// never reached the server. Keep that failure at the action until the next attempt.
function CouponWriteError({
  message,
  t,
  checking,
}: {
  message: string;
  t: Dictionary;
  checking: boolean;
}) {
  const network = useContext(BusinessNetworkContext);
  const notice = useSyncExternalStore(
    network?.subscribe ?? noSubscription,
    network?.snapshot ?? noNotice,
  );
  if (message === t.error.network && !checking && !notice)
    return <OfflineBanner t={t} notice={{}} />;
  return <ErrorText>{message}</ErrorText>;
}

const noSubscription = () => () => {};
const noNotice = () => null;

export function VisitReadError(props: {
  title: string;
  message: string;
  refresh: string;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <>
      <Text role="heading" aria-level={3} style={styles.label}>
        {props.title}
      </Text>
      <ErrorText>{props.message}</ErrorText>
      <Button
        kind="secondary"
        label={props.refresh}
        a11yLabel={`${props.refresh}: ${props.title}`}
        disabled={props.retrying}
        onPress={props.onRetry}
      />
    </>
  );
}

function CouponCodeForm({
  c,
  busy,
  draftKey,
  onApply,
}: {
  c: Dictionary['visit']['coupons'];
  busy: boolean;
  draftKey: string;
  onApply: (code: string, onError: (text: string) => void) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const [code, setCode] = useFormDraft(draftKey, '');
  const [error, setError] = useState('');
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (error && !busy) input.current?.focus();
  }, [error, busy]);
  function apply() {
    if (busy) return;
    const typed = couponCode(code);
    if (!typed) {
      setError(code.trim() ? c.error.notFound : c.code);
      return;
    }
    setError('');
    onApply(typed, setError);
  }
  return (
    <View style={styles.form}>
      <Text style={styles.label}>{c.code}</Text>
      <TextInput
        ref={input}
        onSubmitEditing={apply}
        accessibilityLabel={c.code}
        accessibilityHint={error || undefined}
        aria-invalid={!!error}
        aria-describedby={error ? 'visit-coupon-error' : undefined}
        multiline
        scrollEnabled={false}
        numberOfLines={Platform.OS === 'web' || fontScale <= 1 ? 2 : undefined}
        blurOnSubmit
        returnKeyType="done"
        autoCapitalize="characters"
        autoCorrect={false}
        editable={!busy}
        value={code}
        onChangeText={(value) => {
          setCode(value.replace(/[\r\n]/g, ''));
          setError('');
        }}
        maxLength={24}
        style={[styles.input, !!error && styles.invalid]}
      />
      {error ? (
        <View nativeID="visit-coupon-error">
          <ErrorText>! {error}</ErrorText>
        </View>
      ) : null}
      <Button kind="secondary" label={c.useCode} busy={busy} onPress={apply} />
    </View>
  );
}

/** A reopened section waits for this visit's in-flight writes before reading its data and draft. */
export class PendingVisitWrites {
  private bySalon = new WeakMap<SalonChoice, Map<string, Promise<void>>>();

  waitFor(salon: SalonChoice, visitId: string): Promise<void> {
    return this.bySalon.get(salon)?.get(visitId) ?? Promise.resolve();
  }

  track<T>(salon: SalonChoice, visitId: string, operation: Promise<T>): Promise<T> {
    const visits = this.bySalon.get(salon) ?? new Map<string, Promise<void>>();
    this.bySalon.set(salon, visits);
    const finished = Promise.allSettled([visits.get(visitId), operation]).then(() => {
      if (visits.get(visitId) === finished) visits.delete(visitId);
    });
    visits.set(visitId, finished);
    return operation;
  }
}

const pendingCouponWrites = new PendingVisitWrites();

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  value: { fontSize: 16, color: colors.ink },
  total: { fontSize: 17, fontWeight: '700', color: colors.ink, marginTop: 6 },
  muted: { color: colors.muted, fontSize: 14 },
  info: { color: colors.success, fontSize: 15 },
  item: { gap: 6, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line },
  form: { gap: 6 },
  invalid: { borderColor: colors.danger },
  input: {
    minHeight: 44,
    minWidth: 44,
    ...Platform.select({ web: { fieldSizing: 'content', minBlockSize: 'calc(2lh + 26px)' } }),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
}));
