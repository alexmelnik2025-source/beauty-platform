import { Text, View } from 'react-native';
import type { Locale } from '../api';
import type { Dictionary } from '../i18n';
import { periodDate, type DraftRange, type RangeSide } from '../reportCalendar';
import { colors, Pressable } from '../ui';
import { reportPeriodWords } from './reportPeriodWords';
import { themedStyles } from '../theme';

/** «С» and «По» side by side as ordinary dates; a tap opens the calendar. */
export function ReportPeriodForm({
  range,
  active,
  today,
  locale,
  t,
  onPress,
}: {
  range: DraftRange;
  /** The day being picked now, with a black border. */
  active?: RangeSide | null;
  today: string;
  locale: Locale;
  t: Dictionary;
  onPress: (side: RangeSide) => void;
}) {
  return (
    <View style={styles.row}>
      {(['from', 'to'] as const).map((side) => {
        const date = range[side];
        const text = date
          ? periodDate(date, range[side === 'from' ? 'to' : 'from'], today, locale)
          : reportPeriodWords[locale].choose;
        return (
          <Pressable
            key={side}
            testID={'report-' + side}
            accessibilityRole="button"
            accessibilityLabel={`${t.schedule[side]}: ${text}`}
            accessibilityState={active === undefined ? undefined : { selected: active === side }}
            onPress={() => onPress(side)}
            style={[styles.box, active === side && styles.active]}
          >
            <Text style={styles.label}>{t.schedule[side]}</Text>
            <Text style={styles.date}>{text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  box: {
    flexGrow: 1,
    flexBasis: '45%',
    minWidth: 'auto',
    maxWidth: '100%',
    // One size with the thin and the thick border: the sheet must not jump.
    borderWidth: 2,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.card,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  active: { borderColor: colors.accent },
  label: { color: colors.muted, fontSize: 14 },
  date: { color: colors.ink, fontSize: 16, fontWeight: '700' },
}));
