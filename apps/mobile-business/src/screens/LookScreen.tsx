import { useEffect } from 'react';
import { BackHandler, ScrollView, Text, View } from 'react-native';
import type { Locale } from '../api';
import type { Dictionary } from '../i18n';
import { lookWords } from '../locales/lookWords';
import { BASE, THEMES } from '../palette';
import { themedStyles } from '../theme';
import { useTheme } from '../themeChoice';
import { Button, colors, ErrorText, Heading, Pressable } from '../ui';

/** Everyone's own colours of the app, kept on this device only (owner 02.01.2027). */
export function LookScreen({
  t,
  locale,
  onBack,
}: {
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
}) {
  const w = lookWords[locale];
  const { theme: chosen, choose, unsaved } = useTheme();

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  return (
    <ScrollView testID="look" contentContainerStyle={styles.screen}>
      <View style={styles.back}>
        <Button kind="link" label={t.history.back} onPress={onBack} />
      </View>
      <Heading>{w.look}</Heading>
      <Text style={styles.hint}>{w.lookHint}</Text>
      <View role="radiogroup" accessibilityLabel={w.look} style={styles.grid}>
        {THEMES.map((name) => {
          const { page, accent } = BASE[name];
          const on = name === chosen;
          return (
            <Pressable
              key={name}
              accessibilityRole="radio"
              accessibilityLabel={name}
              accessibilityState={{ checked: on }}
              onPress={() => choose(name)}
              style={[styles.tile, on && styles.chosen]}
            >
              <View aria-hidden style={[styles.swatch, { backgroundColor: page }]}>
                <View style={[styles.half, { backgroundColor: accent }]} />
              </View>
              <Text style={styles.name}>{name}</Text>
              {on && (
                <View aria-hidden style={styles.tick}>
                  <Text allowFontScaling={false} style={styles.tickText}>
                    ✓
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
      {unsaved && <ErrorText>{w.unsaved}</ErrorText>}
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 16, gap: 12, flexGrow: 1, backgroundColor: colors.background },
  back: { alignItems: 'flex-start' },
  hint: { fontSize: 15, lineHeight: 21, color: colors.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    flexGrow: 1,
    flexBasis: '30%',
    maxWidth: '49%',
    minHeight: 112,
    paddingVertical: 12,
    paddingHorizontal: 4,
    gap: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.card,
  },
  chosen: { borderColor: colors.accent },
  swatch: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
    alignItems: 'flex-end',
  },
  half: { width: '50%', height: '100%' },
  name: { fontSize: 14, fontWeight: '600', color: colors.ink, textAlign: 'center' },
  tick: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  tickText: { fontSize: 12, fontWeight: '700', color: colors.onAccent },
}));
