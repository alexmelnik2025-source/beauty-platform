import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useKeyboardFooter } from '../../KeyboardSafe';
import { Button, colors } from '../../ui';

export function StepHeader(props: {
  title: string;
  progress?: string;
  steps?: { label: string; current: boolean }[];
  back: string;
  close: string;
  busy: boolean;
  onBack: () => void;
  onClose: () => void;
}) {
  return (
    <View style={styles.header}>
      <View style={styles.nav}>
        <Button kind="link" label={props.back} disabled={props.busy} onPress={props.onBack} />
        {props.progress && (
          <Text aria-live="polite" style={styles.progress}>
            {props.progress}
          </Text>
        )}
        <Button
          kind="link"
          label="×"
          a11yLabel={props.close}
          disabled={props.busy}
          onPress={props.onClose}
        />
      </View>
      {props.steps && (
        <View style={styles.steps}>
          {props.steps.map(({ label, current }) => (
            <Text
              key={label}
              aria-current={current ? 'step' : undefined}
              accessibilityState={{ selected: current }}
              style={[styles.step, current && styles.active]}
            >
              {label}
            </Text>
          ))}
        </View>
      )}
      <Text role="heading" aria-live="polite" aria-level={1} style={styles.title}>
        {props.title}
      </Text>
    </View>
  );
}

export function StepFooter(props: {
  service?: string;
  paymentHint?: string;
  price: string;
  /** The price before a promo code, crossed out next to the new one. */
  oldPrice?: string;
  priceLabel?: string;
  details: string;
  label: string;
  disabled?: boolean;
  busy?: boolean;
  onNext: () => void;
}) {
  const { footer, inset } = useKeyboardFooter();
  const action = (
    <Button
      label={props.label}
      disabled={props.disabled}
      busy={props.busy}
      onPress={props.onNext}
    />
  );
  return (
    <View ref={footer} style={{ paddingBottom: inset, maxHeight: '50%' }}>
      <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
        <View style={styles.footer} testID="booking-step-footer">
          {props.service && (
            <>
              <View style={styles.total}>
                <Text style={styles.price}>{props.price}</Text>
                <Text style={styles.service}>{props.service}</Text>
              </View>
              <Text style={styles.details}>{props.details}</Text>
            </>
          )}
          {props.paymentHint ? (
            <View style={styles.summaryRow}>
              <View style={styles.payment}>
                <Text
                  role={props.priceLabel ? 'group' : undefined}
                  accessibilityLabel={props.priceLabel}
                  style={styles.summaryPrice}
                >
                  {props.oldPrice ? (
                    <>
                      <Text style={styles.oldPrice}>{props.oldPrice}</Text>{' '}
                    </>
                  ) : null}
                  {props.price}
                </Text>
                <Text style={styles.paymentHint}>{props.paymentHint}</Text>
              </View>
              <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 150 }}>{action}</View>
            </View>
          ) : (
            action
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  step: {
    maxWidth: '100%',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 14,
    color: colors.muted,
  },
  active: { backgroundColor: colors.ink, color: colors.card, fontWeight: '700' },
  header: { gap: 8 },
  nav: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { fontSize: 30, fontWeight: '800', color: colors.ink },
  progress: { maxWidth: '100%', fontSize: 14, color: colors.muted, fontWeight: '600' },
  footer: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  summaryRow: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', gap: 10 },
  payment: { maxWidth: '39%', gap: 2 },
  summaryPrice: { fontSize: 22, fontWeight: '800', color: colors.ink },
  oldPrice: {
    fontSize: 16,
    fontWeight: '400',
    color: colors.muted,
    textDecorationLine: 'line-through',
  },
  paymentHint: { fontSize: 13, color: colors.muted },
  total: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  price: { maxWidth: '100%', fontSize: 18, fontWeight: '700', color: colors.ink },
  service: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: colors.ink },
  details: { flexShrink: 1, fontSize: 14, color: colors.muted },
});
