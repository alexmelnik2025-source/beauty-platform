import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type LoyaltyAccount } from '../api';
import { bonusErrorText, cancellableCoupons, parseAdjustment, showBonusCard } from '../clientBonus';
import { formatPrice } from '../day';
import { dateIn } from '../clients';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { operationLine } from '../loyalty';
import { Button, Card, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';

/** The salon balance, existing coupons, manual adjustments and operation history. */
export function ClientBonusSection(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  customerId: string;
  timeZone: string;
  account: LoyaltyAccount;
  onAccount: (account: LoyaltyAccount) => void;
}) {
  const { api, t, salon, customerId, account } = props;
  const c = t.clients;
  const b = c.bonus;
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState<{ text: string; attempt: number } | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [adjust, setAdjust] = useFormDraft<{ points: string; reason: string } | null>(
    `clientBonus.${customerId}.adjust`,
    null,
  );
  const [adjustProblem, setAdjustProblem] = useState<'points' | 'reason' | 'balance' | null>(null);
  const [busy, setBusy] = useState(false);
  const actionPending = useRef(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    void api.loyaltyProgram(salon.orgId).then(
      (program) => {
        if (!alive) return;
        setLoadError(null);
        setEnabled(program.enabled);
      },
      (cause: unknown) =>
        alive && setLoadError({ text: errorText(cause, t) || t.offline.title, attempt }),
    );
    return () => {
      alive = false;
    };
  }, [api, salon.orgId, attempt, t]);

  async function reload() {
    props.onAccount(await api.loyaltyAccount(salon.orgId, customerId));
  }

  async function run(operation: 'adjust' | 'cancel', action: () => Promise<string>) {
    if (actionPending.current) return;
    setNote(null);
    actionPending.current = true;
    setBusy(true);
    setAsk(null);
    try {
      const done = await action();
      setNote({ text: done, bad: false });
    } catch (e) {
      if (operation === 'adjust' && e instanceof ApiError && e.code === 'LOYALTY_NOT_ENOUGH') {
        setAdjustProblem('balance');
      } else {
        setNote({ text: bonusErrorText(e, t) ?? (errorText(e, t) || t.offline.title), bad: true });
      }
      await reload().catch(() => undefined);
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  }

  function saveAdjust() {
    if (!adjust) return;
    const checked = parseAdjustment(adjust.points, adjust.reason);
    setNote(null);
    setAdjustProblem(null);
    if (!checked.ok) return setAdjustProblem(checked.problem);
    void run('adjust', async () => {
      props.onAccount(
        await api.adjustLoyaltyBalance(salon.orgId, customerId, checked.points, checked.reason),
      );
      setAdjust((current) => (current === adjust ? null : current));
      return b.adjusted;
    });
  }

  if (!loadError && (enabled === null || !showBonusCard(account, enabled))) return null;

  const money = (amount: number) =>
    formatPrice(Math.round(amount * 100), salon.currency ?? 'PLN', props.locale);
  const tier = account.tier?.current
    ? `${account.tier.current.name}${account.tier.current.discountPercent > 0 ? ` · −${account.tier.current.discountPercent}%` : ''}`
    : null;
  const coupons = cancellableCoupons(account);

  return (
    <Card>
      <Text style={styles.label} role="heading">
        {c.bonuses}
      </Text>
      <Text style={styles.value}>{money(account.balance)}</Text>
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
        note.bad ? (
          <ErrorText>{note.text}</ErrorText>
        ) : (
          <Text role="status" style={styles.info}>
            {note.text}
          </Text>
        )
      ) : null}

      {coupons.length > 0 ? (
        <>
          <Text style={styles.label}>{c.coupons}</Text>
          {coupons.map((coupon) => (
            <View key={coupon.id} style={styles.item}>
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
              {ask === coupon.id ? (
                <View style={{ gap: 8 }}>
                  <Text style={styles.value}>{fill(b.cancelAsk, { code: coupon.code })}</Text>
                  <View style={styles.row}>
                    <Button
                      label={b.cancelYes}
                      busy={busy}
                      onPress={() =>
                        void run('cancel', async () => {
                          await api.cancelLoyaltyCoupon(salon.orgId, coupon.id, coupon.version);
                          await reload();
                          return b.cancelled;
                        })
                      }
                    />
                    <Button kind="secondary" label={b.no} onPress={() => setAsk(null)} />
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
                      setNote(null);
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
        <View style={{ gap: 8 }}>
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
            editable={!busy}
            onChangeText={(points) => {
              setNote(null);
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
            editable={!busy}
            onChangeText={(reason) => {
              setNote(null);
              setAdjust({ ...adjust, reason });
              if (adjustProblem === 'reason') setAdjustProblem(null);
            }}
            maxLength={500}
            style={styles.input}
          />
          <View style={styles.row}>
            <Button label={b.adjust} busy={busy} onPress={saveAdjust} />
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
              setNote(null);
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
                {operationLine(entry, t, props.locale, props.timeZone, salon.currency)}
              </Text>
              {entry.note ? <Text style={styles.muted}>{entry.note}</Text> : null}
            </View>
          ))}
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted, marginTop: 8 },
  value: { fontSize: 16, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
  info: { color: colors.success, fontSize: 15 },
  item: { gap: 4, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
});
