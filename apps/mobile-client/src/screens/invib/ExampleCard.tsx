import { Text, View } from 'react-native';
import type { Locale } from '../../api';
import type { BookingPreset } from '../../booking';
import { fill } from '../../i18n';
import { themedStyles, useBranded } from '../../theme';
import { colors, Pressable } from '../../ui';
import { invibWords } from './invibWords';
import { WorkPhoto } from './WorkPhoto';

/** N24: "Chcę podobny efekt" in the summary of a booking made from a work; may be left out. */
export function ExampleCard(props: {
  work: NonNullable<BookingPreset['invibWork']>;
  locale: Locale;
  /** "Usuń" of the language. */
  remove: string;
  busy: boolean;
  onRemove: () => void;
}) {
  const styles = useBranded(sheet);
  const words = invibWords[props.locale];
  return (
    <View style={styles.card}>
      <WorkPhoto url={props.work.smallUrl} label={words.like} style={styles.photo} />
      <View style={styles.texts}>
        <Text style={styles.title}>{words.like}</Text>
        <Text style={styles.text}>{fill(words.seen, { name: props.work.specialistName })}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${props.remove}: ${words.like}`}
        disabled={props.busy}
        onPress={props.onRemove}
        style={styles.remove}
      >
        <Text aria-hidden style={styles.sign}>
          ×
        </Text>
      </Pressable>
    </View>
  );
}

const sheet = themedStyles(() => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  photo: { width: 56, height: 70 },
  texts: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  text: { fontSize: 14, lineHeight: 20, color: colors.muted },
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sign: { fontSize: 22, lineHeight: 26, color: colors.muted },
}));
