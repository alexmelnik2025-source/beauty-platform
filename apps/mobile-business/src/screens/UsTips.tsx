import { Text, View } from 'react-native';
import type { Locale } from '../api';
import { tipShare, US_TIPS } from '../checkout';
import { colors, Pressable } from '../ui';
import { usTipWords } from './usTipWords';
import { themedStyles } from '../theme';

export type UsTip = (typeof US_TIPS)[number] | 0 | 'custom';

/** 15, 18 and 20 % with their sums, "Other amount" and "No tip" — only for a salon in the USA. */
export function UsTips(props: {
  locale: Locale;
  /** Services after discounts and products, before tax. */
  bill: number;
  value: UsTip | undefined;
  onChange: (tip: UsTip) => void;
  money: (cents: number) => string;
  largeText: boolean;
  disabled: boolean;
}) {
  const { value } = props;
  const w = usTipWords[props.locale];
  const choice = (tip: UsTip, title: string, sum?: string) => (
    <Pressable
      key={tip}
      accessibilityRole="button"
      accessibilityLabel={sum ? `${title}, ${sum}` : title}
      accessibilityState={{ selected: tip === value }}
      aria-pressed={tip === value}
      disabled={props.disabled}
      style={[
        s.choice,
        sum && !props.largeText ? s.share : s.half,
        props.largeText && s.whole,
        tip === value && s.active,
      ]}
      onPress={() => props.onChange(tip)}
    >
      <Text style={s.title}>{title}</Text>
      {sum ? <Text style={s.sum}>{sum}</Text> : null}
    </Pressable>
  );
  return (
    <View style={s.all}>
      <View style={s.row}>
        {US_TIPS.map((n) => choice(n, `${n}%`, props.money(tipShare(props.bill, n))))}
      </View>
      <View style={s.row}>
        {choice('custom', w.other)}
        {choice(0, w.none)}
      </View>
    </View>
  );
}

const s = themedStyles(() => ({
  all: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    flexGrow: 1,
    maxWidth: '100%',
    minWidth: 'auto',
    minHeight: 48,
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 2,
    borderRadius: 16,
  },
  share: { flexBasis: '28%', minHeight: 56 },
  half: { flexBasis: '45%' },
  whole: { flexBasis: '100%' },
  active: { borderColor: colors.accent },
  title: {
    maxWidth: '100%',
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'center',
  },
  sum: { maxWidth: '100%', fontSize: 14, color: colors.muted, textAlign: 'center' },
}));
