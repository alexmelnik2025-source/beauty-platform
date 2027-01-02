import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { todayIn, type ClientApi, type Locale } from '../api';
import type { BookingPreset } from '../booking';
import { errorText } from '../errors';
import { readFavoriteSpecialists, useFavoriteSpecialists } from '../favoriteSpecialists';
import { formatInstant, parseInstant } from '../format';
import { fill, type Dictionary } from '../i18n';
import { searchWords, type SearchWords } from '../locales/searchWords';
import { dayText, lower, type FavoriteSpecialistItem } from '../offers';
import { themedStyles } from '../theme';
import { Button, colors, ErrorText, LoadingCards, Pressable } from '../ui';
import { clockText } from '../us';
import { favoriteFailure } from './FavoritesView';
import { ProfileEmpty } from './ProfileEmpty';
import { wrapText } from './profile/text';
import { Heart, Picture } from './search/parts';
import { useLargeText } from './useLargeText';

export type FavoriteKind = 'salons' | 'specialists';

/** "Salony | Specjaliści" at the top of "Ulubione". */
export function FavoriteTabs(props: {
  words: SearchWords;
  label: string;
  selected: FavoriteKind;
  onSelect: (kind: FavoriteKind) => void;
}) {
  const large = useLargeText();
  return (
    <View
      role="tablist"
      aria-label={props.label}
      aria-orientation={large ? 'vertical' : 'horizontal'}
      style={[styles.tabs, large && { flexDirection: 'column' }]}
    >
      {(['salons', 'specialists'] as const).map((kind) => {
        const selected = kind === props.selected;
        return (
          <Pressable
            key={kind}
            accessibilityRole="tab"
            accessibilityLabel={props.words[kind]}
            accessibilityState={{ selected }}
            aria-selected={selected}
            onPress={() => props.onSelect(kind)}
            style={[styles.tab, !large && { flex: 1 }, selected && styles.tabOn]}
          >
            <Text style={[styles.tabText, selected && styles.tabTextOn]}>{props.words[kind]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The specialists with the heart, newest first, each with the nearest free time. */
export function FavoritePeople(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visible: boolean;
  onBook: (slug: string, name: string, preset: BookingPreset) => void;
}) {
  const { api, t, locale, visible } = props;
  const words = searchWords[locale];
  const [items, setItems] = useState<FavoriteSpecialistItem[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    setFailed(null);
    try {
      const list = await readFavoriteSpecialists(api);
      if (latest.current === request) setItems(list);
    } catch (e) {
      if (latest.current === request) setFailed(e);
    }
  }, [api]);
  // Coming back from a booking: the time just taken is no longer the nearest one.
  useEffect(() => {
    if (!visible) return;
    void load();
    return () => {
      latest.current++;
    };
  }, [load, visible]);
  const { saved, changing, toggle } = useFavoriteSpecialists(api, true, (e) =>
    setError(favoriteFailure(api, e, t)),
  );
  const shown = items?.filter((item) => !saved || saved.has(item.staffId));
  return (
    <View style={{ gap: 12 }}>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {failed ? (
        <>
          <ErrorText>{errorText(failed, t)}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => void load()} />
        </>
      ) : !shown ? (
        <LoadingCards label={t.loading} />
      ) : null}
      {shown && !shown.length && !failed ? (
        <ProfileEmpty message={words.noFavorites} action={t.catalog.title} />
      ) : null}
      {shown?.map((person) => {
        const { salon, nearestTime, serviceId } = person;
        const reading = {
          words,
          locale,
          timeZone: salon.timezone,
          today: todayIn(salon.timezone),
        };
        const when =
          nearestTime &&
          fill(words.nearest, {
            when: `${lower(dayText(nearestTime.date, reading))}\u00a0${clockText(
              nearestTime.time,
              locale,
              salon.timezone,
            )}`,
          });
        return (
          <View key={person.staffId} role="article" aria-label={person.name} style={styles.card}>
            <View style={styles.person}>
              <Picture url={person.photoUrl} name={person.name} size={46} round />
              <View style={styles.facts}>
                <Text role="heading" aria-level={2} style={styles.name}>
                  {person.name}
                </Text>
                <Text style={styles.small}>{salon.name}</Text>
                <Text style={when && person.bookable ? styles.nearest : styles.small}>
                  {!person.bookable ? words.left : (when ?? untilText(person, words, locale))}
                </Text>
              </View>
              <Heart
                saved
                name={person.name}
                t={t}
                busy={changing === person.staffId}
                onPress={() => {
                  setError('');
                  void toggle(person.staffId);
                }}
              />
            </View>
            {!person.bookable ? null : nearestTime ? (
              <Button
                label={t.bonuses.book}
                a11yLabel={`${t.bonuses.book}: ${person.name}`}
                onPress={() => props.onBook(salon.slug, salon.name, { staffId: person.staffId })}
              />
            ) : serviceId ? (
              // The waiting list of the salon stands under the days without free times.
              <Button
                kind="secondary"
                label={words.notifyTitle}
                a11yLabel={`${words.notifyTitle}: ${person.name}`}
                onPress={() =>
                  props.onBook(salon.slug, salon.name, { serviceId, staffId: person.staffId })
                }
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function untilText(person: FavoriteSpecialistItem, words: SearchWords, locale: Locale) {
  const until = person.noTimesUntil;
  if (!until) return words.noTimes;
  // A day of the salon, or an instant: both name the same day there.
  const instant = Number.isNaN(parseInstant(until)) ? `${until}T12:00:00Z` : until;
  return fill(words.noTimesUntil, {
    date: formatInstant(instant, locale, {
      timeZone: instant === until ? person.salon.timezone : 'UTC',
      day: 'numeric',
      month: 'long',
    }),
  });
}

const styles = themedStyles(() => ({
  tabs: { flexDirection: 'row', padding: 4, borderRadius: 14, backgroundColor: colors.soft },
  tab: {
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: 11,
  },
  tabOn: { backgroundColor: colors.segment },
  tabText: {
    ...wrapText,
    maxWidth: '100%',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    color: colors.muted,
  },
  tabTextOn: { color: colors.onSegment },
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 12,
  },
  person: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  facts: { flex: 1, minWidth: 0, gap: 2 },
  name: { ...wrapText, color: colors.ink, fontSize: 17, fontWeight: '700' },
  small: { ...wrapText, color: colors.muted, fontSize: 15 },
  nearest: { ...wrapText, color: colors.ink, fontSize: 15, fontWeight: '600' },
}));
