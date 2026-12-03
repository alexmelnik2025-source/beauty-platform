import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  type ComponentRef,
  type ReactNode,
  type Ref,
} from 'react';
import {
  AccessibilityInfo,
  Platform,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { colors } from './ui';

type Input = ComponentRef<typeof TextInput>;

// React runs sibling effects in form order. Focus once after all errors in this commit are attached.
const pendingFocus = new Set<Input>();
function focusFirstError(input: Input) {
  if (!pendingFocus.size) {
    queueMicrotask(() => {
      const first = pendingFocus.values().next().value;
      pendingFocus.clear();
      first?.focus();
    });
  }
  pendingFocus.add(input);
  return () => {
    pendingFocus.delete(input);
  };
}

export function FieldError({ message, nativeID }: { message?: string; nativeID?: string }) {
  useEffect(() => {
    if (message && Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
    }
  }, [message]);

  return message ? (
    <Text
      role="alert"
      accessibilityLiveRegion={Platform.OS === 'android' ? 'polite' : undefined}
      nativeID={nativeID}
      style={{ color: colors.danger, fontSize: 15, flexShrink: 1 }}
    >
      ! {message}
    </Text>
  ) : null;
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
  const field = useRef<Input>(null);
  useImperativeHandle((input as { ref?: Ref<Input> }).ref, () => field.current!);
  const invalid = !!error;
  const editable = input.editable !== false && !input.readOnly;
  useEffect(() => {
    if (invalid && editable && field.current) return focusFirstError(field.current);
  }, [invalid, editable]);
  return (
    <View style={[{ minWidth: 0, flexShrink: 1 }, containerStyle]}>
      <TextInput
        placeholderTextColor={colors.placeholder}
        {...input}
        ref={field}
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
