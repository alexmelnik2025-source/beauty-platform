import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type AppointmentDetail, type BusinessApi, type Locale } from '../api';
import type { LastVisit as LastVisitAnswer } from '../api';
import { dateIn } from '../clients';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { themedStyles } from '../theme';
import { Button, Card, colors, ErrorText } from '../ui';
import { hasVisibleText, wishLines } from '../wishes';
import { lastVisitWords } from './lastVisitWords';
import type { SalonChoice } from './SalonsScreen';
import { usedProductsWords } from './usedProductsWords';

/** What the client always asks for, without the lines already shown for today's visit. */
export function remembered(
  wishes: NonNullable<LastVisitAnswer['lastVisit']>['wishes'],
  today: AppointmentDetail['wishes'] | null | undefined,
  v: Dictionary['visit'],
): string[] {
  const lines = (value: typeof today) => [
    ...(hasVisibleText(value?.drinkName) ? [`☕ ${value.drinkName}`] : []),
    ...wishLines(value, v),
  ];
  const shown = new Set(lines(today));
  return lines(wishes).filter((line) => !shown.has(line));
}

/**
 * N09: "Ostatnio" — when the client came before, to whom, for what, the note, the products and the
 * usual gap. The server leaves out what this person may not see; without an earlier visit the block
 * takes no place (the header of the card says "Pierwsza wizyta").
 */
export function LastVisit(props: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  timeZone: string;
  visitId: string;
  wishes?: AppointmentDetail['wishes'] | null;
}) {
  const { api, salon, t, locale, visitId } = props;
  const { orgId, locationId } = salon;
  const [last, setLast] = useState<LastVisitAnswer['lastVisit']>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailure(null);
    api.lastVisit(orgId, locationId, visitId).then(
      (answer) => active && setLast(answer?.lastVisit ?? null),
      (e: unknown) => active && setFailure(e),
    );
    return () => {
      active = false;
    };
  }, [api, orgId, locationId, visitId, attempt]);

  const title = lastVisitWords[locale];
  if (failure)
    // Not this person's client: nothing to tell.
    return failure instanceof ApiError && [403, 404].includes(failure.status) ? null : (
      <View style={{ gap: 8 }}>
        <ErrorText>
          {title}: {errorText(failure, t) || t.error.network}
        </ErrorText>
        <Button
          kind="secondary"
          label={t.retry}
          a11yLabel={`${t.retry}: ${title}`}
          onPress={() => setAttempt((n) => n + 1)}
        />
      </View>
    );
  if (!last) return null;
  const wishes = remembered(last.wishes, props.wishes, t.visit);
  return (
    <Card>
      <View testID="last-visit" style={{ gap: 4 }}>
        <Text role="heading" style={styles.title}>
          {title}
        </Text>
        <Text style={styles.muted}>
          {dateIn(last.start, props.timeZone, locale)} · {last.service.name} ·{' '}
          {last.staff.displayName}
        </Text>
        {last.note ? <Text style={styles.note}>{last.note}</Text> : null}
        {wishes.map((line) => (
          <Text key={line} style={styles.text}>
            {line}
          </Text>
        ))}
        {last.usedProducts.length ? (
          <Text style={styles.text}>
            {usedProductsWords[locale].title}:{' '}
            {last.usedProducts.map(({ name }) => name).join(', ')}
          </Text>
        ) : null}
        {last.rhythmDays ? (
          <Text style={styles.muted}>
            {fill(t.clients.rhythm, { days: String(last.rhythmDays) })}
          </Text>
        ) : null}
      </View>
    </Card>
  );
}

const styles = themedStyles(() => ({
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  note: { fontSize: 17, fontWeight: '600', color: colors.ink },
  text: { fontSize: 16, color: colors.ink },
  muted: { fontSize: 15, color: colors.muted },
}));
