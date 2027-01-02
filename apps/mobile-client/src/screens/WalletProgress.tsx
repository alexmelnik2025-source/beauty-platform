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
  if (!Number.isFinite(props.value) || !Number.isFinite(props.total)) return null;
  const share = props.total > 0 ? Math.max(0, Math.min(1, props.value / props.total)) : 0;
  const percent = share * 100;
  const rounded = Math.round(percent);
  // Avoid announcing an empty or full balance while part of it remains.
  const announced = rounded === 0 || rounded === 100 ? percent : rounded;
  const labeled = !!props.label?.trim();
  return (
    <View
      accessible={labeled}
      aria-hidden={!labeled}
      role={labeled ? 'progressbar' : undefined}
      accessibilityLabel={props.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={announced}
      style={{
        height: 6,
        borderRadius: 3,
        overflow: 'hidden',
        backgroundColor: props.dark ? colors.heroTrack : colors.line,
      }}
    >
      <View
        style={{
          height: 6,
          borderRadius: 3,
          width: `${percent}%`,
          backgroundColor: props.dark ? colors.onHero : colors.ink,
        }}
      />
    </View>
  );
}
