import { useLargeText } from './useLargeText';
import { wrapText } from './profile/text';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { Button, colors, ErrorText } from '../ui';

export function VisitLinkButton(props: {
  label: string;
  success: string;
  openError: string;
  disabled?: boolean;
  missingError?: string;
  retry: string;
  getUrl: () => string | Promise<string>;
  requestError?: (cause: unknown) => string;
}) {
  const large = useLargeText();
  const opening = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<'success' | { error: string } | null>(null);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function open() {
    if (props.disabled || opening.current) return;
    opening.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      let url: string;
      try {
        url = await props.getUrl();
      } catch (cause) {
        if (!mounted.current) return;
        setFeedback({ error: props.requestError?.(cause) ?? props.openError });
        return;
      }
      if (!mounted.current) return;
      if (!url?.trim()) {
        setFeedback({ error: props.missingError ?? props.openError });
        return;
      }
      url = url.trim();
      if (!['https:', 'http:'].includes(new URL(url).protocol)) throw new Error('Invalid link');
      if (Platform.OS === 'web') {
        const tab = window.open(url, '_blank');
        if (!tab) throw new Error('Popup blocked');
        tab.opener = null;
      } else {
        await Linking.openURL(url);
      }
      setFeedback('success');
    } catch {
      setFeedback({ error: props.openError });
    } finally {
      opening.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={[{ gap: 6 }, large && { minWidth: 0, maxWidth: '100%', alignSelf: 'stretch' }]}>
      <Button
        kind="secondary"
        label={
          feedback && feedback !== 'success'
            ? `${props.label}${large ? '\n' : ' · '}${props.retry}`
            : props.label
        }
        a11yLabel={props.label}
        busy={busy}
        disabled={props.disabled}
        onPress={() => void open()}
      />
      {feedback === 'success' ? (
        <Text
          role="status"
          accessibilityLiveRegion="polite"
          style={[{ color: colors.muted }, large && wrapText]}
        >
          {props.success}
        </Text>
      ) : feedback ? (
        <ErrorText>{feedback.error}</ErrorText>
      ) : null}
    </View>
  );
}
