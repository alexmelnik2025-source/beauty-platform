import { speakAmerican } from '../americanWords';
import { useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { Locale } from '../api';

import { findsPlaces, placeByAddress } from '../placeByAddress';
import { formatCoordinates, parseCoordinates } from '../salon';
import { Button, colors } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import { type SalonDraft, useSalonValue } from './SalonDraft';
import { themedStyles } from '../theme';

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
  lt: {
    find: 'Rasti pagal adresą',
    found: 'Rasta. Patikrinkite vietą žemėlapyje ir išsaugokite.',
    unknown:
      'Žemėlapis nežino šio adreso. Patikrinkite gatvę, numerį ir miestą arba žemiau įveskite koordinates.',
    failed: 'Nepavyko patikrinti adreso. Bandykite dar kartą.',
    noAddress: 'Pirmiausia įveskite gatvę su numeriu ir miestą.',
    show: 'Rodyti žemėlapyje',
  },
  de: {
    find: 'Nach Adresse suchen',
    found: 'Gefunden. Prüfen Sie den Ort auf der Karte und speichern Sie.',
    unknown:
      'Die Karte kennt diese Adresse nicht. Prüfen Sie Straße, Hausnummer und Ort oder geben Sie unten die Koordinaten ein.',
    failed: 'Die Adresse konnte nicht geprüft werden. Versuchen Sie es erneut.',
    noAddress: 'Geben Sie zuerst Straße, Hausnummer und Ort ein.',
    show: 'Auf der Karte zeigen',
  },
  fr: {
    find: 'Trouver par adresse',
    found: 'Trouvé. Vérifiez l’emplacement sur la carte et enregistrez.',
    unknown:
      'La carte ne connaît pas cette adresse. Vérifiez la rue, le numéro et la ville ou saisissez les coordonnées plus bas.',
    failed: 'Impossible de vérifier l’adresse. Réessayez.',
    noAddress: 'Saisissez d’abord la rue, le numéro et la ville.',
    show: 'Voir sur la carte',
  },
  es: {
    find: 'Buscar por dirección',
    found: 'Encontrado. Compruebe el lugar en el mapa y guarde.',
    unknown:
      'El mapa no reconoce esta dirección. Compruebe la calle, el número y la ciudad o introduzca las coordenadas abajo.',
    failed: 'No se pudo comprobar la dirección. Inténtelo de nuevo.',
    noAddress: 'Introduzca primero la calle con el número y la ciudad.',
    show: 'Ver en el mapa',
  },
  it: {
    find: 'Trova per indirizzo',
    found: 'Trovato. Controlli il punto sulla mappa e salvi.',
    unknown:
      'La mappa non riconosce questo indirizzo. Controlli via, numero e città o inserisca le coordinate qui sotto.',
    failed: 'Impossibile verificare l’indirizzo. Riprovi.',
    noAddress: 'Inserisca prima via, numero e città.',
    show: 'Mostra sulla mappa',
  },
  pt: {
    find: 'Pesquisar por morada',
    found: 'Encontrado. Verifique o local no mapa e guarde.',
    unknown:
      'O mapa não reconhece esta morada. Verifique a rua, o número e a cidade ou introduza as coordenadas abaixo.',
    failed: 'Não foi possível verificar a morada. Tente novamente.',
    noAddress: 'Introduza primeiro a rua, o número e a cidade.',
    show: 'Ver no mapa',
  },
  lv: {
    find: 'Atrast pēc adreses',
    found: 'Atrasts. Pārbaudiet vietu kartē un saglabājiet.',
    unknown:
      'Kartē šādas adreses nav. Pārbaudiet ielu, numuru un pilsētu vai ievadiet koordinātas zemāk.',
    failed: 'Neizdevās pārbaudīt adresi. Mēģiniet vēlreiz.',
    noAddress: 'Vispirms ievadiet ielu ar numuru un pilsētu.',
    show: 'Rādīt kartē',
  },
  et: {
    find: 'Otsi aadressi järgi',
    found: 'Leitud. Kontrollige kohta kaardil ja salvestage.',
    unknown:
      'Kaart ei leia seda aadressi. Kontrollige tänavat, majanumbrit ja linna või sisestage allpool koordinaadid.',
    failed: 'Aadressi kontrollimine ebaõnnestus. Proovige uuesti.',
    noAddress: 'Sisestage enne tänav koos majanumbriga ja linn.',
    show: 'Näita kaardil',
  },
  cs: {
    find: 'Najít podle adresy',
    found: 'Nalezeno. Zkontrolujte místo na mapě a uložte.',
    unknown:
      'Mapa tuto adresu nezná. Zkontrolujte ulici, číslo a město, nebo níže zadejte souřadnice.',
    failed: 'Adresu se nepodařilo ověřit. Zkuste to znovu.',
    noAddress: 'Nejdřív zadejte ulici s číslem a město.',
    show: 'Zobrazit na mapě',
  },
  sk: {
    find: 'Nájsť podľa adresy',
    found: 'Nájdené. Skontrolujte miesto na mape a uložte.',
    unknown:
      'Mapa túto adresu nepozná. Skontrolujte ulicu, číslo a mesto alebo zadajte súradnice nižšie.',
    failed: 'Adresu sa nepodarilo overiť. Skúste to znova.',
    noAddress: 'Najprv zadajte ulicu s číslom a mesto.',
    show: 'Zobraziť na mape',
  },
  nl: {
    find: 'Zoeken op adres',
    found: 'Gevonden. Controleer de plek op de kaart en sla op.',
    unknown:
      'De kaart kent dit adres niet. Controleer de straat, het huisnummer en de plaats of vul hieronder de coördinaten in.',
    failed: 'Het adres controleren is niet gelukt. Probeer het opnieuw.',
    noAddress: 'Vul eerst de straat met huisnummer en de plaats in.',
    show: 'Op de kaart tonen',
  },
  ro: {
    find: 'Găsește după adresă',
    found: 'Găsit. Verificați locul pe hartă și salvați.',
    unknown:
      'Harta nu cunoaște această adresă. Verificați strada, numărul și orașul sau introduceți coordonatele mai jos.',
    failed: 'Adresa nu a putut fi verificată. Încercați din nou.',
    noAddress: 'Introduceți mai întâi strada cu numărul și orașul.',
    show: 'Arată pe hartă',
  },
  bg: {
    find: 'Търсене по адрес',
    found: 'Намерено. Проверете мястото на картата и запазете.',
    unknown:
      'Картата не познава този адрес. Проверете улицата, номера и града или въведете координатите по-долу.',
    failed: 'Адресът не можа да се провери. Опитайте отново.',
    noAddress: 'Първо въведете улица с номер и град.',
    show: 'Покажи на картата',
  },
  hr: {
    find: 'Pronađi po adresi',
    found: 'Pronađeno. Provjerite mjesto na karti i spremite.',
    unknown:
      'Karta ne prepoznaje ovu adresu. Provjerite ulicu, broj i grad ili niže upišite koordinate.',
    failed: 'Adresu nije moguće provjeriti. Pokušajte ponovno.',
    noAddress: 'Prvo upišite ulicu s brojem i grad.',
    show: 'Prikaži na karti',
  },
  sl: {
    find: 'Poišči po naslovu',
    found: 'Najdeno. Preverite mesto na zemljevidu in shranite.',
    unknown:
      'Zemljevid ne pozna tega naslova. Preverite ulico, hišno številko in kraj ali spodaj vnesite koordinate.',
    failed: 'Naslova ni bilo mogoče preveriti. Poskusite znova.',
    noAddress: 'Najprej vnesite ulico s hišno številko in kraj.',
    show: 'Pokaži na zemljevidu',
  },
  da: {
    find: 'Find ud fra adressen',
    found: 'Fundet. Tjek stedet på kortet, og gem.',
    unknown:
      'Kortet kender ikke adressen. Tjek vej, nummer og by, eller indtast koordinaterne nedenfor.',
    failed: 'Adressen kunne ikke tjekkes. Prøv igen.',
    noAddress: 'Indtast først vej med nummer og by.',
    show: 'Vis på kortet',
  },
  sv: {
    find: 'Sök på adress',
    found: 'Hittad. Kontrollera platsen på kartan och spara.',
    unknown:
      'Kartan hittar inte adressen. Kontrollera gata, nummer och ort eller ange koordinaterna nedan.',
    failed: 'Det gick inte att kontrollera adressen. Försök igen.',
    noAddress: 'Ange först gata med nummer och ort.',
    show: 'Visa på kartan',
  },
  fi: {
    find: 'Hae osoitteella',
    found: 'Löytyi. Tarkista paikka kartalta ja tallenna.',
    unknown:
      'Kartta ei tunne tätä osoitetta. Tarkista katu, numero ja kaupunki tai anna koordinaatit alla.',
    failed: 'Osoitetta ei voitu tarkistaa. Yritä uudelleen.',
    noAddress: 'Anna ensin katu, numero ja kaupunki.',
    show: 'Näytä kartalla',
  },
  el: {
    find: 'Εύρεση με τη διεύθυνση',
    found: 'Βρέθηκε. Ελέγξτε το σημείο στον χάρτη και αποθηκεύστε.',
    unknown:
      'Ο χάρτης δεν γνωρίζει αυτή τη διεύθυνση. Ελέγξτε οδό, αριθμό και πόλη ή γράψτε τις συντεταγμένες παρακάτω.',
    failed: 'Ο έλεγχος της διεύθυνσης απέτυχε. Δοκιμάστε ξανά.',
    noAddress: 'Γράψτε πρώτα οδό με αριθμό και πόλη.',
    show: 'Προβολή στον χάρτη',
  },
  hu: {
    find: 'Keresés cím alapján',
    found: 'Megvan. Ellenőrizze a helyet a térképen, és mentse.',
    unknown:
      'A térkép nem ismeri ezt a címet. Ellenőrizze az utcát, a házszámot és a várost, vagy írja be lejjebb a koordinátákat.',
    failed: 'Nem sikerült ellenőrizni a címet. Próbálja újra.',
    noAddress: 'Előbb adja meg az utcát, a házszámot és a várost.',
    show: 'Megjelenítés térképen',
  },
} satisfies Record<Locale, Record<string, string>>;

speakAmerican(placeWords, {
  es: {
    found: 'Encontrado. Verifique el lugar en el mapa y guarde.',
    unknown:
      'El mapa no reconoce esta dirección. Verifique la calle, el número y la ciudad o ingrese las coordenadas abajo.',
    failed: 'No se pudo verificar la dirección. Inténtelo de nuevo.',
    noAddress: 'Ingrese primero la calle con el número y la ciudad.',
  },
});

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
        previous.state !== next.state ||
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
    const { addressLine, city, postalCode, country, state } = draft.values;
    if (!addressLine.trim() || !city.trim()) return setNote('noAddress');
    const request = {};
    pending.current = request;
    setBusy(true);
    setNote(null);
    try {
      const found = await withNetworkTimeout(
        placeByAddress({
          addressLine,
          city,
          postalCode,
          country,
          ...(country === 'US' && state ? { state } : {}),
        }),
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

const styles = themedStyles(() => ({
  box: { marginTop: 10, gap: 8 },
  note: { color: colors.muted, fontSize: 14 },
}));
