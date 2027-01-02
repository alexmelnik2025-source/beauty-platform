import { useEffect, useEffectEvent, useState } from 'react';
import { BackHandler, Keyboard, ScrollView, Text, View } from 'react-native';
import type { Locale } from '../api';
import type { FormFailure, WishField } from '../errors';
import { FormFeedback } from '../FormFeedback';
import type { Dictionary } from '../i18n';
import { Button, colors, Heading, Pressable } from '../ui';
import type { VisitWishes, WishQuestions } from '../wishes';
import { WishesPicker } from '../WishesPicker';
import { useLargeText } from './useLargeText';
import { visitCardWords } from './visitCardWords';
import { themedStyles } from '../theme';

/** "Wishes · Coffee, in silence ›": one line that opens the questions while they can change. */
export function WishesRow(props: {
  locale: Locale;
  summary: string;
  /** What "same as last time" stands for, on a line of its own. */
  details?: string;
  onPress?: () => void;
}) {
  const { summary, onPress } = props;
  const words = visitCardWords[props.locale];
  const large = useLargeText();
  const value = summary || words.add;
  const line = (
    <>
      <Text style={styles.rowTitle}>{words.wishes}</Text>
      <View style={[styles.value, large && { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' }]}>
        <Text
          numberOfLines={large ? undefined : 1}
          style={[styles.summary, large && { textAlign: 'left' }]}
        >
          {value}
        </Text>
        {onPress ? <Text style={styles.chevron}>›</Text> : null}
      </View>
    </>
  );
  const row = [styles.row, large && styles.stacked];
  const box = props.details ? styles.box : row;
  const content = props.details ? (
    <>
      <View style={[styles.line, large && styles.stacked]}>{line}</View>
      <Text style={styles.details}>{props.details}</Text>
    </>
  ) : (
    line
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[`${words.wishes}: ${value}`, props.details].filter(Boolean).join('. ')}
      onPress={onPress}
      style={({ pressed }) => [box, pressed && { opacity: 0.6 }]}
    >
      {content}
    </Pressable>
  ) : (
    <View accessible style={box}>
      {content}
    </View>
  );
}

/** The questions on their own page. Leaving with unsaved answers asks what to do with them. */
export function WishesPage(props: {
  t: Dictionary;
  locale: Locale;
  questions: WishQuestions;
  value: VisitWishes;
  changed: boolean;
  readOnly?: boolean;
  updated?: string;
  busy: boolean;
  invalid?: WishField;
  failure: FormFailure | null;
  onChange: (value: VisitWishes) => void;
  onSave: () => void;
  /** Leaves the page; answers that were not saved are dropped. */
  onClose: () => void;
}) {
  const { t, busy, changed, readOnly } = props;
  const words = visitCardWords[props.locale];
  const large = useLargeText();
  const [asking, setAsking] = useState(false);
  const question = asking && changed && !busy;
  const retry = props.failure?.retry;
  const failure =
    props.failure && retry
      ? {
          ...props.failure,
          retry: () => {
            setAsking(false);
            return retry();
          },
        }
      : props.failure;

  function back() {
    if (busy) return;
    if (!changed) return props.onClose();
    Keyboard.dismiss();
    setAsking((open) => !open);
  }
  const hardwareBack = useEffectEvent(back);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      hardwareBack();
      return true;
    });
    return () => sub.remove();
  }, []);
  function save() {
    setAsking(false);
    props.onSave();
  }

  const questionText = readOnly ? props.failure?.message : words.unsaved;
  const answer = large ? { width: '100%' as const } : styles.answer;
  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        style={{ flex: 1 }}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.page}
      >
        <View style={styles.top}>
          <Button kind="link" label={t.visit.back} disabled={busy} onPress={back} />
        </View>
        <Heading>{t.wishStep.title}</Heading>
        <WishesPicker
          page
          t={t}
          questions={props.questions}
          value={props.value}
          invalid={props.invalid}
          disabled={busy || readOnly}
          onChange={(value) => {
            setAsking(false);
            props.onChange(value);
          }}
        />
        {props.updated ? (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.rowTitle}>
            {words.updated}
            {'\n'}
            {props.updated}
          </Text>
        ) : null}
        <FormFeedback
          failure={question && readOnly ? null : failure}
          retryLabel={t.retry}
          busy={busy}
        />
        {question ? null : (
          <Button label={words.save} busy={busy} disabled={!changed || readOnly} onPress={save} />
        )}
      </ScrollView>
      {question ? (
        <View role="alertdialog" aria-label={questionText} style={styles.question}>
          <Text accessibilityLiveRegion="polite" style={styles.rowTitle}>
            {questionText}
          </Text>
          <View style={styles.answers}>
            <View style={answer}>
              <Button kind="secondary" label={words.discard} onPress={props.onClose} />
            </View>
            {!readOnly && (
              <View style={answer}>
                <Button label={words.save} onPress={save} />
              </View>
            )}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  box: {
    gap: 2,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  details: { fontSize: 14, lineHeight: 20, color: colors.muted },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  rowTitle: { fontSize: 16, fontWeight: '600', color: colors.ink },
  value: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  summary: { flex: 1, minWidth: 0, fontSize: 15, color: colors.muted, textAlign: 'right' },
  chevron: { fontSize: 20, lineHeight: 22, fontWeight: '600', color: colors.ink },
  page: { padding: 20, gap: 14 },
  top: { alignItems: 'flex-start', marginLeft: -8 },
  question: {
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  answer: { flexGrow: 1, flexBasis: 130 },
}));
