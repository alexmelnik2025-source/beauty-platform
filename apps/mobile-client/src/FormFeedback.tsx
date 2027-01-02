import { memo, useId, useRef } from 'react';
import { View } from 'react-native';
import type { FormFailure } from './errors';
import { Button, colors, ErrorText } from './ui';
import { useTheme } from './theme';

export const FormFeedback = memo(function FormFeedback(props: {
  failure: FormFailure | null;
  retryLabel: string;
  busy?: boolean;
}) {
  useTheme();
  const { failure, retryLabel, busy } = props;
  const retrying = useRef(false);
  const message = failure?.message?.trim();
  const canRetry = failure?.retry && retryLabel?.trim();
  if (!message && !canRetry) return null;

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
      {message ? <ErrorText>{failure?.message}</ErrorText> : null}
      {canRetry ? (
        <Button kind="secondary" label={retryLabel} onPress={retry} disabled={busy} />
      ) : null}
    </View>
  );
});

export function FieldGroup(props: { error?: string; errorId?: string; children: React.ReactNode }) {
  const id = useId();
  const suppliedId = props.errorId?.trim();
  const errorId = props.error?.trim() ? suppliedId || id : undefined;
  return (
    <View
      role={errorId && !suppliedId ? 'group' : undefined}
      aria-describedby={suppliedId ? undefined : errorId}
      style={
        errorId
          ? { gap: 4, borderColor: colors.danger, borderWidth: 1, borderRadius: 10, padding: 4 }
          : undefined
      }
    >
      {props.children}
      {errorId ? <ErrorText nativeID={errorId}>! {props.error}</ErrorText> : null}
    </View>
  );
}
