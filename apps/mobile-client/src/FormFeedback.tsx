import { memo, useId, useRef } from 'react';
import { View } from 'react-native';
import type { FormFailure } from './errors';
import { Button, colors, ErrorText } from './ui';

export const FormFeedback = memo(function FormFeedback(props: {
  failure: FormFailure | null;
  retryLabel: string;
  busy?: boolean;
}) {
  const { failure, retryLabel, busy } = props;
  const retrying = useRef(false);
  if (!failure) return null;

  async function retry() {
    if (busy || retrying.current || !failure?.retry) return;
    retrying.current = true;
    try {
      // Also guard the current event when the screen sets busy and returns void.
      await failure.retry();
    } finally {
      retrying.current = false;
    }
  }
  return (
    <View style={{ gap: 4 }}>
      <ErrorText>{failure.message}</ErrorText>
      {failure.retry ? (
        <Button kind="secondary" label={retryLabel} onPress={retry} disabled={busy} />
      ) : null}
    </View>
  );
});

export function FieldGroup(props: { error?: string; errorId?: string; children: React.ReactNode }) {
  const id = useId();
  const errorId = props.error ? (props.errorId ?? id) : undefined;
  return (
    <View
      role={errorId && !props.errorId ? 'group' : undefined}
      aria-describedby={props.errorId ? undefined : errorId}
      style={
        props.error
          ? { gap: 4, borderColor: colors.danger, borderWidth: 1, borderRadius: 10, padding: 4 }
          : undefined
      }
    >
      {props.children}
      {props.error ? <ErrorText nativeID={errorId}>! {props.error}</ErrorText> : null}
    </View>
  );
}
