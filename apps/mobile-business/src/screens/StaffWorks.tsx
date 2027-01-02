import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import type { BusinessApi, Locale, TeamPortfolio } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { themedStyles } from '../theme';
import { Button, colors, Heading, Pressable } from '../ui';
import { ActionError } from './BookingLinkScreen';
import { PortfolioGallery } from './ProfilePhotos';
import { useBackButton } from './SaveBar';
import type { SalonChoice } from './SalonsScreen';
import { ReviewSwitch } from './InvibState';
import { invibWords } from './invibWords';
import { worksWords } from './worksWords';

type Person = TeamPortfolio[number];
type Props = { api: BusinessApi; salon: SalonChoice; t: Dictionary; locale: Locale };

/** How many works a person's card shows before the "+". */
const PREVIEW = 3;

/**
 * N22: "Zdjęcia" → "Specjaliści" — everybody's own works, next to the salon's photos. The same
 * portfolio as "Przykłady prac" in the team and in "Mój profil". The owner and managers add for
 * anybody, a specialist only for themselves (the server decides).
 */
export function StaffWorks({
  onOpen,
  ...props
}: Props & { onOpen: (person: Person, adding: boolean) => void }) {
  const { api, salon, t, locale } = props;
  const words = worksWords[locale];
  const [people, setPeople] = useState<TeamPortfolio | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailure(null);
    api
      .teamPortfolio(salon.orgId, salon.locationId)
      .then((list) => {
        if (active) setPeople(list);
      })
      .catch((cause: unknown) => {
        if (active) setFailure({ cause });
      });
    return () => {
      active = false;
    };
  }, [api, salon, attempt]);

  if (failure)
    return (
      <View style={{ gap: 8 }}>
        <ActionError message={errorText(failure.cause, t) || t.error.network} t={t} />
        <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
      </View>
    );
  if (!people)
    return (
      <Text role="status" style={styles.muted}>
        {t.loading}
      </Text>
    );
  return (
    <>
      {salon.role === 'owner' ? <ReviewSwitch {...props} /> : null}
      {people.map((person) => {
        const count = person.works.length
          ? fill(words.count, { n: String(person.works.length) })
          : words.none;
        return (
          <View key={person.staffId} style={styles.card}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${person.name} · ${count}`}
              onPress={() => onOpen(person, false)}
              style={styles.head}
            >
              <Face api={api} person={person} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{person.name}</Text>
                <Text style={styles.muted}>{count}</Text>
                {salon.role !== 'staff' &&
                person.works.some((work) => work.invib?.state === 'review') ? (
                  <Text style={styles.waits}>InVib: {invibWords[locale].review}</Text>
                ) : null}
              </View>
              <Text aria-hidden style={styles.muted}>
                ›
              </Text>
            </Pressable>
            <View style={styles.row}>
              {person.works.slice(-PREVIEW).map((work) => (
                <Pressable
                  key={work.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${person.name} · ${work.caption}`}
                  onPress={() => onOpen(person, false)}
                >
                  <Image source={{ uri: api.absoluteUrl(work.url) }} style={styles.work} />
                </Pressable>
              ))}
              {person.editable && person.active && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t.salonProfile.addWork} · ${person.name}`}
                  onPress={() => onOpen(person, true)}
                  style={[styles.work, styles.plus]}
                >
                  <Text style={styles.plusText}>+</Text>
                </Pressable>
              )}
            </View>
          </View>
        );
      })}
    </>
  );
}

/** One specialist's works, a page of its own. */
export function StaffWorksPage({
  person,
  adding,
  onBack,
  ...props
}: Props & { person: Person; adding: boolean; onBack: () => void }) {
  useBackButton(onBack);
  return (
    <>
      <View style={{ flexDirection: 'row' }}>
        <Button kind="link" label={props.t.salon.back} onPress={onBack} />
      </View>
      <View style={styles.head}>
        <Face api={props.api} person={person} />
        <View style={{ flex: 1 }}>
          <Heading>{person.name}</Heading>
        </View>
      </View>
      <PortfolioGallery
        {...props}
        staffId={person.staffId}
        editable={person.editable}
        page={{ adding, canAdd: person.active }}
      />
    </>
  );
}

function Face({ api, person }: { api: BusinessApi; person: Person }) {
  return person.photoUrl ? (
    <Image source={{ uri: api.absoluteUrl(person.photoUrl) }} style={styles.face} />
  ) : (
    <View style={styles.face}>
      <Text style={styles.name}>{[...person.name.trim()][0]?.toUpperCase()}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  face: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  waits: { fontSize: 14, fontWeight: '600', color: colors.text },
  work: { width: 72, height: 84, borderRadius: 10 },
  plus: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusText: { fontSize: 24, color: colors.ink },
}));
