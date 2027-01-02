import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { offeredMethods } from '../payment';
import type { BusinessApi, Checkout, Locale, VisitVoucherBalance } from '../api';
import { splitVoucher, visitMoney } from '../checkout';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { colors, Pressable } from '../ui';
import { typedVoucher, voucherErrorText, voucherProblem } from '../vouchers';
import type { SalonChoice } from './SalonsScreen';
import { dayRead } from './TillCloseSection';
import { themedStyles } from '../theme';

export type RestMethod = NonNullable<Checkout['restMethod']>;
type Answer = { key: string; balance?: VisitVoucherBalance; error?: string };

/**
 * The voucher whose code is typed at checkout. Asks the server once the code is
 * complete, and again after `refusal`: the payment said the voucher is not what the screen showed.
 */
export function useVoucherBalance({
  api,
  salon,
  visitId,
  code,
  t,
  refusal,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  /** null for a separate counter sale. */
  visitId: string | null;
  code: string;
  t: Dictionary;
  refusal?: unknown;
}) {
  const { orgId, locationId } = salon;
  const [answer, setAnswer] = useState<Answer>();
  const [round, setRound] = useState(0);
  const [seen, setSeen] = useState(refusal);
  if (refusal !== seen) {
    setSeen(refusal);
    if (refusal) setRound(round + 1);
  }
  const typed = typedVoucher(code);
  const wanted = typed || '';
  const key = JSON.stringify([orgId, locationId, visitId, wanted, round]);
  useEffect(() => {
    // Editing and re-entering the same code must not revive the previous balance.
    setAnswer(undefined);
    if (!wanted) return;
    const controller = screenRead(() => setRound((n) => n + 1));
    const { signal } = controller;
    const request =
      visitId === null
        ? api.counterVoucherBalance(orgId, locationId, wanted, signal)
        : api.visitVoucherBalance(orgId, locationId, visitId, wanted, signal);
    dayRead(signal, request).then(
      (balance) => {
        if (!signal.aborted) setAnswer({ key, balance });
      },
      (cause: unknown) => {
        if (!signal.aborted) setAnswer({ key, error: voucherErrorText(cause, t) });
      },
    );
    return () => controller.abort();
  }, [api, orgId, locationId, visitId, wanted, key, t]);
  if (typed === null) return { error: t.vouchers.notFound };
  // An answer about another code, or from before the refusal, says nothing about this one.
  if (!typed || answer?.key !== key) return { loading: !!typed };
  if (!answer.balance) return { error: answer.error ?? t.error.generic };
  if (typeof answer.balance.status !== 'string') return { error: t.error.generic };
  const error = voucherProblem(answer.balance.status, t);
  if (typeof error !== 'string') return { error: t.error.generic };
  if (error) return { error };
  const { balanceGrosze } = answer.balance;
  if (!Number.isSafeInteger(balanceGrosze) || balanceGrosze < 0) return { error: t.error.generic };
  return balanceGrosze === 0 ? { error: t.checkout.voucherEmpty } : { balanceGrosze };
}

function Phrase({ text, values, strong }: { text: string; values: Values; strong: string }) {
  return (
    <Text style={s.text}>
      {text.split(/(\{\w+\})/).map((part, i) =>
        part === `{${strong}}` ? (
          <Text key={i} style={s.bold}>
            {values[strong]}
          </Text>
        ) : (
          fill(part, values)
        ),
      )}
    </Text>
  );
}
type Values = Record<string, string>;

/** What is on the voucher, what it pays and, when it is not enough, how the rest is paid. */
export function VoucherSplit({
  t,
  locale,
  currency,
  balanceGrosze,
  split,
  method,
  setMethod,
  disabled,
}: {
  t: Dictionary;
  locale: Locale;
  currency: string;
  balanceGrosze: number;
  split: ReturnType<typeof splitVoucher>;
  method?: RestMethod;
  setMethod: (method: RestMethod) => void;
  disabled: boolean;
}) {
  if (
    !Number.isSafeInteger(balanceGrosze) ||
    balanceGrosze < 0 ||
    !Number.isSafeInteger(split?.voucher) ||
    split.voucher < 0 ||
    split.voucher > balanceGrosze ||
    !Number.isSafeInteger(split.rest) ||
    split.rest < 0
  ) {
    return (
      <Text accessibilityRole="alert" style={s.text}>
        {t.error.generic}
      </Text>
    );
  }
  const w = t.checkout;
  const money = (grosze: number) => visitMoney(grosze, currency, locale, true);
  const rest = money(split.rest);
  return (
    <>
      <View role="status" accessibilityLiveRegion="polite" style={s.box} testID="voucher-balance">
        <Phrase text={w.onVoucher} values={{ amount: money(balanceGrosze) }} strong="amount" />
        {split.rest > 0 ? (
          <Phrase text={w.topUp} values={{ amount: rest }} strong="amount" />
        ) : (
          <Phrase
            text={w.voucherTakes}
            values={{ amount: money(split.voucher), left: money(balanceGrosze - split.voucher) }}
            strong="left"
          />
        )}
      </View>
      {split.rest > 0 && (
        <View style={s.methods}>
          {offeredMethods(['cash', 'card', 'blik'] as const, method).map((id) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={fill(w.topUp, { amount: rest }) + ': ' + w.restBy[id]}
              accessibilityState={{ selected: id === method, disabled }}
              disabled={disabled}
              onPress={() => setMethod(id)}
              style={[s.method, id === method && s.active]}
            >
              <Text style={s.choice}>{w.restBy[id]}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </>
  );
}

const s = themedStyles(() => ({
  box: { padding: 12, gap: 2, borderRadius: 12, backgroundColor: colors.soft },
  text: { fontSize: 15, color: colors.ink },
  bold: { fontWeight: '700' },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  method: {
    maxWidth: '100%',
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    justifyContent: 'center',
    alignItems: 'center',
  },
  active: { borderColor: colors.accent, backgroundColor: colors.soft },
  choice: { fontSize: 15, fontWeight: '600', color: colors.ink, textAlign: 'center' },
}));
