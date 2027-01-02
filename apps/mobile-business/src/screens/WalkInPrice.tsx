import { useContext, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { inUsa } from '../american';
import { ApiError, type BusinessApi, type Locale, type VisitPriceQuote } from '../api';
import { visitMoney } from '../checkout';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { screenRead } from '../network';
import { BusinessNetworkContext, Button, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { taxLines } from './taxLines';

type Query = { serviceId: string; staffId: string; start: string };

/**
 * USA: what the client of a visit written down as paid pays with the sales tax. The server counts
 * it, with the specialist's price and happy hours; `needed` blocks saving until it is known.
 */
export function useWalkInPrice(
  api: BusinessApi,
  salon: SalonChoice,
  timeZone: string,
  t: Dictionary,
  query: Query | null,
) {
  const network = useContext(BusinessNetworkContext);
  const asked = query && inUsa(timeZone) ? query : null;
  const key = asked ? JSON.stringify(asked) : '';
  const [answer, setAnswer] = useState<{ key: string; quote?: VisitPriceQuote; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const again = () => setAttempt((n) => n + 1);
  const { orgId, locationId } = salon;
  useEffect(() => {
    setAnswer(undefined);
    if (!key) return;
    const controller = screenRead(again);
    const { signal } = controller;
    const read = () => api.visitPrice(orgId, locationId, JSON.parse(key) as Query);
    (network ? network.send(read, true, signal) : read()).then(
      (quote) => !signal.aborted && setAnswer({ key, quote }),
      (e) => !signal.aborted && setAnswer({ key, error: errorText(e, t) }),
    );
    return () => controller.abort();
  }, [api, orgId, locationId, key, attempt, network, t]);
  const current = answer?.key === key ? answer : undefined;
  return {
    needed: !!asked,
    quote: current?.quote,
    error: current?.error,
    again,
    /** The price or the tax has changed since it was shown: it is read again. */
    refused(e: unknown) {
      const changed = !!asked && e instanceof ApiError && e.code === 'VERSION_CONFLICT';
      if (changed) again();
      return changed;
    },
  };
}

export const walkInLines = (
  quote: VisitPriceQuote,
  currency: string,
  locale: Locale,
  total: string,
): [string, string][] =>
  [...taxLines(quote.salesTax, locale), [total, quote.dueGrosze] as const].map(([label, cents]) => [
    label,
    visitMoney(cents, currency, locale),
  ]);

/** The tax and the sum above the button, or why they are not known. */
export function WalkInPrice({
  lines,
  error,
  retry,
  onRetry,
}: {
  lines: [string, string][];
  error?: string;
  retry: string;
  onRetry: () => void;
}) {
  return (
    <View style={s.lines}>
      {lines.map(([label, amount], i) => (
        <View key={label} style={s.row}>
          <Text style={[s.text, s.grow, i === lines.length - 1 && s.strong]}>{label}</Text>
          <Text style={[s.text, i === lines.length - 1 && s.strong]}>{amount}</Text>
        </View>
      ))}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {error !== undefined ? <Button kind="link" label={retry} onPress={onRetry} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  lines: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 88 },
  text: { maxWidth: '100%', fontSize: 16, color: colors.ink },
  strong: { fontWeight: '700' },
});
