import { Text, View } from 'react-native';
import type { Dictionary } from '../i18n';
import { colors, Pressable } from '../ui';
import { themedStyles } from '../theme';

/** A specialist's switch: everyone's columns or only the own one (day, week and month). */
export function CalendarScope({
  t,
  own,
  onChange,
}: {
  t: Dictionary;
  own: boolean;
  onChange: (own: boolean) => void;
}) {
  // Both presses can arrive before the next render.
  let changed = false;
  function select(value: boolean) {
    if (value === own || changed) return;
    changed = true;
    onChange(value);
  }
  const words = t.navigation;
  return (
    <View
      testID="calendar-scope"
      accessibilityRole="radiogroup"
      accessibilityLabel={words.calendar}
      style={s.row}
    >
      {[true, false].map((value) => {
        const checked = value === own;
        const label = value ? words.myCalendar : words.allStaff;
        return (
          <Pressable
            key={String(value)}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityState={{ checked }}
            aria-checked={checked}
            onPress={() => select(value)}
            style={[s.chip, checked && s.active]}
          >
            <Text style={[s.label, checked && s.light]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minHeight: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  active: { backgroundColor: colors.summary, borderColor: colors.summary },
  label: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  light: { color: colors.onAccent },
}));
