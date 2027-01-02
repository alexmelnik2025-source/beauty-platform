import { useState } from 'react';
import { Text, View } from 'react-native';
import type { Dictionary } from '../i18n';
import { colors, Pressable } from '../ui';
import { ClientFiltersSheet, FilterChip } from './ClientFiltersSheet';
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
  const [open, setOpen] = useState(false);
  // Both presses can arrive before the sheet unmounts.
  let changed = false;
  function select(value: boolean) {
    setOpen(false);
    if (value === own || changed) return;
    changed = true;
    onChange(value);
  }
  const words = t.navigation;
  const label = own ? words.myCalendar : words.allStaff;
  return (
    <View style={s.row}>
      <Pressable
        testID="calendar-scope"
        accessibilityRole="button"
        accessibilityLabel={words.calendar + ': ' + label}
        aria-expanded={open}
        onPress={() => setOpen(true)}
        style={s.button}
      >
        <Text style={s.label}>{label} ⌄</Text>
      </Pressable>
      {open && (
        <ClientFiltersSheet
          testID="calendar-scope-sheet"
          title={words.calendar}
          closeLabel={t.visit.close}
          onClose={() => setOpen(false)}
        >
          {[false, true].map((value) => (
            <FilterChip
              key={String(value)}
              role="radio"
              label={value ? words.myCalendar : words.allStaff}
              checked={value === own}
              onPress={() => select(value)}
            />
          ))}
        </ClientFiltersSheet>
      )}
    </View>
  );
}

const s = themedStyles(() => ({
  row: { flexDirection: 'row' },
  button: {
    minHeight: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  label: { color: colors.ink, fontSize: 14, fontWeight: '700' },
}));
