import { useEffect, useState } from 'react';
import { BackHandler, Image, Text, View } from 'react-native';
import type { BusinessApi, ClientPhotoList, Locale } from '../api';
import { intlLocale } from '../american';
import { salonFormatter, shortDay } from '../day';
import { errorText } from '../errors';
import { FormScrollView as ScrollView } from '../FormScrollView';
import type { Dictionary } from '../i18n';
import { themedStyles } from '../theme';
import { Button, Card, colors, Heading, Pressable } from '../ui';
import { ActionError } from './BookingLinkScreen';
import { clientPhotosWords } from './clientPhotosWords';
import { finishWords } from './finishWords';
import { useScreenLifetime } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';

type Visit = ClientPhotoList['visits'][number];
type Photo = Visit['photos'][number];
const VIEWS = ['all', 'pairs', 'compare'] as const;

/** "Przed" on the left and "po" on the right; a visit without one of them has no pair. */
export function beforeAfter({ photos }: Pick<Visit, 'photos'>): (Photo | undefined)[][] {
  const before = photos.filter((photo) => photo.label === 'before');
  const after = photos.filter((photo) => photo.label === 'after');
  if (!before.length || !after.length) return [];
  return Array.from({ length: Math.max(before.length, after.length) }, (_, i) => [
    before[i],
    after[i],
  ]);
}

/** Two at most: the third one takes the place of the first. */
export const choose = (chosen: string[], id: string) =>
  chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id].slice(-2);

/**
 * N11: "Zdjęcia" on the card of a client — the private photos of the results by visits. Nothing
 * goes to InVib from here. "Powtórz" opens a new booking of the same service with the same person.
 */
