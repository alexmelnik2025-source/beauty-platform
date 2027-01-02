import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Locale } from '../api';
import type { Dictionary } from '../i18n';
import { BASE, THEMES, type ThemeName } from '../palette';
import { themedStyles, useTheme } from '../theme';
import { colors, Heading, Pressable } from '../ui';
import { appearanceWords } from './appearanceWords';
import { wrapText } from './profile/text';
import { useLargeText } from './useLargeText';

/** The colours of the client's own app: five themes, the chosen one works at once. */
export function AppearanceScreen(props: {
  t: Dictionary;
  locale: Locale;
  onTheme: (theme: ThemeName) => void;
  onBack: () => void;
}) {
  const current = useTheme();
  const large = useLargeText();
  const words = appearanceWords[props.locale];
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.t.salon.back}
          onPress={props.onBack}
          style={styles.back}
        >
          <Text aria-hidden allowFontScaling={false} style={styles.arrow}>
            ‹
          </Text>
        </Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Heading>{words.title}</Heading>
        </View>
      </View>
      <Text style={styles.hint}>{words.hint}</Text>
      <View role="radiogroup" aria-label={words.title} style={styles.grid}>
        {THEMES.map((theme) => {
          const selected = theme === current;
          return (
            <View key={theme} style={[styles.cell, large && { width: '100%' }]}>
              <Pressable
                role="radio"
                accessibilityLabel={theme}
                accessibilityState={{ checked: selected }}
                aria-checked={selected}
                onPress={() => props.onTheme(theme)}
                style={[styles.tile, selected && styles.selected]}
              >
                <Sample theme={theme} />
                <Text style={styles.name}>{theme}</Text>
                {selected && (
                  <View style={styles.mark}>
                    <View style={styles.tick} />
                  </View>
                )}
              </Pressable>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

/** Half the page, half the buttons of that theme, whatever the current one is. */
function Sample({ theme }: { theme: ThemeName }) {
  const { page, accent } = BASE[theme];
  return (
    <View aria-hidden style={[styles.sample, { backgroundColor: page }]}>
      <View style={[styles.half, { backgroundColor: accent }]} />
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 16, paddingTop: 22, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrow: { fontSize: 24, lineHeight: 28, color: colors.ink },
  hint: { ...wrapText, fontSize: 14, lineHeight: 20, color: colors.muted, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5, rowGap: 10 },
  cell: { width: '33.33%', minWidth: 96, paddingHorizontal: 5 },
  tile: {
    minHeight: 108,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 9,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  selected: { borderWidth: 2, padding: 8, borderColor: colors.ink },
  sample: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.field,
    overflow: 'hidden',
    alignItems: 'flex-end',
  },
  half: { width: '50%', height: '100%' },
  name: { ...wrapText, fontSize: 13, fontWeight: '600', textAlign: 'center', color: colors.ink },
  mark: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  tick: {
    width: 9,
    height: 5,
    marginTop: -2,
    borderLeftWidth: 1.5,
    borderBottomWidth: 1.5,
    borderColor: colors.onAccent,
    transform: [{ rotate: '-45deg' }],
  },
}));
