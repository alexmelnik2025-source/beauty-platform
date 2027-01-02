import { memo, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { ApiError, type ClientApi, type PublicLocation } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, colors, ErrorText, Heading } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { useTheme } from '../theme';

// Returning to the same booking while its public salon data is loading can reuse the GET.
const pendingByApi = new WeakMap<ClientApi, Map<string, Promise<PublicLocation>>>();

export function loadSalon(api: ClientApi, slug: string) {
  let requests = pendingByApi.get(api);
  if (!requests) {
    requests = new Map();
    pendingByApi.set(api, requests);
  }
  const pending = requests.get(slug);
  if (pending) return pending;
  const request = withNetworkTimeout(api.salon(slug))
    .then((salon) => {
      if (
        typeof salon?.slug !== 'string' ||
        !salon.slug.trim() ||
        salon.slug !== slug.toLowerCase()
      ) {
        throw new ApiError(502, 'Invalid salon response');
      }
      const { services, staff, categories = [] } = salon;
      if (services === undefined && staff === undefined && salon.categories === undefined) {
        return salon;
      }
      if (
        [services, staff, categories].some(
          (list) => !Array.isArray(list) || list.some((item) => !item),
        )
      ) {
        throw new ApiError(502, 'Invalid salon response');
      }
      return salon.categories === undefined ? { ...salon, categories } : salon;
    })
    .finally(() => requests.delete(slug));
  requests.set(slug, request);
  return request;
}

/**
 * "Book again" and "Book" on a loyalty card: loads the salon's booking page data (services,
 * specialists) and hands it to the booking; on a failure — the reason and "try again".
 */
export function OpenBooking(props: {
  api: ClientApi;
  t: Dictionary;
  slug: string;
  name: string;
  onLoaded: (salon: PublicLocation) => void;
  onBack: () => void;
}) {
  const { api, slug, onLoaded, onBack } = props;
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const leaving = useRef(false);
  const loaded = useEffectEvent(onLoaded);

  useEffect(() => {
    let live = true;
    loadSalon(api, slug).then(
      (salon) => {
        if (live && !leaving.current) loaded(salon);
      },
      (e: unknown) => {
        if (live && !leaving.current) setFailure({ cause: e });
      },
    );
    return () => {
      live = false;
    };
  }, [api, slug, attempt]);

  const back = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    onBack();
  }, [onBack]);

  const retry = useCallback(() => {
    if (leaving.current) return;
    setFailure(null);
    setAttempt((n) => n + 1);
  }, []);

  return (
    <BookingStatus t={props.t} name={props.name} onBack={back} failure={failure} retry={retry} />
  );
}

const BookingStatus = memo(function BookingStatus(props: {
  t: Dictionary;
  name: string;
  onBack: () => void;
  failure: { cause: unknown } | null;
  retry: () => void;
}) {
  useTheme();
  const { failure, retry } = props;

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.top}>
        <Button kind="link" label={props.t.book.back} onPress={props.onBack} />
      </View>
      <Heading>{props.name || props.t.book.title}</Heading>
      {failure ? (
        <>
          <ErrorText>{errorText(failure.cause, props.t)}</ErrorText>
          <Button kind="secondary" label={props.t.retry} onPress={retry} />
        </>
      ) : (
        <ActivityIndicator
          accessible
          accessibilityRole="progressbar"
          accessibilityState={{ busy: true }}
          aria-busy={true}
          accessibilityLabel={props.t.loading}
          style={{ marginTop: 24 }}
          color={colors.ink}
        />
      )}
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 12 },
  top: { flexDirection: 'row', marginLeft: -8 },
});