export function ClientPhotos(props: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  timeZone: string;
  client: { id: string; name: string };
  onRepeat?: (visit: { service: Visit['service']; staff: Visit['staff'] }) => void;
  onBack: () => void;
}) {
  const { api, salon, t, locale, client, onBack } = props;
  const { orgId, locationId } = salon;
  const words = clientPhotosWords[locale];
  const shared = finishWords[locale];
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<(typeof VIEWS)[number]>('all');
  const [chosen, setChosen] = useState<string[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lifetime = useScreenLifetime(salon, client.id);

  useEffect(() => {
    let active = true;
    setFailure(null);
    api.clientPhotos(orgId, locationId, client.id).then(
      (list) => active && setVisits(list.visits ?? []),
      (e: unknown) => active && setFailure(e),
    );
    return () => {
      active = false;
    };
  }, [api, orgId, locationId, client.id, attempt]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  async function withdraw(visit: Visit) {
    const { signal } = lifetime.current!;
    setBusy(true);
    setError('');
    try {
      await api.revokeResultPhotos(orgId, locationId, visit.appointmentId);
      if (signal.aborted) return;
      const gone = new Set(visit.photos.map((photo) => photo.id));
      setChosen((ids) => ids.filter((id) => !gone.has(id)));
      setVisits((list) => list!.filter((one) => one !== visit));
      setAsking(null);
    } catch (e) {
      if (!signal.aborted) setError(errorText(e, t) || t.error.network);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const when = (visit: Visit) => shortDay(visit.start, props.timeZone, locale);
  /** Under a small picture, where the whole date does not fit with large text. */
  const thumbDay = salonFormatter(
    props.timeZone,
    { day: '2-digit', month: '2-digit' },
    intlLocale(locale),
  );
  const picture = (photo: Photo, visit: Visit) => (
    <Image
      source={{ uri: api.absoluteUrl(photo.url) }}
      accessibilityLabel={`${shared[photo.label]} · ${when(visit)} · ${visit.staff.displayName}`}
      style={styles.picture}
    />
  );
  const heading = (visit: Visit) => (
    <View style={styles.heading}>
      <Text role="heading" style={styles.title}>
        {when(visit)} · {visit.staff.displayName}
      </Text>
      <Text style={styles.muted}>{visit.service.name}</Text>
    </View>
  );
  const all = (visits ?? []).flatMap((visit) => visit.photos.map((photo) => ({ photo, visit })));
  const compared = chosen.flatMap((id) => all.find(({ photo }) => photo.id === id) ?? []);
  const pairs = (visits ?? []).filter((visit) => beforeAfter(visit).length);
  const labels = { all: t.navigation.all, pairs: words.beforeAfter, compare: words.compare };
  const nothing = <Text style={styles.muted}>{words.none}</Text>;

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.row}>
        <Button kind="link" label={t.clients.back} onPress={onBack} />
      </View>
      <Heading>{shared.photos}</Heading>
      <Text style={styles.muted}>{client.name}</Text>
      <Text style={styles.muted}>{shared.private}</Text>
      {failure ? (
        <View style={{ gap: 8 }}>
          <ActionError message={errorText(failure, t) || t.error.network} t={t} />
          <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
        </View>
      ) : !visits ? (
        <Text style={styles.muted}>{t.loading}</Text>
      ) : !visits.length ? (
        nothing
      ) : (
        <>
          <View style={styles.row}>
            {VIEWS.map((one) => (
              <Button
                key={one}
                kind={one === view ? 'primary' : 'secondary'}
                compact
                label={labels[one]}
                selected={one === view}
                onPress={() => setView(one)}
              />
            ))}
          </View>
          {view === 'all'
            ? visits.map((visit) => (
                <Card key={visit.appointmentId}>
                  <View style={styles.visit}>
                    {heading(visit)}
                    <View style={styles.grid}>
                      {visit.photos.map((photo) => (
                        <View key={photo.id} style={styles.cell}>
                          {picture(photo, visit)}
                          <Text aria-hidden style={styles.muted}>
                            {shared[photo.label]}
                          </Text>
                        </View>
                      ))}
                    </View>
                    {props.onRepeat ? (
                      <Button
                        kind={visit === visits[0] ? 'primary' : 'secondary'}
                        label={words.repeat}
                        a11yLabel={`${words.repeat} · ${when(visit)}`}
                        disabled={busy}
                        onPress={() => props.onRepeat?.(visit)}
                      />
                    ) : null}
                    {!visit.mayChange ? null : asking === visit.appointmentId ? (
                      <>
                        <Text accessibilityLiveRegion="polite" style={styles.text}>
                          {words.ask}
                        </Text>
                        {error ? <ActionError message={error} t={t} /> : null}
                        <View style={styles.row}>
                          <Button
                            label={t.visit.no}
                            kind="secondary"
                            disabled={busy}
                            onPress={() => setAsking(null)}
                          />
                          <Button label={t.visit.yes} busy={busy} onPress={() => withdraw(visit)} />
                        </View>
                      </>
                    ) : (
                      <View style={styles.row}>
                        <Button
                          kind="link"
                          label={words.withdrawn}
                          a11yLabel={`${words.withdrawn} · ${when(visit)}`}
                          disabled={busy}
                          onPress={() => {
                            setError('');
                            setAsking(visit.appointmentId);
                          }}
                        />
                      </View>
                    )}
                  </View>
                </Card>
              ))
            : null}
          {view === 'pairs'
            ? pairs.length
              ? pairs.map((visit) => (
                  <Card key={visit.appointmentId}>
                    <View style={styles.visit}>
                      {heading(visit)}
                      {beforeAfter(visit).map((pair, i) => (
                        <View key={i} style={styles.pair}>
                          {pair.map((photo, side) => (
                            <View key={side} style={styles.half}>
                              {photo ? picture(photo, visit) : null}
                              {photo ? (
                                <Text aria-hidden style={styles.muted}>
                                  {shared[photo.label]}
                                </Text>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      ))}
                    </View>
                  </Card>
                ))
              : nothing
            : null}
          {view === 'compare' ? (
            <>
              {compared.length === 2 ? (
                <View testID="compared" style={styles.pair}>
                  {compared.map(({ photo, visit }) => (
                    <View key={photo.id} style={styles.half}>
                      {picture(photo, visit)}
                      <Text style={styles.muted}>
                        {shared[photo.label]} · {when(visit)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text accessibilityLiveRegion="polite" style={styles.text}>
                  {words.two}
                </Text>
              )}
              <View style={styles.grid}>
                {all.map(({ photo, visit }, i) => {
                  const on = chosen.includes(photo.id);
                  return (
                    <Pressable
                      key={photo.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      aria-checked={on}
                      accessibilityLabel={`${i + 1}. ${shared[photo.label]} · ${when(visit)}`}
                      onPress={() => setChosen((ids) => choose(ids, photo.id))}
                      style={[styles.cell, styles.choice, on && styles.chosen]}
                    >
                      <View aria-hidden>{picture(photo, visit)}</View>
                      <Text aria-hidden style={styles.small}>
                        {on ? '✓ ' : ''}
                        {thumbDay?.format(Date.parse(visit.start))}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 16, gap: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  visit: { gap: 10 },
  heading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { width: '31%', gap: 2 },
  choice: { padding: 2, borderRadius: 12, borderWidth: 2, borderColor: 'transparent' },
  chosen: { borderColor: colors.accent },
  pair: { flexDirection: 'row', gap: 8 },
  half: { flex: 1, minWidth: 0, gap: 2 },
  picture: {
    width: '100%',
    aspectRatio: 0.8,
    borderRadius: 10,
    backgroundColor: colors.line,
  },
  text: { fontSize: 16, color: colors.ink },
  muted: { fontSize: 15, color: colors.muted },
  small: { fontSize: 13, color: colors.muted },
}));
