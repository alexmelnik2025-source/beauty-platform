import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Card, colors } from '../../ui';
import { useLargeText } from '../useLargeText';
import { SoftButton } from './SoftButton';
import { themedStyles } from '../../theme';

/** The held time of a repeat booking: when, what and where, as on the card of a visit. */
export function QuickVisit(props: {
  when: string;
  details: string;
  salon: string;
  address: string;
  move: string;
  busy: boolean;
  onMove: () => void;
  /** How long the time is still held. */
  children: ReactNode;
}) {
  const large = useLargeText();
  const fluid = large && { lineHeight: undefined };
  return (
    <Card>
      <Text testID="booking-selection" aria-live="polite" style={styles.when}>
        {props.when}
      </Text>
      <Text style={[styles.what, fluid]}>{props.details}</Text>
      <Text style={styles.salon}>{props.salon}</Text>
      {props.address ? <Text style={[styles.muted, fluid]}>{props.address}</Text> : null}
      {props.children}
      <View style={styles.move}>
        <SoftButton label={props.move} disabled={props.busy} onPress={props.onMove} />
      </View>
    </Card>
  );
}

/** What is paid at the salon, with the price before a discount crossed out. */
export function QuickPayment(props: {
  label: string;
  price: string;
  oldPrice?: string;
  /** "−20%" of happy hours. */
  discount?: string;
  a11yLabel: string;
}) {
  const large = useLargeText();
  return (
    <View
      accessible
      accessibilityLabel={props.a11yLabel}
      style={[styles.payment, large && styles.stacked]}
      testID="quick-payment"
    >
      <Text style={styles.label}>{props.label}</Text>
      <Text style={styles.price}>
        {props.oldPrice ? <Text style={styles.old}>{props.oldPrice}</Text> : null}
        {props.oldPrice ? ' ' : ''}
        {props.price}
        {props.discount ? ` ${props.discount}` : ''}
      </Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  when: { fontSize: 19, fontWeight: '700', letterSpacing: -0.3, color: colors.ink },
  what: { fontSize: 15, lineHeight: 21, color: colors.ink },
  salon: { marginTop: 6, fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  move: { marginTop: 10 },
  payment: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  label: { maxWidth: '100%', fontSize: 15, fontWeight: '600', color: colors.ink },
  price: { maxWidth: '100%', fontSize: 20, fontWeight: '700', color: colors.ink },
  old: {
    fontSize: 15,
    fontWeight: '400',
    color: colors.muted,
    textDecorationLine: 'line-through',
  },
}));
