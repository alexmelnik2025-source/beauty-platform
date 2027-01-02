import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, Locale, PublicReviews } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { themedStyles, useBranded } from '../theme';
import { Button, Card, colors, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { ReviewRow } from './SalonReviews';

/** The reviews of one specialist. Nothing at all while there are none to show. */
export function SpecialistReviews(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  slug: string;
  staffId: string;
}) {
  const styles = useBranded(sheet);
  const { api, t, locale, slug, staffId } = props;
  const [items, setItems] = useState<PublicReviews['items']>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const reading = useRef<symbol | null>(null);
  const load = useCallback(
    async (before?: string) => {
      const read = Symbol();
      reading.current = read;
      setBusy(true);
      setFailure('');
      try {
        const page = await withNetworkTimeout(
          api.salonReviews(slug, { staffId, ...(before ? { before } : {}) }),
        );
        if (reading.current !== read || !page?.enabled) return;
        setItems((shown) => {
          const known = new Set(before ? shown.map((review) => review.id) : []);
          return [
            ...(before ? shown : []),
            ...page.items.filter((review) => !known.has(review.id)),
          ];
        });
        setNext(page.nextBefore);
      } catch (error) {
        // The first page is an extra; a page the client asked for says why it did not come.
        if (reading.current === read && before) setFailure(errorText(error, t));
      } finally {
        if (reading.current === read) setBusy(false);
      }
    },
    [api, slug, staffId, t],
  );
  useEffect(() => {
    void load();
    return () => {
      reading.current = null;
    };
  }, [load]);
  if (!items.length) return null;
  return (
    <Card>
      <Text role="heading" aria-level={2} style={styles.title}>
        {t.salonReviews.title}
      </Text>
      <View>
        {items.map((review, index) => (
          <ReviewRow key={review.id} review={review} locale={locale} t={t} divided={index > 0} />
        ))}
      </View>
      {failure ? <ErrorText>{failure}</ErrorText> : null}
      {next ? (
        <Button
          kind="secondary"
          label={t.salonReviews.more}
          busy={busy}
          disabled={busy}
          onPress={() => void load(next)}
        />
      ) : null}
    </Card>
  );
}

const sheet = themedStyles(() => ({
  title: { color: colors.ink, fontSize: 17, fontWeight: '700' },
}));
