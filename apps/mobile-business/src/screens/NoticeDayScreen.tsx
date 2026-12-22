import { screenRead } from '../network';
import { useEffect, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { dayTitle, visitsOfDay, type DayVisit } from '../day';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, ErrorText, Heading } from '../ui';
import { LoadingSkeleton, withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { dayVisitLabel } from './useDayList';

type Props = {
  api: BusinessApi;
  salon: SalonChoice;
  date: string;
  locale: Locale;
  t: Dictionary;
  onBack: () => void;
  onVisit: (id: string) => void;
};

export function NoticeDayScreen(props: Props) {
  const { salon, date } = props;
  return <DayContent key={JSON.stringify([salon.orgId, salon.locationId, date])} {...props} />;
}

function DayContent({ api, salon, date, locale, t, onBack, onVisit }: Props) {
  const [visits, setVisits] = useState<DayVisit[] | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [revision, retry] = useState(0);
  useEffect(() => {
    const controller = screenRead(() => retry((n) => n + 1));
    setFailure(null);
    void withNetworkTimeout(
      api.calendar(salon.orgId, salon.locationId, date, controller.signal),
      controller.signal,
    )
      .then((calendar) => {
        if (!controller.signal.aborted) setVisits(visitsOfDay(calendar, date));
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setFailure(cause);
      });
    return () => controller.abort();
  }, [api, salon.orgId, salon.locationId, date, revision]);
  const message = failure ? errorText(failure, t) : null;
  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Button label={t.notifications.back} kind="link" onPress={onBack} />
      <Heading>{dayTitle(date, locale)}</Heading>
      {failure ? (
        message ? (
          <>
            <ErrorText>
              {message === t.error.generic ? t.notifications.dayLoadError : message}
            </ErrorText>
            <Button label={t.retry} onPress={() => retry((n) => n + 1)} />
          </>
        ) : null
      ) : visits === null ? (
        <LoadingSkeleton label={t.loading} />
      ) : visits.length === 0 ? (
        <Text role="status" accessibilityLiveRegion="polite">
          {t.day.empty}
        </Text>
      ) : (
        visits.map((visit) => (
          <Button
            key={visit.id}
            label={dayVisitLabel(visit, t.day.walkIn)}
            a11yLabel={[
              visit.start,
              visit.customer ?? t.day.walkIn,
              visit.service,
              visit.staff,
              visit.waiting && t.visit.awaitingApproval,
              visit.birthday && t.visit.birthdayToday,
            ]
              .filter(Boolean)
              .join(', ')}
            onPress={() => onVisit(visit.id)}
          />
        ))
      )}
    </ScrollView>
  );
}
