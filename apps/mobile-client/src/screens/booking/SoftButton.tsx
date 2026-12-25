import { StyleSheet, Text } from 'react-native';
import { colors, Pressable } from '../../ui';

/** A quiet button inside a card of the last booking screen. */
export function SoftButton(props: {
  label: string;
  a11yLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.a11yLabel ?? props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [styles.button, (props.disabled || pressed) && { opacity: 0.6 }]}
    >
      <Text style={[styles.label, props.danger && { color: colors.danger }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: colors.background,
  },
  label: {
    maxWidth: '100%',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    color: colors.ink,
  },
});
