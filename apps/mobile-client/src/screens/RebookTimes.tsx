import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, ClientAppointment, Locale, Slot } from '../api';
import type { BookingPreset } from '../booking';
import { formatDay, shortDay } from '../format';
import type { Dictionary } from '../i18n';
import { nearestTimes, watchNearestTimes } from '../nearestTimes';
import { Button, Card, colors, Pressable } from '../ui';
import { clockText } from '../us';
import { SoftButton } from './booking/SoftButton';
import { rebookWords } from './rebookWords';
import { useLargeText } from './useLargeText';
import { themedStyles } from '../theme';

/**
 * "Book again" with the three nearest times of the same service and specialist: a tap opens the
 * booking on its summary. Without free times (or with the specialist gone) — the ordinary button.
 */
export function RebookTimes(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  /** The past visit; nothing is shown when the salon no longer takes its service online. */
  visit: Pick<ClientAppointment, 'bookAgain' | 'timezone' | 'salon' | 'wishes'>;
  title: string;
  /** The line under the title; by default it names the times. */
  lead?: string;
  /** "Another time" under the times. */
  other?: boolean;
  onBook: (slug: string, name: string, preset: BookingPreset) => void;
}) {
  const { api, t, locale, visit, other = true } = props;
  const words = rebookWords[locale];
  const large = useLargeText();
  const again = visit.bookAgain;
  const { slug, serviceId, staffId } = again ?? {};
  const { timezone } = visit;
  const quick = Boolean(slug && serviceId && staffId && api.signedIn);
  const key = JSON.stringify([slug, serviceId, staffId]);
  const [found, setFound] = useState<{ key: string; slots: Slot[] }>();
  const [look, lookAgain] = useState(0);
  useEffect(() => watchNearestTimes(() => lookAgain((n) => n + 1)), []);
  useEffect(() => {
    if (!quick || !slug || !serviceId || !staffId) return;
    let live = true;
    nearestTimes(api, { slug, serviceId, staffId, timezone }).then(
      (slots) => live && setFound({ key, slots }),
      // The times are a shortcut: without them the ordinary way is still there.
      () => live && setFound({ key, slots: [] }),
    );
    return () => {
      live = false;
    };
  }, [api, quick, slug, serviceId, staffId, timezone, key, look]);
  if (!again) return null;
  const slots = !quick ? [] : found?.key === key ? found.slots : null;
  const preset = { serviceId: again.serviceId, staffId: again.staffId };
  const book = (at?: Slot) =>
    props.onBook(
      again.slug,
      visit.salon.name,
      at ? { ...preset, at, wishes: visit.wishes } : preset,
    );
  const lead = props.lead ?? (slots?.length === 0 ? t.visit.bookAgainHint : words.lead);
  return (
    <View role="region" aria-label={props.title} testID="rebook-times">
      <Card>
        <Text role="heading" aria-level={2} style={styles.title}>
          {props.title}
        </Text>
        <Text style={[styles.lead, large && { lineHeight: undefined }]}>{lead}</Text>
        {slots?.length === 0 ? (
          <View style={styles.actions}>
            <Button label={props.title} a11yLabel={t.visit.bookAgain} onPress={() => book()} />
          </View>
        ) : (
          <View style={styles.actions}>
            <View
              style={[styles.times, large && { flexDirection: 'column' }]}
              accessible={!slots}
              accessibilityLabel={slots ? undefined : t.loading}
              aria-busy={!slots}
            >
              {(slots ?? [null, null, null]).map((slot, i) =>
                slot ? (
                  <Pressable
                    key={slot.start}
                    accessibilityRole="button"
                    accessibilityLabel={`${clockText(slot.time, locale, timezone)}, ${formatDay(slot.date, locale, timezone)}`}
                    onPress={() => book(slot)}
                    style={({ pressed }) => [
                      styles.time,
                      large && styles.wide,
                      pressed && { opacity: 0.6 },
                    ]}
                  >
                    <Text style={styles.day}>{shortDay(slot.date, locale, timezone)}</Text>
                    <Text style={styles.clock}>{clockText(slot.time, locale, timezone)}</Text>
                  </Pressable>
                ) : (
                  <View key={i} aria-hidden style={[styles.time, styles.waiting]} />
                ),
              )}
            </View>
            {other ? <SoftButton label={words.other} onPress={() => book()} /> : null}
          </View>
        )}
      </Card>
    </View>
  );
}

const styles = themedStyles(() => ({
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  lead: { fontSize: 14, lineHeight: 20, color: colors.muted },
  actions: { gap: 10, marginTop: 8 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 76,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 24,
    backgroundColor: colors.card,
  },
  wide: { flexBasis: 'auto' },
  waiting: { backgroundColor: colors.background },
  day: { maxWidth: '100%', fontSize: 12, textAlign: 'center', color: colors.muted },
  clock: {
    maxWidth: '100%',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    color: colors.ink,
  },
}));
