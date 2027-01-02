import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError, type BrandColor, type BusinessApi, type Locale, type Location } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { lookWords } from '../locales/lookWords';
import { BASE, BRAND_COLORS, brandOf, edgeOf, textOn, withBrand, type ThemeName } from '../palette';
import { themedStyles } from '../theme';
import { Button, Card, colors, ErrorText, Heading, LoadingCards, Pressable } from '../ui';
import { locationCache } from './MessagesScreen';
import type { SalonChoice } from './SalonsScreen';

const NONE: BrandColor = BRAND_COLORS[0];
const presetOf = (color: unknown): BrandColor =>
  BRAND_COLORS.find((preset) => preset === brandOf(color)) ?? NONE;

/** One colour of the salon for its page and the booking; only the owner gets here. */
export function BrandColorScreen({
  api,
  t,
  locale,
  salon,
  onBack,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
}) {
  const w = lookWords[locale];
  const { orgId, locationId } = salon;
  const [location, setLocation] = useState<Pick<Location, 'version' | 'brandColor'> | null>(null);
  const [draft, setDraft] = useState<BrandColor | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const kept = presetOf(location?.brandColor);
  const color = draft ?? kept;

  const load = useCallback(async () => {
    try {
      const fresh = await api.location(orgId, locationId);
      if (active.current) setLocation(fresh);
    } catch (e) {
      if (active.current) setError(errorText(e, t) || t.offline.title);
    }
  }, [api, orgId, locationId, t]);

  useEffect(() => {
    active.current = true;
    void load();
    return () => {
      active.current = false;
    };
  }, [load]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  async function save() {
    if (!location || busy) return;
    setBusy(true);
    setError('');
    try {
      const fresh = await api.updateLocation(orgId, locationId, location.version, {
        brandColor: color === NONE ? null : color,
      });
      if (!active.current) return;
      setLocation(fresh);
      setDraft(null);
      setSaved(true);
    } catch (e) {
      if (!active.current) return;
      if (e instanceof ApiError && e.status === 409) {
        // The choice stays; the next press saves it over the fresh settings.
        await load();
        if (active.current) setError(t.salon.changedMeanwhile);
      } else setError(errorText(e, t) || t.offline.title);
    } finally {
      // Other settings screens must read the new version.
      locationCache.clear(salon);
      if (active.current) setBusy(false);
    }
  }

  return (
    <ScrollView testID="brand-color" contentContainerStyle={styles.screen}>
      <View style={styles.back}>
        <Button kind="link" label={t.history.back} onPress={onBack} />
      </View>
      <Heading>{w.brand}</Heading>
      <Text style={styles.hint}>{w.brandHint}</Text>
      {!location ? (
        error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button
              kind="secondary"
              label={t.retry}
              onPress={() => {
                setError('');
                void load();
              }}
            />
          </>
        ) : (
          <LoadingCards label={t.loading} />
        )
      ) : (
        <>
          <Card>
            <Text style={styles.label}>{w.preview}</Text>
            <View style={styles.previews}>
              {(['Classic', 'Midnight'] as const).map((theme) => (
                <View key={theme} style={styles.previewColumn}>
                  <Preview
                    theme={theme}
                    color={color}
                    name={salon.locationName}
                    tabs={[t.services.open, t.shop.open]}
                    book={w.book}
                  />
                  <Text style={styles.caption}>{theme === 'Classic' ? w.light : w.dark}</Text>
                </View>
              ))}
            </View>
          </Card>
          <View role="radiogroup" accessibilityLabel={w.brand} style={styles.swatches}>
            {BRAND_COLORS.map((preset, i) => {
              const on = preset === color;
              return (
                <Pressable
                  key={preset}
                  testID={'brand-' + preset}
                  accessibilityRole="radio"
                  accessibilityLabel={
                    preset === NONE
                      ? w.none
                      : fill(w.color, { n: String(i + 1), total: String(BRAND_COLORS.length) })
                  }
                  accessibilityState={{ checked: on, disabled: busy }}
                  disabled={busy}
                  onPress={() => {
                    setDraft(preset === kept ? null : preset);
                    setSaved(false);
                    setError('');
                  }}
                  style={[styles.ring, on && styles.ringOn]}
                >
                  <View style={[styles.dot, { backgroundColor: preset }]} />
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.hint}>{w.textHint}</Text>
          {error ? <ErrorText>{error}</ErrorText> : null}
          {saved && (
            <Text role="status" accessibilityLiveRegion="polite" style={styles.saved}>
              {t.salon.saved}
            </Text>
          )}
          <Button label={t.salon.save} busy={busy} disabled={draft === null} onPress={save} />
        </>
      )}
    </ScrollView>
  );
}

/** The salon's page as its client sees it, drawn small; the client's own theme around the colour. */
function Preview({
  theme,
  color,
  name,
  tabs,
  book,
}: {
  theme: ThemeName;
  color: BrandColor;
  name: string;
  tabs: string[];
  book: string;
}) {
  const brand = brandOf(color);
  const p = brand ? withBrand(BASE[theme], brand) : BASE[theme];
  const on = textOn(p.accent);
  const filled = { backgroundColor: p.accent, borderColor: edgeOf(p.accent, p.dark) ?? p.accent };
  const word = (style: object, text: string) => (
    <Text allowFontScaling={false} numberOfLines={1} style={style}>
      {text}
    </Text>
  );
  const bar = (width: `${number}%`, backgroundColor: string) => (
    <View style={{ width, height: 5, borderRadius: 3, backgroundColor }} />
  );
  return (
    <View
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={'brand-preview-' + theme}
      style={[mini.page, { backgroundColor: p.page, borderColor: colors.line }]}
    >
      <View style={mini.photo} />
      <View style={[mini.head, { backgroundColor: p.card }]}>
        {word([mini.name, { color: p.ink }] as object, name)}
        {bar('60%', p.line)}
        <View style={[mini.tabs, { backgroundColor: p.soft }]}>
          {tabs.map((tab, i) => (
            <View
              key={tab}
              style={[
                mini.tab,
                i === 0 && (brand ? filled : { backgroundColor: p.card, borderColor: p.card }),
              ]}
            >
              {word([mini.tabText, { color: i ? p.muted : brand ? on : p.ink }] as object, tab)}
            </View>
          ))}
        </View>
      </View>
      {[0, 1].map((row) => (
        <View key={row} style={[mini.row, { backgroundColor: p.card, borderColor: p.line }]}>
          <View style={mini.lines}>
            {bar('85%', p.ink)}
            {bar('55%', p.muted)}
          </View>
          <View style={[mini.small, filled]}>
            {word([mini.smallText, { color: on }] as object, book)}
          </View>
        </View>
      ))}
      <View style={mini.times}>
        {['10:00', '11:30', '13:00'].map((time, i) => (
          <View
            key={time}
            style={[mini.time, i === 1 ? filled : { backgroundColor: p.card, borderColor: p.line }]}
          >
            {word([mini.timeText, { color: i === 1 ? on : p.ink }] as object, time)}
          </View>
        ))}
      </View>
      <View style={[mini.button, filled]}>
        {word([mini.buttonText, { color: on }] as object, book)}
      </View>
    </View>
  );
}

const mini = StyleSheet.create({
  page: { borderRadius: 16, borderWidth: 1, overflow: 'hidden', paddingBottom: 10, gap: 6 },
  // A photo is dark in every theme.
  photo: { height: 46, backgroundColor: '#3a3532' },
  head: { padding: 8, gap: 6, marginTop: -14, borderTopLeftRadius: 10, borderTopRightRadius: 10 },
  name: { fontSize: 12, fontWeight: '700' },
  tabs: { flexDirection: 'row', borderRadius: 8, padding: 2 },
  tab: {
    flex: 1,
    minWidth: 0,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingVertical: 4,
    paddingHorizontal: 2,
    alignItems: 'center',
  },
  tabText: { fontSize: 10, fontWeight: '600' },
  row: {
    marginHorizontal: 8,
    padding: 7,
    gap: 6,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  lines: { flex: 1, minWidth: 0, gap: 5 },
  small: {
    maxWidth: '62%',
    borderRadius: 7,
    borderWidth: 1,
    paddingVertical: 4,
    paddingHorizontal: 5,
  },
  smallText: { fontSize: 9, fontWeight: '600' },
  times: { flexDirection: 'row', gap: 4, marginHorizontal: 8 },
  time: {
    flex: 1,
    minWidth: 0,
    borderRadius: 7,
    borderWidth: 1,
    paddingVertical: 5,
    alignItems: 'center',
  },
  timeText: { fontSize: 10, fontWeight: '600' },
  button: {
    marginHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    paddingVertical: 7,
    alignItems: 'center',
  },
  buttonText: { fontSize: 11, fontWeight: '600' },
});

const styles = themedStyles(() => ({
  screen: { padding: 16, gap: 12, flexGrow: 1, backgroundColor: colors.background },
  back: { alignItems: 'flex-start' },
  hint: { fontSize: 15, lineHeight: 21, color: colors.muted },
  label: { fontSize: 15, fontWeight: '700', color: colors.ink, marginBottom: 6 },
  previews: { flexDirection: 'row', gap: 10 },
  previewColumn: { flex: 1, minWidth: 0, gap: 6 },
  caption: { fontSize: 13, color: colors.muted, textAlign: 'center' },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  ring: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringOn: { borderColor: colors.ink },
  dot: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: 'rgba(128,128,128,0.5)',
  },
  saved: { color: colors.success, fontSize: 15 },
}));
