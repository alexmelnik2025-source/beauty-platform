import { useEffect, useEffectEvent, useRef, useState, type ReactElement } from 'react';
import { Text, View } from 'react-native';
import {
  ApiError,
  type ClientApi,
  type ClientAppointment,
  type Hold,
  type Locale,
} from '../../api';
import { formatPrice } from '../../format';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { FormFeedback } from '../../FormFeedback';
import { errorText, formFailure } from '../../errors';
import type { Dictionary } from '../../i18n';
import { Button, ErrorText } from '../../ui';
import { colors } from '../../theme';

const words = {
  pl: { pay: 'Zapłać bonusami', cancel: 'Cofnij wybór bonusów', paid: 'Opłacono bonusami' },
  en: { pay: 'Pay with bonuses', cancel: 'Remove bonuses', paid: 'Paid with bonuses' },
  uk: { pay: 'Сплатити бонусами', cancel: 'Скасувати вибір бонусів', paid: 'Сплачено бонусами' },
  ru: { pay: 'Заплатить бонусами', cancel: 'Отменить выбор бонусов', paid: 'Оплачено бонусами' },
  tr: { pay: 'Bonuslarla öde', cancel: 'Bonusları kaldır', paid: 'Bonuslarla ödendi' },
  sq: { pay: 'Paguaj me bonuse', cancel: 'Hiq bonuset', paid: 'Paguar me bonuse' },
  lt: {
    pay: 'Mokėti bonusais',
    cancel: 'Nenaudoti bonusų',
    paid: 'Sumokėta bonusais',
  },
  de: {
    pay: 'Mit Bonus bezahlen',
    cancel: 'Bonus nicht nutzen',
    paid: 'Mit Bonus bezahlt',
  },
  fr: {
    pay: 'Payer avec les bonus',
    cancel: 'Ne pas utiliser les bonus',
    paid: 'Payé avec les bonus',
  },
  es: {
    pay: 'Pagar con bonus',
    cancel: 'No usar los bonus',
    paid: 'Pagado con bonus',
  },
  it: {
    pay: 'Paga con i bonus',
    cancel: 'Non usare i bonus',
    paid: 'Pagato con i bonus',
  },
  pt: {
    pay: 'Pagar com bónus',
    cancel: 'Não usar o bónus',
    paid: 'Pago com bónus',
  },
  lv: { pay: 'Maksāt ar bonusiem', cancel: 'Neizmantot bonusus', paid: 'Apmaksāts ar bonusiem' },
  et: { pay: 'Maksa boonustega', cancel: 'Ära kasuta boonuseid', paid: 'Makstud boonustega' },
  cs: { pay: 'Zaplatit bonusy', cancel: 'Nepoužít bonusy', paid: 'Zaplaceno bonusy' },
  sk: { pay: 'Zaplatiť bonusmi', cancel: 'Nepoužiť bonusy', paid: 'Zaplatené bonusmi' },
  nl: { pay: 'Betalen met bonus', cancel: 'Bonus niet gebruiken', paid: 'Betaald met bonus' },
  ro: {
    pay: 'Plătește cu bonusuri',
    cancel: 'Nu folosi bonusurile',
    paid: 'Plătit cu bonusuri',
  },
  bg: { pay: 'Плащане с бонуси', cancel: 'Без бонуси', paid: 'Платено с бонуси' },
  hr: { pay: 'Plati bonusima', cancel: 'Nemoj koristiti bonuse', paid: 'Plaćeno bonusima' },
  sl: { pay: 'Plačaj z bonusi', cancel: 'Ne uporabi bonusov', paid: 'Plačano z bonusi' },
  da: { pay: 'Betal med bonus', cancel: 'Brug ikke bonus', paid: 'Betalt med bonus' },
  sv: { pay: 'Betala med bonus', cancel: 'Ångra bonusvalet', paid: 'Betalt med bonus' },
  fi: { pay: 'Maksa bonuksilla', cancel: 'Älä käytä bonuksia', paid: 'Maksettu bonuksilla' },
  el: {
    pay: 'Πληρωμή με μπόνους',
    cancel: 'Χωρίς μπόνους',
    paid: 'Πληρώθηκε με μπόνους',
  },
  hu: { pay: 'Fizetés bónusszal', cancel: 'Bónusz nélkül fizetek', paid: 'Bónusszal fizetve' },
};

