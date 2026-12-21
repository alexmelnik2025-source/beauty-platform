import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, ErrorText } from '../ui';

// Keep the editor mounted during conflict recovery, but never submit the stale snapshot.
export function useLoyaltyLoad<T>(load: () => Promise<T>, t: Dictionary, label: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  function refresh() {
    if (pending.current) return;
    pending.current = true;
    setError('');
    setRefreshing(true);
    setAttempt((n) => n + 1);
  }
  useEffect(() => {
    let active = true;
    pending.current = true;
    void load()
      .then(
        (value) => {
          if (active) {
            setData(value);
            setError('');
          }
        },
        (cause) => {
          if (active) setError(errorText(cause, t) || t.offline.title);
        },
      )
      .finally(() => {
        if (active) {
          pending.current = false;
          setRefreshing(false);
        }
      });
    return () => {
      active = false;
    };
  }, [load, attempt, t]);
  const notice = error ? (
    <>
      <ErrorText>{error}</ErrorText>
      <Button
        kind="secondary"
        label={t.day.refresh}
        a11yLabel={t.day.refresh + ' · ' + label}
        onPress={refresh}
      />
    </>
  ) : !data || refreshing ? (
    <Text>{t.loading}</Text>
  ) : null;
  return {
    data,
    setData,
    refresh,
    notice,
    blocked: !!notice,
    initial: !data && !error && !attempt,
  };
}
