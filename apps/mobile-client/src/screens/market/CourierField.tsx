import { useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import { Text, useWindowDimensions, View, type TextInput } from 'react-native';
import { colors, FieldInput } from '../../ui';
import { useLargeText } from '../useLargeText';
import { themedStyles } from '../../theme';

type Input = ComponentRef<typeof TextInput> | null;

/** Text so large that a name and a value no longer fit in one line. */
export function useEnlargedText() {
  const large = useLargeText();
  return useWindowDimensions().fontScale >= 1.5 || large;
}

/** A box with its name inside: beside the value, or as a hint where the value speaks for itself. */
export function CourierField({
  label,
  hint,
  inputRef,
  ...input
}: ComponentProps<typeof FieldInput> & {
  label: string;
  /** Short name of an address field, shown until something is typed. */
  hint?: string;
  inputRef: (input: Input) => void;
}) {
  const field = useRef<Input>(null);
  const above = useEnlargedText();
  const [width, setWidth] = useState(0);
  const beside = !above && !hint;
  return (
    <View style={{ gap: 4 }}>
      {(above || beside) && (
        <Text
          style={above ? styles.above : styles.beside}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onPress={() => field.current?.focus()}
        >
          {label}
        </Text>
      )}
      <FieldInput
        {...input}
        {...{
          ref: (next: Input) => {
            field.current = next;
            inputRef(next);
          },
        }}
        accessibilityLabel={label}
        placeholder={above ? undefined : hint}
        placeholderTextColor={colors.muted}
        style={[styles.input, beside && { paddingLeft: 23 + width }]}
      />
    </View>
  );
}

/** Two short fields side by side; one under the other for enlarged text. */
export function FieldPair({ children }: { children: [ReactNode, ReactNode] }) {
  if (useEnlargedText()) return children;
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 11 }}>{children[0]}</View>
      <View style={{ flex: 12 }}>{children[1]}</View>
    </View>
  );
}

const styles = themedStyles(() => ({
  above: { fontSize: 15, color: colors.muted },
  beside: {
    position: 'absolute',
    zIndex: 1,
    left: 14,
    top: 0,
    height: 46,
    lineHeight: 46,
    fontSize: 15,
    color: colors.muted,
  },
  input: {
    minHeight: 46,
    minWidth: 0,
    color: colors.ink,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 16,
  },
}));
