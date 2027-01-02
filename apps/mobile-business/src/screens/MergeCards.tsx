import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, Locale, MergePair } from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { themedStyles } from '../theme';
import { Button, Card, colors, ErrorText } from '../ui';

type Props = {
  api: BusinessApi;
  orgId: string;
  id: string;
  locale: Locale;
  t: Dictionary;
  onMerged: () => void;
};

export function MergeCards({ api, orgId, id, locale, t, onMerged }: Props) {
  const [pairs, setPairs] = useState<MergePair[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const alive = useRef(false);
  const c = t.clients;
  useEffect(() => {
    const controller = new AbortController();
    alive.current = true;
    async function read() {
      try {
        const result = await api.mergePreview(orgId, id, controller.signal);
        if (!controller.signal.aborted) setPairs(result.pairs);
      } catch {
        // A missing hint must not prevent working with the visit or client.
      }
    }
    void read();
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [api, orgId, id]);

  async function confirm(pair: MergePair) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api.mergeCards(orgId, id, pair.confirmation);
      if (result.id !== pair.keep.id) throw new Error('Unexpected merged customer');
      if (alive.current) {
        setPairs([]);
        onMerged();
      }
    } catch (e) {
      if (alive.current) setError(errorText(e, t) || t.error.network);
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  if (!pairs?.length) return null;
  return (
    <Card>
      <Text style={styles.title}>{c.samePhone}</Text>
      {!expanded ? (
        <Button
          kind="secondary"
          label={c.mergeCards}
          expanded={false}
          onPress={() => setExpanded(true)}
        />
      ) : (
        <>
          <Text style={styles.text}>{c.mergeCheck}</Text>
          {pairs.map((pair) => (
            <View key={pair.keep.id + pair.move.id} style={styles.pair}>
              <Text style={styles.text}>{pair.confirmation.phone}</Text>
              {[pair.keep, pair.move].map((card) => (
                <View key={card.id} style={styles.summary}>
                  <Text accessibilityRole="header" style={styles.title}>
                    {card.name}
                  </Text>
                  {card.email ? <Text style={styles.text}>{card.email}</Text> : null}
                  <Text style={styles.text}>
                    {t.day.visits} · {card.visits}
                  </Text>
                  <Text style={styles.text}>
                    {t.day.bonusTender} ·{' '}
                    {card.bonuses
                      .map((b) => formatPrice(b.balance, b.currency, locale))
                      .join(' / ') || '0'}
                  </Text>
                  <Text style={styles.text}>
                    {t.vouchers.title} · {card.vouchers}
                  </Text>
                  <Text style={styles.text}>
                    {c.note} · {card.note || '—'}
                  </Text>
                </View>
              ))}
              <Button
                label={c.mergeConfirm}
                a11yLabel={[c.mergeConfirm, pair.move.name, pair.keep.name, pair.keep.email].join(
                  ' · ',
                )}
                busy={busy}
                onPress={() => confirm(pair)}
              />
            </View>
          ))}
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button
            kind="link"
            label={c.cancel}
            disabled={busy}
            onPress={() => {
              setExpanded(false);
              setError('');
            }}
          />
        </>
      )}
    </Card>
  );
}

const styles = themedStyles(() => ({
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  text: { fontSize: 16, color: colors.ink },
  pair: { gap: 12 },
  summary: { gap: 4, borderTopWidth: 1, borderColor: colors.line, paddingTop: 8 },
}));
