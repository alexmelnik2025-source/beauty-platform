import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ClientApi, Locale } from './api';
import { errorText } from './errors';
import type { Dictionary } from './i18n';
import { KeyboardSafe } from './KeyboardSafe';
import { reportWords, type ReportReason } from './screens/reportWords';
import { themedStyles, useBranded } from './theme';
import { Button, Chip, colors, ErrorText, FieldInput, Heading, Pressable } from './ui';
import { withNetworkTimeout } from './withNetworkTimeout';

/**
 * N97: "Zgłoś" at a photo or a review — a reason from the list and, if wanted, a few words. For a
 * signed-in client only: one person complains once about one thing.
 */
export function ReportButton(props: {
  api: ClientApi;
  locale: Locale;
  t: Dictionary;
  about: { photoId: string } | { reviewId: string };
}) {
  const { api, t, about } = props;
  const styles = useBranded(sheet);
  const words = reportWords[props.locale];
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [text, setText] = useState('');
  const [state, setState] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState('');
  if (!api.signedIn) return null;

  async function send() {
    if (!reason) return;
    setState('sending');
    setError('');
    try {
      await withNetworkTimeout(api.report({ ...about, reason, text: text.trim() || undefined }));
      setState('sent');
    } catch (e) {
      setState('form');
      setError(errorText(e, t));
    }
  }

  const close = () => setOpen(false);
  return (
    <>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.open}>
        <Text style={styles.openText}>{words.report}</Text>
      </Pressable>
      {open ? (
        <Modal visible transparent onRequestClose={close}>
          <KeyboardSafe style={styles.overlay}>
            <Pressable
              accessible={false}
              focusable={false}
              aria-hidden
              importantForAccessibility="no"
              style={StyleSheet.absoluteFill}
              onPress={close}
            />
            <View
              style={styles.sheet}
              accessibilityViewIsModal
              role="dialog"
              aria-label={words.report}
            >
              <Heading>{words.report}</Heading>
              {state === 'sent' ? (
                <Text role="status" aria-live="polite" style={styles.text}>
                  {words.sent}
                </Text>
              ) : (
                <ScrollView
                  style={styles.scroll}
                  contentContainerStyle={styles.form}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={styles.chips}>
                    {(Object.keys(words.reasons) as ReportReason[]).map((key) => (
                      <Chip
                        key={key}
                        label={words.reasons[key]}
                        pressed={reason === key}
                        onPress={() => setReason(key)}
                      />
                    ))}
                  </View>
                  <FieldInput
                    accessibilityLabel={words.details}
                    placeholder={words.details}
                    placeholderTextColor={colors.muted}
                    value={text}
                    onChangeText={setText}
                    maxLength={500}
                    multiline
                    style={styles.input}
                  />
                  {error ? <ErrorText>{error}</ErrorText> : null}
                  <Button
                    label={words.send}
                    disabled={!reason}
                    busy={state === 'sending'}
                    onPress={() => void send()}
                  />
                </ScrollView>
              )}
              <Button kind="link" label={t.salon.closePhoto} onPress={close} />
            </View>
          </KeyboardSafe>
        </Modal>
      ) : null}
    </>
  );
}

const sheet = themedStyles(() => ({
  open: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  openText: { color: colors.muted, fontSize: 14, textDecorationLine: 'underline' },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '94%',
    padding: 20,
    paddingBottom: 24,
    gap: 10,
    backgroundColor: colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  form: { gap: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  text: { color: colors.ink, fontSize: 16 },
  input: {
    minHeight: 80,
    padding: 12,
    fontSize: 16,
    color: colors.ink,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    textAlignVertical: 'top',
  },
}));
