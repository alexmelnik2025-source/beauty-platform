import { View } from 'react-native';
import { colors } from '../ui';

/** A thin bar: how much is collected, or left on a voucher. */
export function WalletProgress(props: {
  value: number;
  total: number;
  /** What a screen reader says instead of the bar. */
  label: string;
  /** On the black card. */
  dark?: boolean;
}) {
  const share = props.total > 0 ? Math.max(0, Math.min(1, props.value / props.total)) : 0;
  return (
    <View
      accessible
      role="progressbar"
      accessibilityLabel={props.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      style={{
        height: 6,
        borderRadius: 3,
        overflow: 'hidden',
        backgroundColor: props.dark ? colors.muted : colors.line,
      }}
    >
      <View
        style={{
          height: 6,
          borderRadius: 3,
          width: `${share * 100}%`,
          backgroundColor: props.dark ? colors.card : colors.ink,
        }}
      />
    </View>
  );
}
