import { useId, type ReactNode } from 'react';
import { TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { colors, ErrorText } from './ui';

export function FieldError({ message, nativeID }: { message?: string; nativeID?: string }) {
  return message ? <ErrorText nativeID={nativeID}>! {message}</ErrorText> : null;
}

export function FormField({
  error,
  containerStyle,
  style,
  'aria-describedby': description,
  ...input
}: TextInputProps & {
  error?: string;
  containerStyle?: StyleProp<ViewStyle>;
  'aria-describedby'?: string;
}) {
  const errorId = useId();
  return (
    <View style={containerStyle}>
      <TextInput
        placeholderTextColor={colors.placeholder}
        {...input}
        aria-describedby={error ? [description, errorId].filter(Boolean).join(' ') : description}
        accessibilityHint={
          error
            ? [input.accessibilityHint, error].filter(Boolean).join('. ')
            : input.accessibilityHint
        }
        aria-invalid={!!error}
        style={[{ minHeight: 44, minWidth: 44 }, style, error && { borderColor: colors.danger }]}
      />
      <FieldError message={error} nativeID={errorId} />
    </View>
  );
}

export function FieldGroup({ error, children }: { error?: string; children: ReactNode }) {
  return (
    <View
      style={
        error
          ? { borderWidth: 1, borderColor: colors.danger, borderRadius: 12, padding: 8 }
          : undefined
      }
    >
      {children}
      <FieldError message={error} />
    </View>
  );
}
