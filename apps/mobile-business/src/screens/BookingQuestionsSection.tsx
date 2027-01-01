import { Platform, StyleSheet, Switch, Text, View } from 'react-native';
import type { BusinessApi } from '../api';
import type { Dictionary } from '../i18n';
import { Card, colors, switchTouchTarget } from '../ui';
import { DrinkMenuEditor } from './DrinkMenuEditor';
import { useSalonValue, type SalonDraft } from './SalonDraft';

/** «Вопросы при записи»: three cards, each with its own switch; the drinks are tiles. */
export function BookingQuestionsSection(props: {
  draft: SalonDraft;
  api: BusinessApi;
  t: Dictionary;
  busy: boolean;
  validate: boolean;
  errors: Record<string, string>;
  inlineError: (message: string) => string;
}) {
  const { draft, t } = props;
  const w = t.settings.questions;
  const values = useSalonValue(draft, () => draft.values);

  const question = (
    key: 'askMood' | 'askDrink' | 'askNote',
    icon: string,
    title: string,
    hint: string,
  ) => (
    <View style={styles.row}>
      <View aria-hidden style={styles.icon}>
        <Text style={styles.emoji}>{icon}</Text>
      </View>
      <View style={styles.words}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.hint}>{hint}</Text>
      </View>
      <Switch
        style={switchTouchTarget}
        accessibilityLabel={title}
        accessibilityHint={hint}
        disabled={props.busy}
        value={values[key]}
        onValueChange={(on) => draft.change(key, on)}
        trackColor={{ true: colors.accent, false: colors.line }}
        thumbColor={colors.card}
        {...Platform.select({ web: { activeThumbColor: colors.card } })}
      />
    </View>
  );

  const showDrinks =
    values.askDrink ||
    Object.keys(props.errors).length > 0 ||
    (props.validate && values.drinkMenu.some((row) => !row.name.trim()));
  return (
    <>
      <Text style={styles.lead}>{w.hint}</Text>
      <Card>{question('askMood', '💬', w.mood, w.moodHint)}</Card>
      <Card>
        {question('askDrink', '☕', w.drinks, w.drinksHint)}
        {showDrinks ? <DrinkMenuEditor {...props} /> : null}
      </Card>
      <Card>{question('askNote', '✏️', w.note, w.noteHint)}</Card>
    </>
  );
}

const styles = StyleSheet.create({
  lead: { fontSize: 15, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emoji: { fontSize: 22 },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  hint: { fontSize: 14, color: colors.muted },
});
