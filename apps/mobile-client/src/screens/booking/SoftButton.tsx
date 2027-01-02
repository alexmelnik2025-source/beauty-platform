import { Text } from 'react-native';
import { colors, Pressable } from '../../ui';
import { themedStyles } from '../../theme';

/** A quiet button inside a card of a visit: grey, or white with a thin border. */
export function SoftButton(props: {
  label: string;
  a11yLabel?: string;
  danger?: boolean;
  outline?: boolean;
  disabled?: boolean;
  busy?: boolean;
  /** Opens something under it. */
  expanded?: boolean;
  onPress: () => void;
}) {
  const disabled = props.disabled || props.busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.a11yLabel?.trim() || props.label}
      accessibilityState={{ disabled, busy: props.busy, expanded: props.expanded }}
      aria-expanded={props.expanded}
      aria-busy={props.busy}
      disabled={disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        props.outline && styles.outline,
        (disabled || pressed) && { opacity: 0.6 },
      ]}
    >
      <Text
        style={[
          styles.label,
          props.outline && styles.outlineLabel,
          props.danger && { color: colors.danger },
        ]}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  button: {
    // Neighbours in a row keep one height when only one label takes two lines.
    flexGrow: 1,
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: colors.background,
  },
  outline: {
    paddingHorizontal: 4,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  label: {
    maxWidth: '100%',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    color: colors.ink,
  },
  outlineLabel: { fontSize: 14 },
}));
