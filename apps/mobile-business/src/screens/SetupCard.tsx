import { useEffect, useId, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Location } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { bookableStaff, hasWeeklyHours, setupFinished, setupState, type SetupStep } from '../setup';
import { Button, Card, colors, ErrorText } from '../ui';
import { SalonReadCache } from './HistoryScreen';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

// Each card has one reader for the selected salon. Keep completed reads for a return
// visit, but detach an unfinished read as soon as its screen is left or refreshed.
export function readSalonCard<T>(
  cache: SalonReadCache<T>,
  salon: SalonChoice,
  signal: AbortSignal,
  load: () => Promise<T>,
  key = '',
): Promise<T> {
  return cache.read(salon, load, key, signal);
}

export const menuLocationCache = new SalonReadCache<Location>();
const setupCache = new SalonReadCache<ReturnType<typeof setupState>>();

export function SetupCard(props: {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  onOpen: (step: SetupStep) => void;
  onHide?: () => void;
}) {
  const { api, salon, t } = props;
  const s = t.setup;
  const [steps, setSteps] = useState<ReturnType<typeof setupState> | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? errorText(failure.cause, t) || t.error.network : '';
  const summaryId = useId();
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setSteps(null);
    setFailure(null);
    setExpanded(false);
    readSalonCard(
      setupCache,
      salon,
      signal,
      async () => {
        const [location, services, staff] = await Promise.all([
          api.location(salon.orgId, salon.locationId, signal).then((location) => {
            if (
              !location ||
              typeof location !== 'object' ||
              Array.isArray(location) ||
              ('onlineBookingEnabled' in location &&
                typeof location.onlineBookingEnabled !== 'boolean')
            )
              throw new ApiError(200, 'Invalid setup location');
            // The menu still needs the booking link before the summary is first opened.
            if (!signal.aborted) menuLocationCache.set(salon, location, salonSelectionKey(salon));
            return location;
          }),
          api.services(salon.orgId, salon.locationId, signal),
          api.staff(salon.orgId, salon.locationId, signal),
        ]);
        // Missing lists must stay retryable, while empty lists are valid for a new salon.
        if (!Array.isArray(services) || !Array.isArray(staff))
          throw new ApiError(200, 'Invalid setup lists');
        const bookable = bookableStaff(services, staff);
        let hoursSet = bookable.length > 0;
        for (const person of bookable) {
          if (signal.aborted) break;
          const hours = await api.workingHours(salon.orgId, salon.locationId, person.id);
          if (!Array.isArray(hours?.weekly)) throw new ApiError(200, 'Invalid weekly hours');
          if (!hasWeeklyHours(hours)) {
            hoursSet = false;
            break;
          }
        }
        return setupState({ location, services, staff, hoursSet });
      },
      salonSelectionKey(salon),
    ).then(
      (next) => {
        if (!signal.aborted) setSteps(next);
      },
      (e: unknown) => {
        if (signal.aborted) return;
        // A sibling read may still resolve after Promise.all fails or times out.
        controller.abort();
        setFailure({ cause: e });
      },
    );
    return () => controller.abort();
  }, [api, salon, attempt]);

  if (steps && setupFinished(steps)) return null;
  const lead = steps ? fill(s.lead, { n: String(steps.filter((step) => !step.done).length) }) : '';
  return (
    <View role="group" accessibilityLabel={s.title} accessible={false}>
      <Card>
        <Text
          style={styles.title}
          role="heading"
          aria-level={2}
          aria-describedby={lead ? summaryId : undefined}
          accessibilityLabel={Platform.OS !== 'web' && lead ? `${s.title}: ${lead}` : undefined}
        >
          {s.title}
        </Text>
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button
              kind="secondary"
              label={t.day.refresh}
              a11yLabel={`${t.day.refresh}: ${s.title}`}
              onPress={() => setAttempt((n) => n + 1)}
            />
          </>
        ) : !steps ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={`${s.title}: ${t.loading}`}
            style={styles.skeleton}
          />
        ) : (
          <>
            <Text nativeID={summaryId} aria-hidden style={styles.muted}>
              {lead}
            </Text>
            <Button
              kind="secondary"
              label={`${t.navigation.more} ${expanded ? '▴' : '▸'}`}
              a11yLabel={`${t.navigation.more}: ${s.title}`}
              expanded={expanded}
              onPress={() => setExpanded(!expanded)}
            />
            {expanded &&
              steps
                .filter((item) => !item.hidden)
                .map(({ step, done }, i) =>
                  done ? (
                    <Text
                      key={step}
                      accessible
                      role="checkbox"
                      aria-checked
                      aria-disabled
                      style={styles.muted}
                      accessibilityLabel={`${i + 1}. ${s.steps[step]} — ${s.doneLabel}`}
                    >
                      ✓ {s.steps[step]}
                    </Text>
                  ) : (
                    <Button
                      key={step}
                      kind="secondary"
                      label={s.steps[step]}
                      a11yLabel={`${s.go}: ${s.steps[step]} — ${s.todoLabel}`}
                      onPress={() => {
                        setupCache.clear(salon);
                        props.onOpen(step);
                      }}
                    />
                  ),
                )}
            {expanded && props.onHide && (
              <Button
                kind="secondary"
                label={t.visit.close}
                a11yLabel={`${t.visit.close}: ${s.title}`}
                onPress={props.onHide}
              />
            )}
          </>
        )}
      </Card>
    </View>
  );
}

const styles = themedStyles(() => ({
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  skeleton: { height: 16, width: '75%', borderRadius: 4, backgroundColor: colors.soft },
}));
