import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, Hold, Locale } from '../../api';
import { formatPrice } from '../../format';
import { errorText } from '../../errors';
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

export function VisitBonus({
  api,
  hold,
  quoted,
  t,
  locale,
  selected,
  paid,
  disabled,
  onSelect,
}: {
  api: ClientApi;
  hold?: Hold;
  quoted?: number;
  t: Dictionary;
  locale: Locale;
  selected: number;
  paid?: number;
  disabled: boolean;
  onSelect: (amount: number) => void | Promise<void>;
}) {
  const [available, setAvailable] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = words[locale];

  useEffect(() => {
    if (!hold || selected) return;
    let live = true;
    api.visitBonus(hold).then(
      (result) => {
        if (live) setAvailable(result.availableGrosze);
      },
      () => {
        if (live) setAvailable(0);
      },
    );
    return () => {
      live = false;
    };
  }, [api, hold, selected]);
  if (paid)
    return (
      <Text>
        {label.paid} {formatPrice(paid, 'PLN', locale)}
      </Text>
    );
  const amount = selected || (quoted ?? available);
  if (!amount) return null;
  const sum = formatPrice(amount, 'PLN', locale);
  async function toggle() {
    setBusy(true);
    setError('');
    try {
      await onSelect(selected ? 0 : amount);
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      <Button
        kind="secondary"
        disabled={disabled || busy}
        label={selected ? '✓ ' + label.cancel + ' · ' + sum : label.pay + ' ' + sum}
        onPress={() => void toggle()}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}
