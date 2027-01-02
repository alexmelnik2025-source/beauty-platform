import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import { memo, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type LoyaltyAccount } from '../api';
import {
  checkAdjustment,
  type AdjustmentCheck,
  bonusErrorText,
  cancellableCoupons,
  parseAdjustment,
  showBonusCard,
} from '../clientBonus';
import { formatPrice } from '../day';
import { dateIn } from '../clients';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { accountIn, operationLine } from '../loyalty';
import { Button, Card, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

// Missing history cannot be treated as empty when verifying a pending adjustment.
function usableAccount(account: LoyaltyAccount, customerId: string) {
  return (
    account?.customer?.id === customerId &&
    Number.isFinite(account.balance) &&
    Number.isFinite(account.lifetimeEarned) &&
    Array.isArray(account.coupons) &&
    account.coupons.every((coupon) => coupon != null) &&
    Array.isArray(account.transactions) &&
    account.transactions.every(
      (entry) =>
        typeof entry?.id === 'string' &&
        entry.id.trim().length > 0 &&
        Number.isFinite(entry.points) &&
        Number.isFinite(entry.balanceAfter) &&
        typeof entry.createdAt === 'string' &&
        Number.isFinite(Date.parse(entry.createdAt)),
    )
  );
}

async function readAccount(request: Promise<LoyaltyAccount>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Account refresh timed out')), 10000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The salon balance, existing coupons, manual adjustments and operation history. */
export const ClientBonusSection = memo(function ClientBonusSection(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  customerId: string;
  timeZone: string;
  account: LoyaltyAccount;
  readProgram?: (orgId: string) => ReturnType<BusinessApi['loyaltyProgram']>;
  onWrite?: () => void;
  onAccount: (account: LoyaltyAccount) => void;
}) {
  const { api, t, salon, customerId, readProgram } = props;
  const account = accountIn(props.account, salon.currency);
  const others = (props.account?.accounts ?? []).filter(
    (a) => a.currency !== account.currency && a.balance > 0,
  );
  const c = t.clients;
  const b = c.bonus;
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState<{ text: string; attempt: number } | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [adjust, setAdjust] = useFormDraft<{
    points: string;
    reason: string;
    check?: AdjustmentCheck;
    retry?: { key: string; points: number; reason: string };
  } | null>(
    // A sum typed in one currency must not be added in another.
    `clientBonus.${salon.orgId}.${customerId}.adjust${(account?.currency ?? 'PLN') === 'PLN' ? '' : '.' + account.currency}`,
    null,
  );
  const [adjustProblem, setAdjustProblem] = useState<'points' | 'reason' | 'balance' | null>(null);
  const [busy, setBusy] = useState(false);
  const actionPending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const [problem, setProblem] = useState<{ target: string; text: string } | null>(null);
  const [reloadError, setReloadError] = useState('');
  const [cancelled, setCancelled] = useState<string | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    let alive = true;
    void (readProgram ? readProgram(salon.orgId) : api.loyaltyProgram(salon.orgId)).then(
      (program) => {
        if (!alive) return;
        if (typeof program?.enabled !== 'boolean') {
          setEnabled(null);
          setLoadError({ text: t.error.generic, attempt });
          return;
        }
        setLoadError(null);
        setEnabled(program.enabled);
      },
      (cause: unknown) =>
        alive && setLoadError({ text: errorText(cause, t) || t.offline.title, attempt }),
    );
    return () => {
      alive = false;
    };
  }, [api, salon.orgId, readProgram, attempt, t]);

  async function run(action: () => Promise<void>) {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      actionPending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function message(cause: unknown) {
    return bonusErrorText(cause, t) ?? (errorText(cause, t) || t.offline.title);
  }

  async function reload(draft?: NonNullable<typeof adjust>, couponId?: string) {
    try {
      // Offline reads may wait for the global retry banner indefinitely.
      // Let the account offer its own read-only refresh as well.
      const fresh = await readAccount(api.loyaltyAccount(salon.orgId, customerId));
      if (!alive.current) return;
      if (!usableAccount(fresh, customerId)) throw new ApiError(502, 'Incomplete loyalty account');
      props.onAccount(fresh);
      setReloadError('');
      if (
        couponId &&
        fresh.coupons.some((item) => item.id === couponId && item.status === 'cancelled')
      ) {
        setProblem(null);
        setNote(b.cancelled);
      }
      if (!draft?.check) return;
      const status = checkAdjustment(draft.check, accountIn(fresh, salon.currency));
      if (status === 'unknown') {
        setProblem({ target: 'adjust', text: b.changed });
        return;
      }
      setAdjust((current) =>
        current !== draft ? current : status === 'applied' ? null : { ...draft, check: undefined },
      );
      if (status === 'applied') {
        setProblem(null);
        setNote(b.adjusted);
      }
    } catch (cause) {
      if (!alive.current) return;
      if (draft) setProblem({ target: 'adjust', text: message(cause) });
      else setReloadError(message(cause));
    }
  }

  function cancelCoupon(coupon: LoyaltyAccount['coupons'][number]) {
    void run(async () => {
      setProblem(null);
      try {
        props.onWrite?.();
        await api.cancelLoyaltyCoupon(salon.orgId, coupon.id, coupon.version);
      } catch (cause) {
        if (!alive.current) return;
        setProblem({ target: coupon.id, text: message(cause) });
        setAsk(null);
        await reload(undefined, coupon.id);
        return;
      }
      if (!alive.current) return;
      setAsk(null);
      setCancelled(coupon.id);
      setNote(b.cancelled);
      await reload();
    });
  }

  function saveAdjust() {
    if (!adjust || adjust.check || actionPending.current) return;
    const checked = parseAdjustment(adjust.points, adjust.reason);
    setNote('');
    setProblem(null);
    setAdjustProblem(null);
    if (!checked.ok) return setAdjustProblem(checked.problem);
    void run(async () => {
      // Compare parsed values so "-1,5" and "-1.50" retry the same write.
      const retry =
        adjust.retry?.points === checked.points && adjust.retry.reason === checked.reason
          ? adjust.retry
          : {
              key: `bonus-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
              points: checked.points,
              reason: checked.reason,
            };
      const submitted = {
        ...adjust,
        retry,
        check: {
          ids: account.transactions.map((entry) => entry.id),
          balance: account.balance,
          points: checked.points,
          reason: checked.reason,
        },
      };
      setAdjust(submitted);
      try {
        props.onWrite?.();
        const updated = await api.adjustLoyaltyBalance(
          salon.orgId,
          customerId,
          checked.points,
          checked.reason,
          retry.key,
          ...(account.accounts ? [account.currency] : []),
        );
        if (!usableAccount(updated, customerId))
          throw new ApiError(502, 'Incomplete loyalty account');
        setAdjust((current) => (current === submitted ? null : current));
        if (!alive.current) return;
        props.onAccount(updated);
        setNote(b.adjusted);
      } catch (cause) {
        if (!alive.current) return;
        if (
          cause instanceof ApiError &&
          cause.status >= 400 &&
          cause.status < 500 &&
          cause.status !== 408 &&
          cause.code !== 'REQUEST_IN_PROGRESS'
        ) {
          setAdjust({ points: adjust.points, reason: adjust.reason });
          if (cause.code === 'LOYALTY_NOT_ENOUGH') setAdjustProblem('balance');
          else setProblem({ target: 'adjust', text: message(cause) });
          await reload();
          return;
        }
        setProblem({ target: 'adjust', text: message(cause) });
        await reload(submitted);
      }
    });
  }

  if (!usableAccount(account, customerId)) {
    return (
      <Card>
        <Text style={styles.label} role="heading">
          {c.bonuses}
        </Text>
        <ErrorText>{reloadError || t.error.generic}</ErrorText>
        <Button
          kind="secondary"
          label={t.day.refresh}
          busy={busy}
          onPress={() => void run(() => reload())}
        />
      </Card>
    );
  }

  if (!loadError && (enabled === null || (!showBonusCard(account, enabled) && !others.length)))
    return null;

  const money = (amount: number) =>
    formatPrice(
      Math.round(amount * 100),
      account?.currency ?? salon.currency ?? 'PLN',
      props.locale,
    );
  const tier = account.tier?.current
    ? `${account.tier.current.name}${account.tier.current.discountPercent > 0 ? ` · −${account.tier.current.discountPercent}%` : ''}`
    : null;
  const coupons = cancellableCoupons(account).filter((coupon) => coupon.id !== cancelled);

  return (
    <Card>
      <Text style={styles.label} role="heading">
        {c.bonuses}
      </Text>
      <Text style={styles.value}>{money(account.balance)}</Text>
      {others.map((a) => (
        <Text key={a.currency} style={styles.value}>
          {fill(t.loyalty.otherBalance, {
            amount: formatPrice(Math.round(a.balance * 100), a.currency, props.locale),
          })}
        </Text>
      ))}
      <Text style={styles.muted}>{fill(b.lifetime, { count: money(account.lifetimeEarned) })}</Text>
      {tier ? <Text style={styles.value}>{fill(c.tier, { tier })}</Text> : null}
      {loadError ? (
        <>
          <ErrorText>{loadError.text}</ErrorText>
          <Button
            kind="secondary"
            label={t.day.refresh}
            busy={attempt !== loadError.attempt}
            onPress={() => setAttempt(attempt + 1)}
          />
        </>
      ) : null}
      {enabled === false ? <Text style={styles.muted}>{b.programOff}</Text> : null}
      {note ? (
        <Text role="status" style={styles.info}>
          {note}
        </Text>
      ) : null}
      {reloadError ? (
        <View>
          <ErrorText>{reloadError}</ErrorText>
          <Button
            kind="secondary"
            label={t.day.refresh}
            busy={busy}
            onPress={() => void run(() => reload(undefined, problem?.target))}
          />
        </View>
      ) : null}

      {coupons.length > 0 ? (
        <>
          <Text style={styles.label}>{c.coupons}</Text>
          {coupons.map((coupon) => (
            <View key={coupon.id} testID="bonus-coupon" style={styles.item}>
              <Text style={styles.value}>
                {coupon.name} · {coupon.code}
                {coupon.expiresAt ? (
                  <Text style={styles.muted}>
                    {' '}
                    ·{' '}
                    {fill(c.until, {
                      date: dateIn(coupon.expiresAt, props.timeZone, props.locale),
                    })}
                  </Text>
                ) : null}
              </Text>
              {problem?.target === coupon.id ? <ErrorText>{problem.text}</ErrorText> : null}
              {ask === coupon.id ? (
                <View style={{ gap: 8 }}>
                  <Text style={styles.value}>{fill(b.cancelAsk, { code: coupon.code })}</Text>
                  <View style={styles.row}>
                    <Button label={b.cancelYes} busy={busy} onPress={() => cancelCoupon(coupon)} />
                    <Button
                      kind="secondary"
                      label={b.no}
                      disabled={busy}
                      onPress={() => setAsk(null)}
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.row}>
                  <Button
                    kind="link"
                    label={b.cancelCoupon}
                    a11yLabel={fill(b.cancelOne, { code: coupon.code })}
                    disabled={busy}
                    onPress={() => {
                      setNote('');
                      setProblem(null);
                      setAsk(coupon.id);
                    }}
                  />
                </View>
              )}
            </View>
          ))}
        </>
      ) : null}

      {adjust ? (
        <View testID="bonus-adjust" style={{ gap: 8 }}>
          <Text style={styles.label}>{b.adjustTitle}</Text>
          <Text style={styles.label}>{b.adjustPoints}</Text>
          <FormField
            error={
              adjustProblem === 'balance'
                ? b.notEnough
                : adjustProblem === 'points'
                  ? b.problem.points
                  : undefined
            }
            accessibilityLabel={b.adjustPoints}
            value={adjust.points}
            editable={!busy && !adjust.check}
            onChangeText={(points) => {
              setNote('');
              setProblem(null);
              setAdjust({ ...adjust, points });
              if (adjustProblem !== 'reason') setAdjustProblem(null);
            }}
            keyboardType="numbers-and-punctuation"
            style={styles.input}
          />
          <Text style={styles.label}>{b.adjustReason}</Text>
          <FormField
            error={adjustProblem === 'reason' ? b.problem.reason : undefined}
            accessibilityLabel={b.adjustReason}
            value={adjust.reason}
            editable={!busy && !adjust.check}
            onChangeText={(reason) => {
              setNote('');
              setProblem(null);
              setAdjust({ ...adjust, reason });
              if (adjustProblem === 'reason') setAdjustProblem(null);
            }}
            maxLength={500}
            style={styles.input}
          />
          {problem?.target === 'adjust' ? <ErrorText>{problem.text}</ErrorText> : null}
          <View style={styles.row}>
            {adjust.check && !busy ? (
              <Button
                kind="secondary"
                label={t.day.refresh}
                onPress={() => void run(() => reload(adjust))}
              />
            ) : null}
            <Button
              label={b.adjust}
              disabled={Boolean(adjust.check)}
              busy={busy}
              onPress={saveAdjust}
            />
            <Button
              kind="secondary"
              label={b.cancel}
              disabled={busy}
              onPress={() => setAdjust(null)}
            />
          </View>
        </View>
      ) : (
        <View style={styles.row}>
          <Button
            kind="secondary"
            disabled={busy}
            label={b.adjustOpen}
            onPress={() => {
              setNote('');
              setProblem(null);
              setAdjustProblem(null);
              setAdjust({ points: '', reason: '' });
            }}
          />
        </View>
      )}

      {account.transactions.length > 0 ? (
        <>
          <Text style={styles.label}>{b.historyTitle}</Text>
          {account.transactions.slice(0, 10).map((entry) => (
            <View key={entry.id} style={styles.item}>
              <Text style={styles.value}>{t.loyalty.types[entry.type] ?? entry.type}</Text>
              <Text style={styles.muted}>
                {operationLine(
                  entry,
                  t,
                  props.locale,
                  props.timeZone,
                  account.currency ?? salon.currency,
                )}
              </Text>
              {entry.note ? <Text style={styles.muted}>{entry.note}</Text> : null}
            </View>
          ))}
        </>
      ) : null}
    </Card>
  );
});

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted, marginTop: 8 },
  value: { fontSize: 16, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
  info: { color: colors.success, fontSize: 15 },
  item: { gap: 4, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line },
  input: {
    minHeight: 44,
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
