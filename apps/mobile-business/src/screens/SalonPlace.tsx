import { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import type { Locale } from '../api';

import { findsPlaces, placeByAddress } from '../placeByAddress';
import { formatCoordinates, parseCoordinates } from '../salon';
import { Button, colors } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import { type SalonDraft, useSalonValue } from './SalonDraft';

export const placeWords = {
  pl: {
    find: 'Znajdź po adresie',
    found: 'Znaleziono. Sprawdź miejsce na mapie i zapisz.',
    unknown:
      'Mapa nie zna tego adresu. Sprawdź ulicę, numer i miasto albo wpisz współrzędne niżej.',
    failed: 'Nie udało się sprawdzić adresu. Spróbuj ponownie.',
    noAddress: 'Najpierw wpisz ulicę z numerem i miasto.',
    show: 'Pokaż na mapie',
  },
  en: {
    find: 'Find by address',
    found: 'Found. Check the place on the map and save.',
    unknown:
      'The map does not know this address. Check the street, number and city, or enter the coordinates below.',
    failed: 'The address could not be checked. Try again.',
    noAddress: 'First enter the street with its number and the city.',
    show: 'Show on the map',
  },
  uk: {
    find: 'Знайти за адресою',
    found: 'Знайдено. Перевірте місце на карті та збережіть.',
    unknown:
      'Карта не знає цієї адреси. Перевірте вулицю, номер і місто або впишіть координати нижче.',
    failed: 'Не вдалося перевірити адресу. Спробуйте ще раз.',
    noAddress: 'Спершу впишіть вулицю з номером і місто.',
    show: 'Показати на карті',
  },
  ru: {
    find: 'Найти по адресу',
    found: 'Нашли. Проверьте место на карте и сохраните.',
    unknown:
      'Карта не знает этого адреса. Проверьте улицу, номер и город или впишите координаты ниже.',
    failed: 'Не удалось проверить адрес. Попробуйте ещё раз.',
    noAddress: 'Сначала впишите улицу с номером и город.',
    show: 'Показать на карте',
  },
} satisfies Record<Locale, Record<string, string>>;

/** The salon's place for the clients' map, from the address it has already typed (28.12.2026). */
export function SalonPlace({
  draft,
  locale,
  onFound,
}: {
  draft: SalonDraft;
  locale: Locale;
  onFound: () => void;
}) {
  const w = placeWords[locale];
  const typed = useSalonValue(draft, () => draft.values.coordinates);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'found' | 'unknown' | 'failed' | 'noAddress' | null>(null);
  const place = parseCoordinates(typed);

  const pending = useRef<object | null>(null);
  useEffect(() => {
    setBusy(false);
    setNote(null);
    let previous = draft.values;
    const unsubscribe = draft.subscribe(() => {
      const next = draft.values;
      if (
        previous.addressLine !== next.addressLine ||
        previous.city !== next.city ||
        previous.postalCode !== next.postalCode ||
        previous.country !== next.country ||
        previous.coordinates !== next.coordinates
      ) {
        pending.current = null;
        setBusy(false);
        setNote(null);
      }
      previous = next;
    });
    return () => {
      unsubscribe();
      pending.current = null;
    };
  }, [draft]);

  async function find() {
    if (pending.current) return;
    const { addressLine, city, postalCode, country } = draft.values;
    if (!addressLine.trim() || !city.trim()) return setNote('noAddress');
    const request = {};
    pending.current = request;
    setBusy(true);
    setNote(null);
    try {
      const found = await withNetworkTimeout(
        placeByAddress({ addressLine, city, postalCode, country }),
      );
      if (pending.current !== request) return;
      if (!found) return setNote('unknown');
      const coordinates = formatCoordinates(found.latitude, found.longitude);
      if (!coordinates || parseCoordinates(coordinates) === 'invalid') return setNote('failed');
      draft.change('coordinates', coordinates);
      onFound();
      setNote('found');
    } catch {
      if (pending.current === request) setNote('failed');
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <View style={styles.box}>
      {findsPlaces ? <Button kind="secondary" label={w.find} busy={busy} onPress={find} /> : null}
      {note ? (
        <Text role="status" style={[styles.note, note !== 'found' && { color: colors.danger }]}>
          {w[note]}
        </Text>
      ) : null}
      {place && place !== 'invalid' ? (
        <Button
          kind="link"
          label={w.show}
          onPress={() =>
            void Linking.openURL(
              `https://www.google.com/maps/search/?api=1&query=${place.latitude},${place.longitude}`,
            )
          }
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 10, gap: 8 },
  note: { color: colors.muted, fontSize: 14 },
});
