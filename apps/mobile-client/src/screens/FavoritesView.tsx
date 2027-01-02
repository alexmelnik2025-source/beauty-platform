import { wrapText } from './profile/text';
import { errorText } from '../errors';
import { favoriteLabel } from './clientAccessibility';
import { ProfileEmpty } from './ProfileEmpty';
import { type ReactNode, memo, useMemo, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { ApiError, type ClientApi, type FavoriteSalon, type Locale } from '../api';
import { distinctFavoriteSalons } from '../favorite';
import type { Dictionary } from '../i18n';
import { OpenNow } from '../OpenNow';
import { addressText } from '../salon';
import { Button, Card, colors, Disclosure } from '../ui';
import { themedStyles, useTheme } from '../theme';

// The signed-in visits tab stays mounted while discovery screens are open.
// Share its session reset with both hearts, scoped to this app's API instance.
const sessionHandlers = new WeakMap<ClientApi, () => void>();

export function registerFavoriteSession(api: ClientApi, onSessionEnded: () => void) {
  sessionHandlers.set(api, onSessionEnded);
  return () => {
    sessionHandlers.delete(api);
  };
}

export function favoriteFailure(api: ClientApi, error: unknown, t: Dictionary) {
  if (api.signedIn) return errorText(error, t);
  sessionHandlers.get(api)?.();
  return '';
}

function hasSlug(salon: FavoriteSalon) {
  return typeof salon?.slug === 'string' && salon.slug.trim() !== '';
}

export async function removeEntry(api: ClientApi, tab: 'favorites' | 'upcoming', id: string) {
  try {
    if (tab === 'favorites') await withNetworkTimeout(api.removeFavorite(id));
    else await withNetworkTimeout(api.leaveWaitlist(id));
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404) || !api.signedIn) throw error;
    // A previous attempt may have succeeded but lost its reply.
    if (tab === 'favorites') {
      const list = await withNetworkTimeout(api.favorites());
      // An unidentified row could still be the salon we tried to remove.
      if (!Array.isArray(list?.items) || list.items.some((s) => !hasSlug(s) || s.slug === id))
        throw error;
    } else if ((await withNetworkTimeout(api.waitlist())).items.some((entry) => entry.id === id)) {
      throw error;
    }
  }
}

export function changeFavorite(api: ClientApi, slug: string, saved: boolean) {
  return saved ? removeEntry(api, 'favorites', slug) : withNetworkTimeout(api.addFavorite(slug));
}

/**
 * "Favourites": the salons the client saved, newest first — book, open the salon's page or
 * take it off the list. A salon that paused online booking stays, greyed out.
 * Task 367: "Otwarte · do 20:00" on each bookable salon — today's real hours, as in the catalogue.
 */
export const FavoritesView = memo(function FavoritesView(props: {
  t: Dictionary;
  locale: Locale;
  items: FavoriteSalon[];
  onOpen: (slug: string, name: string) => void;
  onBook: (slug: string, name: string) => void;
  /** Resolves when the server has removed it (the list then reloads). */
  onRemove: (slug: string) => Promise<void>;
}) {
  useTheme();
  const { t } = props;
  const items = useMemo(() => {
    if (!Array.isArray(props.items)) return [];
    return distinctFavoriteSalons(
      props.items.filter(
        (salon) => hasSlug(salon) && typeof salon.name === 'string' && salon.name.trim() !== '',
      ),
    );
  }, [props.items]);
  const removalPending = useRef(false);
  const [removing, setRemoving] = useState<string | null>(null);
  if (items.length === 0)
    return <ProfileEmpty message={t.favorites.empty} action={t.catalog.title} />;

  const remove = async (slug: string) => {
    if (removalPending.current) return;
    removalPending.current = true;
    setRemoving(slug);
    try {
      await props.onRemove(slug);
    } finally {
      removalPending.current = false;
      setRemoving(null);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      {items.map((salon) => (
        <View key={salon.slug} role="article" aria-label={salon.name}>
          <Card>
            <FavoriteInfo salon={salon} t={t} locale={props.locale} />
            {salon.bookable ? (
              <Button
                label={t.salon.book}
                a11yLabel={`${t.salon.book}: ${salon.name}`}
                onPress={() => props.onBook(salon.slug, salon.name)}
                disabled={removing !== null}
              />
            ) : (
              <Text style={styles.paused}>{t.favorites.notBookable}</Text>
            )}
            <FavoriteActions label={t.catalog.more} salon={salon.name}>
              {salon.bookable ? (
                <Button
                  kind="link"
                  label={`${t.favorites.open} ›`}
                  a11yLabel={`${t.favorites.open}: ${salon.name}`}
                  disabled={removing !== null}
                  onPress={() => props.onOpen(salon.slug, salon.name)}
                />
              ) : null}
              <Button
                kind="link"
                label={t.favorites.remove}
                a11yLabel={favoriteLabel(t, true, salon.name)}
                busy={removing === salon.slug}
                disabled={removing !== null && removing !== salon.slug}
                onPress={() => void remove(salon.slug)}
              />
            </FavoriteActions>
          </Card>
        </View>
      ))}
    </View>
  );
});

function FavoriteActions({
  label,
  salon,
  children,
}: {
  label: string;
  salon: string;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  if (Platform.OS === 'web') return <Disclosure label={label}>{children}</Disclosure>;
  return (
    <View style={{ gap: 8 }}>
      <Button
        kind="link"
        label={`${label} ${expanded ? '▾' : '▸'}`}
        a11yLabel={`${label}: ${salon}`}
        expanded={expanded}
        onPress={() => setExpanded((open) => !open)}
      />
      {expanded && <View style={{ gap: 8 }}>{children}</View>}
    </View>
  );
}

function hasSchedule({ timezone, todayHours }: FavoriteSalon) {
  // An empty array means a day off. Missing hours or an unknown zone tell us nothing.
  if (!timezone || !Array.isArray(todayHours)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    return false;
  }
  return todayHours.every(
    (interval) =>
      typeof interval?.start === 'string' &&
      interval.start.trim() &&
      typeof interval.end === 'string' &&
      interval.end.trim(),
  );
}

const FavoriteInfo = memo(function FavoriteInfo({
  salon,
  t,
  locale,
}: {
  salon: FavoriteSalon;
  t: Dictionary;
  locale: Locale;
}) {
  useTheme();
  return (
    <>
      <Text role="heading" aria-level={2} style={styles.name}>
        {salon.name}
      </Text>
      <Text style={styles.muted}>
        {addressText({
          addressLine: typeof salon.addressLine === 'string' ? salon.addressLine : '',
          postalCode: typeof salon.postalCode === 'string' ? salon.postalCode : '',
          city: typeof salon.city === 'string' ? salon.city : '',
          state: salon.state,
        })}
      </Text>
      {salon.bookable && hasSchedule(salon) ? (
        <View style={styles.status}>
          <OpenNow salon={salon} t={t} locale={locale} />
        </View>
      ) : null}
    </>
  );
});

const styles = themedStyles(() => ({
  name: { ...wrapText, color: colors.ink, fontSize: 17, fontWeight: '700' },
  muted: { ...wrapText, color: colors.muted, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  status: { marginBottom: 8 },
  paused: { ...wrapText, color: colors.muted, fontSize: 14, fontStyle: 'italic', marginBottom: 8 },
}));
