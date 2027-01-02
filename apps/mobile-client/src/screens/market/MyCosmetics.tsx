import { useEffect, useEffectEvent, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ApiError, type ClientApi, type Locale, type MyCosmetics as Mine } from '../../api';
import { errorText } from '../../errors';
import { fill, type Dictionary } from '../../i18n';
import { Button, Chip, colors, ErrorText, Heading, LoadingCards } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { themedStyles, useTheme } from '../../theme';
import { marketHomeWords } from '../marketHomeWords';
import { usedLabels } from '../usedLabels';
import { AddButton, ProductRow, type HomeActions } from './MarketHome';
import { BlockTitle } from './BlockTitle';
import { shortDate } from './shortDate';

type Line = Mine['bought'][number];

/** Visits of one specialist under one heading: the newest advice first. */
function byStaff(lines: Mine['recommended']) {
  const groups = new Map<string, Mine['recommended']>();
  for (const line of lines) groups.set(line.staff, [...(groups.get(line.staff) ?? []), line]);
  return [...groups];
}

/**
 * "Moje kosmetyki": used at the visits, recommended by the specialist and bought, never mixed.
 * Nothing is suggested automatically.
 */
export function MyCosmetics({
  api,
  t,
  locale,
  country,
  actions,
  onSaved,
  onSessionEnded,
}: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  country?: string;
  actions: Pick<HomeActions, 'basket' | 'onOpen' | 'onToggle'>;
  /** The favourites have their place in the catalogue. */
  onSaved: () => void;
  onSessionEnded: () => void;
}) {
  useTheme();
  const words = marketHomeWords[locale];
  const [tab, setTab] = useState<'staff' | 'bought'>('staff');
  const [mine, setMine] = useState<Mine>();
  const [failure, setFailure] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const sessionEnded = useEffectEvent(onSessionEnded);
  useEffect(() => {
    const controller = new AbortController();
    setFailure(undefined);
    withNetworkTimeout(api.myCosmetics(country, controller.signal)).then(
      (result) => !controller.signal.aborted && setMine(result),
      (error) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) sessionEnded();
        else setFailure(error);
      },
    );
    return () => controller.abort();
  }, [api, country, attempt]);

  const list = (lines: Line[], note: (line: Line) => string) => (
    <View style={styles.card}>
      {lines.map((line, i) => {
        const { offer } = line;
        return (
          <ProductRow
            // One product has one line in a list.
            key={i}
            item={{
              ...line,
              ...(offer && { priceGrosze: offer.priceGrosze, currency: offer.currency }),
            }}
            note={[note(line), !offer && t.shop.soldOut].filter(Boolean).join(' · ')}
            first={!i}
            locale={locale}
            onOpen={offer ? () => actions.onOpen(offer) : undefined}
            action={offer && <AddButton item={offer} locale={locale} actions={actions} />}
          />
        );
      })}
    </View>
  );
  const date = (line: Line) => shortDate(line.at, line.timezone, locale);
  const empty = <Text style={styles.muted}>{words.none}</Text>;
  return (
    <View style={{ gap: 16 }}>
      <Heading>{words.mine}</Heading>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6 }}
      >
        <Chip label={words.fromStaff} pressed={tab === 'staff'} onPress={() => setTab('staff')} />
        <Chip label={words.bought} pressed={tab === 'bought'} onPress={() => setTab('bought')} />
        <Chip label={words.saved} pressed={false} onPress={onSaved} />
      </ScrollView>
      {failure ? (
        <>
          <ErrorText>{errorText(failure, t)}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => setAttempt(attempt + 1)} />
        </>
      ) : !mine ? (
        <LoadingCards label={t.loading} />
      ) : tab === 'bought' ? (
        mine.bought.length ? (
          list(
            mine.bought,
            (line) => fill(words.boughtOn, { date: date(line) }) + ' · ' + line.salon.name,
          )
        ) : (
          empty
        )
      ) : !mine.used.length && !mine.recommended.length ? (
        empty
      ) : (
        <>
          {mine.used.length > 0 && (
            <View style={{ gap: 8 }}>
              <BlockTitle title={usedLabels[locale].title} />
              {list(
                mine.used,
                (line) =>
                  (line as Mine['used'][number]).staff +
                  ' · ' +
                  fill(words.usedOn, { date: date(line) }),
              )}
            </View>
          )}
          {byStaff(mine.recommended).map(([staff, lines]) => (
            <View key={staff} style={{ gap: 8 }}>
              <BlockTitle title={fill(words.picks, { staff })} />
              {list(lines, (line) => fill(words.usedOn, { date: date(line) }))}
            </View>
          ))}
          {mine.recommended.length > 0 && <Text style={styles.muted}>{words.earns}</Text>}
        </>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    borderWidth: 1,
    borderRadius: 14,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  muted: { fontSize: 14, color: colors.muted },
}));
