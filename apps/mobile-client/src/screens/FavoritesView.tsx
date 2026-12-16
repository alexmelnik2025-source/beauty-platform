import { memo, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { FavoriteSalon, Locale } from '../api';
import { distinctFavoriteSalons } from '../favorite';
import type { Dictionary } from '../i18n';
import { OpenNow } from '../OpenNow';
import { addressText } from '../salon';
import { Button, Card, colors, Disclosure } from '../ui';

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
  const { t } = props;
  const items = useMemo(() => distinctFavoriteSalons(props.items), [props.items]);
  const removalPending = useRef(false);
  const [removing, setRemoving] = useState<string | null>(null);
  if (items.length === 0)
    return (
      <Text role="status" aria-live="polite" style={styles.empty}>
        {t.favorites.empty}
      </Text>
    );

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
            <Text role="heading" aria-level={2} style={styles.name}>
              {salon.name}
            </Text>
            <Text style={styles.muted}>{addressText(salon)}</Text>
            {salon.bookable ? (
              <View style={styles.status}>
                <OpenNow salon={salon} t={t} locale={props.locale} />
              </View>
            ) : null}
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
            <Disclosure label={t.catalog.more}>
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
                a11yLabel={`${t.favorites.remove}: ${salon.name}`}
                busy={removing === salon.slug}
                disabled={removing !== null && removing !== salon.slug}
                onPress={() => void remove(salon.slug)}
              />
            </Disclosure>
          </Card>
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  empty: { color: colors.muted, fontSize: 16, textAlign: 'center', paddingVertical: 12 },
  name: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  status: { marginBottom: 8 },
  paused: { color: colors.muted, fontSize: 14, fontStyle: 'italic', marginBottom: 8 },
});
