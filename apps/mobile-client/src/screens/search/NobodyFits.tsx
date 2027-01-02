import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type ClientApi } from '../../api';
import { fill, type Dictionary } from '../../i18n';
import {
  alertQuery,
  alternativeText,
  lower,
  peopleText,
  sameAlert,
  whenText,
  type Alternative,
  type Conditions,
  type OfferQuery,
  type OfferSearch,
  type Reading,
  type SearchAlert,
  type SearchSubject,
} from '../../offers';
import { themedStyles } from '../../theme';
import { Button, colors, ErrorText, Pressable } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { wrapText } from '../profile/text';

/** "Nikt nie spełnia wszystkich warunków": which one thing to change, with who is then there. */
export function NobodyFits(props: {
  answer: OfferSearch;
  subject: SearchSubject;
  conditions: Conditions;
  reading: Reading;
  t: Dictionary;
  onChange: (change: Alternative['change']) => void;
  onRetry: () => void;
}) {
  const { answer, subject, conditions, reading, t } = props;
  const { words, locale } = reading;
  const names = {
    language: t.catalog.filterLanguage,
    anyLanguage: t.catalog.allLanguages,
    kind: t.catalog.filterKind,
    anyKind: t.catalog.allKinds,
    spoken: t.spoken,
  };
  return (
    <View style={styles.card}>
      <Text role="status" aria-live="polite" style={styles.title}>
        {answer.totalIsComplete ? words.nobody : words.notAll}
      </Text>
      {answer.totalIsComplete ? null : (
        <Button kind="secondary" label={t.retry} onPress={props.onRetry} />
      )}
      {answer.alternatives.length ? (
        <View>
          <Text style={[styles.small, { marginBottom: 6 }]}>{words.changeOne}</Text>
          {answer.alternatives.map((alternative) => {
            const title = alternativeText(alternative, conditions, subject, reading, names);
            const people = peopleText(
              alternative.specialists,
              alternative.countIsComplete,
              locale,
              words,
            );
            return (
              <Pressable
                key={title}
                accessibilityRole="button"
                accessibilityLabel={`${title}, ${people}`}
                onPress={() => props.onChange(alternative.change)}
                style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
              >
                <Text style={styles.change}>{title}</Text>
                <Text style={styles.small}>{people} ›</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/**
 * "Powiadom o wolnym terminie": one notification when somebody who fits gets a free time. The
 * server keeps only the client's own words and conditions, never the place of the phone.
 */
export function SearchAlertCard(props: {
  api: ClientApi;
  reading: Reading;
  conditions: Conditions;
  query: OfferQuery;
  /** Somebody became free meanwhile. */
  onFound: () => void;
  onFailure: (error: unknown) => string;
}) {
  const { api, reading, conditions, query } = props;
  const { words } = reading;
  const wanted = alertQuery(query);
  const key = JSON.stringify(wanted);
  const [alerts, setAlerts] = useState<SearchAlert[]>([]);
  /** Set right here: known even when the server's list cannot tell what the alert is for. */
  const [created, setCreated] = useState<{ key: string; id: string } | null>(null);
  const [state, setState] = useState<'ready' | 'busy' | 'limit' | 'nobody'>('ready');
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setState('ready');
    setError('');
    // Without the list the button still works: the server knows what is already set.
    void withNetworkTimeout(api.searchAlerts())
      .then(({ items }) => {
        if (active && Array.isArray(items)) setAlerts(items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, key]);
  if (!wanted) return null;
  const when = lower(whenText(conditions, reading));
  const set = alerts.find(
    (alert) => sameAlert(alert, query) || (created?.key === key && created.id === alert.id),
  );

  const run = async (action: () => Promise<void>) => {
    setState('busy');
    setError('');
    try {
      await action();
      if (mounted.current) setState('ready');
    } catch (e) {
      if (!mounted.current) return;
      setState('ready');
      if (e instanceof ApiError && e.code === 'OFFERS_AVAILABLE') props.onFound();
      else if (e instanceof ApiError && e.code === 'NOBODY_TO_WATCH') setState('nobody');
      else if (e instanceof ApiError && e.code === 'TOO_MANY_ALERTS') setState('limit');
      else setError(props.onFailure(e));
    }
  };
  const add = () =>
    void run(async () => {
      const added = await withNetworkTimeout(api.addSearchAlert(wanted));
      setCreated({ key, id: added.id });
      setAlerts((list) => [added, ...list.filter((alert) => alert.id !== added.id)]);
    });
  const remove = (alert: SearchAlert) =>
    void run(async () => {
      try {
        await withNetworkTimeout(api.removeSearchAlert(alert.id));
      } catch (e) {
        // Already gone: cancelled on another phone or its day has passed.
        if (!(e instanceof ApiError && e.status === 404)) throw e;
      }
      setAlerts((list) => list.filter((other) => other.id !== alert.id));
    });
  const describe = (alert: SearchAlert) =>
    [
      alert.q,
      whenText(
        {
          sort: 'soonest',
          date: alert.date,
          ...(alert.fromMinute !== null && { fromMinute: alert.fromMinute }),
          ...(alert.toMinute !== null && { toMinute: alert.toMinute }),
        },
        reading,
      ),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <View style={styles.card}>
      <Text role="heading" aria-level={2} style={styles.heading}>
        {words.notifyTitle}
      </Text>
      {set ? (
        <>
          <Text role="status" aria-live="polite" style={styles.small}>
            {fill(words.notifyOn, { when })}
          </Text>
          <Button
            kind="secondary"
            label={words.notifyOff}
            busy={state === 'busy'}
            onPress={() => remove(set)}
          />
        </>
      ) : state === 'nobody' ? (
        <Text role="status" style={styles.small}>
          {words.notifyNobody}
        </Text>
      ) : state === 'limit' ? (
        <>
          <Text role="alert" style={styles.small}>
            {words.notifyLimit}
          </Text>
          {alerts.map((alert) => (
            <View key={alert.id} style={styles.row}>
              <Text style={styles.change}>{describe(alert)}</Text>
              <Button
                kind="link"
                label={words.notifyOff}
                a11yLabel={`${words.notifyOff}: ${describe(alert)}`}
                onPress={() => remove(alert)}
              />
            </View>
          ))}
        </>
      ) : (
        <>
          <Text style={styles.small}>{fill(words.notifyText, { when })}</Text>
          <Button kind="secondary" label={words.notifyMe} busy={state === 'busy'} onPress={add} />
        </>
      )}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 8,
  },
  title: { ...wrapText, color: colors.ink, fontSize: 20, fontWeight: '700' },
  heading: { ...wrapText, color: colors.ink, fontSize: 17, fontWeight: '700' },
  small: { ...wrapText, color: colors.muted, fontSize: 15 },
  row: {
    minHeight: 48,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  change: { ...wrapText, flexShrink: 1, color: colors.ink, fontSize: 16, fontWeight: '700' },
}));