function validAmount(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

function checkedVisit(before: ClientAppointment, result: ClientAppointment) {
  if (
    result?.id !== before.id ||
    (before.salon && result.salon?.slug !== before.salon.slug) ||
    !result.status ||
    (result.availableBonusGrosze !== undefined && !validAmount(result.availableBonusGrosze)) ||
    (['reservedBonusGrosze', 'paidBonusGrosze'] as const).some(
      (key) =>
        (before[key] !== undefined || result[key] !== undefined) && !validAmount(result[key]),
    ) ||
    !Number.isFinite(Date.parse(result.start)) ||
    (before.service && !Number.isSafeInteger(result.service?.priceGrosze)) ||
    (before.currency && !result.currency) ||
    (before.discountGrosze != null && !Number.isSafeInteger(result.discountGrosze))
  )
    throw new TypeError('Incomplete appointment response');
  return result;
}

export async function selectVisitBonus(
  api: ClientApi,
  visit: ClientAppointment,
  amount: number,
  retry: boolean,
) {
  if (retry) {
    // A lost response may have already applied the change. Never toggle the refreshed state.
    const fresh = checkedVisit(visit, await withNetworkTimeout(api.appointment(visit.id)));
    if (
      (fresh.reservedBonusGrosze ?? 0) !== (visit.reservedBonusGrosze ?? 0) ||
      fresh.paidBonusGrosze ||
      fresh.status !== 'confirmed' ||
      Date.parse(fresh.start) <= Date.now() ||
      (amount && fresh.availableBonusGrosze !== amount)
    )
      return fresh;
  }
  return checkedVisit(visit, await withNetworkTimeout(api.reserveBonus(visit.id, amount)));
}

export function VisitBonus({
  api,
  hold,
  currency = 'PLN',
  quoted,
  t,
  locale,
  selected,
  paid,
  disabled,
  onSessionEnded,
  onSelect,
  fit = (amount) => amount,
  row,
  onAmount,
}: {
  api: ClientApi;
  hold?: Hold;
  currency?: string;
  quoted?: number;
  t: Dictionary;
  locale: Locale;
  selected: number;
  paid?: number;
  disabled: boolean;
  onSessionEnded: () => void;
  onSelect: (amount: number, retry: boolean) => void | Promise<void>;
  /** The part of the amount a price lowered by a promo code still takes. */
  fit?: (amount: number) => number;
  /** What can be spent on this visit, for the row that opens the bonuses. */
  onAmount?: (amount: number) => void;
  /** Draws the bonuses as a line of the payment card instead of a button. */
  row?: (line: {
    amount: number;
    on: boolean;
    disabled: boolean;
    toggle?: () => void;
    label?: string;
  }) => ReactElement;
}) {
  const session = api.sessionId;
  const [quote, setQuote] = useState<{
    api: ClientApi;
    session: number;
    hold: Hold;
    amount: number;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const saving = useRef(false);
  const retry = useRef(false);
  const endSession = useEffectEvent(onSessionEnded);
  const label = words[locale];

  const available =
    quote?.api === api && quote.session === session && quote.hold === hold ? quote.amount : 0;
  useEffect(() => onAmount?.(available), [available, onAmount]);

  useEffect(() => {
    if (!hold || selected) return;
    let live = true;
    setQuote(undefined);
    setLoadError(undefined);
    withNetworkTimeout(api.visitBonus(hold)).then(
      (result) => {
        if (!live) return;
        if (!validAmount(result?.availableGrosze)) {
          setLoadError(new TypeError('Invalid bonus quote'));
          return;
        }
        setQuote({ api, session, hold, amount: result.availableGrosze });
      },
      (e: unknown) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) {
          // ClientApi rejects locally for guests, before sending a request.
          if (!api.signedIn && e.message === 'Not signed in') return;
          return endSession();
        }
        setLoadError(e);
      },
    );
    return () => {
      live = false;
    };
  }, [api, session, hold, selected, attempt]);
  if (hold && !api.signedIn) return null;
  if (paid && row) return row({ amount: paid, on: true, disabled: true, label: label.paid });
  if (paid)
    return (
      <Text style={{ color: colors.plain }}>
        {label.paid} {formatPrice(paid, currency, locale)}
      </Text>
    );
  const full = selected || (quoted ?? available);
  const amount = validAmount(full) && full ? fit(full) : 0;
  if (!amount && loadError)
    return (
      <FormFeedback
        failure={formFailure(loadError, t, () => setAttempt((n) => n + 1))}
        retryLabel={t.retry}
      />
    );
  if (!validAmount(amount) || !amount) return null;
  const sum = formatPrice(amount, currency, locale);
  async function toggle() {
    if (saving.current || disabled) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSelect(selected ? 0 : full, retry.current);
      retry.current = false;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onSessionEnded();
      retry.current = true;
      setError(errorText(e, t));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      {row ? (
        row({
          amount,
          on: selected > 0 !== busy,
          disabled: disabled || busy,
          toggle: () => void toggle(),
        })
      ) : (
        <Button
          kind="secondary"
          disabled={disabled || busy}
          a11yLabel={selected ? label.cancel + ' · ' + sum : undefined}
          label={selected ? '✓ ' + label.cancel + ' · ' + sum : label.pay + ' ' + sum}
          onPress={() => void toggle()}
        />
      )}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}
