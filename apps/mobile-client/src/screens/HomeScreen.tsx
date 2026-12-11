import { useEffect, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ClientApi, DirectorySalon, Locale, Specialty } from '../api';
import { API_URL } from '../config';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { clientLocation } from '../clientLocation';
import { nearestSalons } from '../location';
import { SalonRating } from '../OpenNow';
import type { RecentSalon } from '../recent';
import { addressText } from '../salon';
import { Button, colors, ErrorText, Heading, Pressable } from '../ui';
import { RecentSalons } from './RecentSalons';

const categories = [
  [
    ['barber', '✂'],
    ['hairdresser', '✁'],
  ],
  [
    ['nails', '💅'],
    ['cosmetologist', '✧'],
  ],
  [
    ['brows_lashes', '◠'],
    ['makeup', '💄'],
  ],
  [['massage', '♨']],
] as const;

export function HomeScreen(props: {
  api: ClientApi;
  locale: Locale;
  t: Dictionary;
  recent: RecentSalon[];
  onSearch: (specialty?: Specialty) => void;
  onOpen: (salon: RecentSalon) => void;
  onClear: () => void;
  onOpenNow: () => void;
  onBestRated: () => void;
  visible: boolean;
  active: boolean;
  onShop: () => void;
}) {
  const { api, locale, t } = props;
  const [recommended, setRecommended] = useState<DirectorySalon[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [nearby, setNearby] = useState<DirectorySalon[]>([]);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const options = { locale, signal: controller.signal, refresh: attempt > 0 };
    setFailure('');
    api
      .directory({ bestRated: true, pageSize: 6 }, options)
      .then((res) => {
        if (!controller.signal.aborted) {
          setRecommended(res.items ?? []);
          setOpenCount(res.openNowCount);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setFailure(errorText(err, t));
      });
    return () => controller.abort();
  }, [api, locale, t, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    async function readNearby() {
      const near = await clientLocation(false);
      if (controller.signal.aborted) return;
      if (!near) {
        setNearby([]);
        return;
      }
      const res = await api.directory({ near, pageSize: 4 }, { locale, signal: controller.signal });
      if (!controller.signal.aborted) setNearby(nearestSalons(res.items, 4));
    }
    if (!props.visible) return;
    void readNearby().catch(() => undefined);
    return () => controller.abort();
  }, [api, locale, props.visible]);
  function cards(salons: DirectorySalon[]) {
    return (
      <ScrollView horizontal contentContainerStyle={styles.row}>
        {salons.map((salon) => (
          <Pressable
            key={salon.slug}
            accessibilityRole="button"
            accessibilityLabel={salon.name}
            onPress={() => props.onOpen(salon)}
            style={styles.card}
          >
            {salon.photoUrl && (
              <Image source={{ uri: API_URL + salon.photoUrl }} style={styles.photo} />
            )}
            <Text style={styles.name}>{salon.name}</Text>
            <SalonRating salon={salon} t={t} locale={locale} style={styles.detail} />
            <Text style={styles.detail}>{addressText(salon)}</Text>
          </Pressable>
        ))}
      </ScrollView>
    );
  }
  if (!props.active) return null;
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t.catalog.search}
        onPress={() => props.onSearch()}
        style={styles.search}
      >
        <Text style={styles.name}>{t.catalog.search}</Text>
      </Pressable>
      <ScrollView horizontal contentContainerStyle={styles.row}>
        {categories.map((column) => (
          <View key={column[0][0]} style={styles.column}>
            {column.map(([kind, icon]) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.specialty[kind]}
                key={kind}
                onPress={() => props.onSearch(kind)}
                style={styles.category}
              >
                <Text style={styles.icon}>{icon}</Text>
                <Text>{t.specialty[kind]}</Text>
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>
      <Heading>{t.discovery.recommended}</Heading>
      {failure ? (
        <>
          <ErrorText>{failure}</ErrorText>
          <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
        </>
      ) : (
        cards(recommended)
      )}
      <RecentSalons t={t} recent={props.recent} onClear={props.onClear} onOpen={props.onOpen} />
      {nearby.length > 0 && (
        <>
          <Heading>{t.catalog.near}</Heading>
          {cards(nearby)}
        </>
      )}
      <Button kind="secondary" label={t.catalog.title} onPress={() => props.onSearch()} />
      {openCount > 0 && (
        <Button
          kind="link"
          label={t.catalog.openNow + ' (' + openCount + ')'}
          onPress={props.onOpenNow}
        />
      )}
      <Button kind="link" label={t.catalog.bestRated} onPress={props.onBestRated} />
      <Button kind="link" label={t.shop.entry} onPress={props.onShop} />
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  screen: { padding: 20, gap: 16 },
  row: { gap: 10 },
  column: { gap: 6 },
  search: {
    backgroundColor: colors.card,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 24,
    padding: 16,
  },
  category: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 20,
    paddingHorizontal: 12,
    minHeight: 44,
    backgroundColor: colors.card,
  },
  icon: { fontSize: 18, color: colors.accent },
  card: { width: 180, gap: 5, padding: 10, borderRadius: 16, backgroundColor: colors.card },
  photo: { width: '100%', height: 94, borderRadius: 10 },
  name: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  detail: { color: colors.muted, fontSize: 14 },
});
