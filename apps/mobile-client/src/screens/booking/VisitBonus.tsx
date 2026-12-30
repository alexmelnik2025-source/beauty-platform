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

const words = {
  pl: { pay: 'Zapłać bonusami', cancel: 'Cofnij wybór bonusów', paid: 'Opłacono bonusami' },
  en: { pay: 'Pay with bonuses', cancel: 'Remove bonuses', paid: 'Paid with bonuses' },
  uk: { pay: 'Сплатити бонусами', cancel: 'Скасувати вибір бонусів', paid: 'Сплачено бонусами' },
  ru: { pay: 'Заплатить бонусами', cancel: 'Отменить выбор бонусов', paid: 'Оплачено бонусами' },
  tr: { pay: 'Bonuslarla öde', cancel: 'Bonusları kaldır', paid: 'Bonuslarla ödendi' },
  sq: { pay: 'Paguaj me bonuse', cancel: 'Hiq bonuset', paid: 'Paguar me bonuse' },
};

function checkedVisit(before: ClientAppointment, result: ClientAppointment) {
  if (
    result?.id !== before.id ||
    !result.status ||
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
}: {
  api: ClientApi;
  hold?: Hold;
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
  /** Draws the bonuses as a line of the payment card instead of a button. */
  row?: (line: {
    amount: number;
    on: boolean;
    disabled: boolean;
    toggle?: () => void;
    label?: string;
  }) => ReactElement;
}) {
  const [available, setAvailable] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const saving = useRef(false);
  const retry = useRef(false);
  const endSession = useEffectEvent(onSessionEnded);
  const label = words[locale];

  useEffect(() => {
    if (!hold || selected) return;
    let live = true;
    setAvailable(0);
    setLoadError(undefined);
    withNetworkTimeout(api.visitBonus(hold)).then(
      (result) => {
        if (!live) return;
        if (!Number.isSafeInteger(result?.availableGrosze) || result.availableGrosze < 0) {
          setLoadError(new TypeError('Invalid bonus quote'));
          return;
        }
        setAvailable(result.availableGrosze);
      },
      (e: unknown) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) return endSession();
        setLoadError(e);
      },
    );
    return () => {
      live = false;
    };
  }, [api, hold, selected, attempt]);
  if (paid && row) return row({ amount: paid, on: true, disabled: true, label: label.paid });
  if (paid)
    return (
      <Text>
        {label.paid} {formatPrice(paid, 'PLN', locale)}
      </Text>
    );
  const full = selected || (quoted ?? available);
  const amount = fit(full);
  if (!amount && loadError)
    return (
      <FormFeedback
        failure={formFailure(loadError, t, () => setAttempt((n) => n + 1))}
        retryLabel={t.retry}
      />
    );
  if (!amount) return null;
  const sum = formatPrice(amount, 'PLN', locale);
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
