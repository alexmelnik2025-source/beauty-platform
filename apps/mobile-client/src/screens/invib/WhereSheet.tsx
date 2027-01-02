import { useEffect, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ClientApi } from '../../api';
import { KeyboardSafe } from '../../KeyboardSafe';
import type { Dictionary } from '../../i18n';
import { radiusChoices, radiusText, type Reading } from '../../offers';
import { themedStyles } from '../../theme';
import { Button, Chip, colors, ErrorText, FieldInput, Heading, Pressable } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { matchingPlaces } from '../home/homePlaces';
import { placeWords } from '../home/placeWords';

/** Near the client, in a city, or everywhere. */
export type Where = { radiusKm: number } | { city: string } | null;
const TYPING_MS = 350;

/** N24: "Warszawa ▾" — where the works are from. The client's place is asked for only here. */
export function WhereSheet(props: {
  api: ClientApi;
  t: Dictionary;
  reading: Reading;
  where: Where;
  locating: boolean;
  failed: boolean;
  onRadius: (km: number) => void;
  onWhere: (where: Where) => void;
  onClose: () => void;
}) {
  const { api, t, reading, where } = props;
  const words = placeWords(reading.locale);
  const [text, setText] = useState('');
  const [cities, setCities] = useState<string[]>([]);
  const asked = text.trim();
  useEffect(() => {
    setCities([]);
    if (asked.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void withNetworkTimeout(
        api.directory(
          { q: asked, pageSize: 50 },
          { locale: reading.locale, signal: controller.signal },
        ),
      )
        .then(({ items }) => {
          if (controller.signal.aborted) return;
          // Districts are not known to InVib: the city of the place is looked in.
          const towns = matchingPlaces(items, asked).map((name) => name.split(',')[0]!.trim());
          setCities([...new Set(towns)].slice(0, 6));
        })
        .catch(() => undefined);
    }, TYPING_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, asked, reading.locale]);
  return (
    <Modal visible transparent onRequestClose={props.onClose}>
      <KeyboardSafe style={styles.overlay}>
        <Pressable
          accessible={false}
          focusable={false}
          aria-hidden
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
          onPress={props.onClose}
        />
        <View
          style={styles.sheet}
          accessibilityViewIsModal
          role="dialog"
          aria-label={words.location}
        >
          <Heading>{words.location}</Heading>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.sections}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.chips}>
              <Chip
                label={reading.words.any}
                pressed={!where}
                onPress={() => props.onWhere(null)}
              />
              {where && 'city' in where ? (
                <Chip label={where.city} pressed onPress={props.onClose} />
              ) : null}
            </View>
            <Text style={styles.name}>{words.near}</Text>
            <View style={styles.chips}>
              {radiusChoices(reading.timeZone).map((km) => (
                <Chip
                  key={km}
                  label={radiusText(km, reading)}
                  pressed={where !== null && 'radiusKm' in where && where.radiusKm === km}
                  disabled={props.locating}
                  onPress={() => props.onRadius(km)}
                />
              ))}
            </View>
            {props.failed ? <ErrorText>{t.catalog.locationFailed}</ErrorText> : null}
            <FieldInput
              accessibilityLabel={words.search}
              placeholder={words.search}
              placeholderTextColor={colors.placeholder}
              value={text}
              onChangeText={setText}
              maxLength={60}
              autoCorrect={false}
              style={styles.input}
            />
            {cities.map((city) => (
              <Pressable
                key={city}
                accessibilityRole="button"
                onPress={() => props.onWhere({ city })}
                style={styles.city}
              >
                <Text style={styles.text}>{city}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Button kind="link" label={words.close} onPress={props.onClose} />
        </View>
      </KeyboardSafe>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '94%',
    padding: 20,
    paddingBottom: 24,
    gap: 10,
    backgroundColor: colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  sections: { gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  text: { fontSize: 16, color: colors.ink },
  city: {
    minHeight: 48,
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  input: {
    padding: 12,
    fontSize: 16,
    color: colors.ink,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
  },
}));
