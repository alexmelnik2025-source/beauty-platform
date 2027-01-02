import { stateWords } from '../stateWords';
import { inUsa, US_STATE_OPTIONS, phoneExample, usState } from '../american';
import { listGap } from '../listGap';
import { OfflineError } from '../network';
import { FormGroup, FormScrollView as ScrollView } from '../FormScrollView';
import { Thumbnail } from './ProfilePhotos';
import { checkedPhotoType } from '../salonPhotos';
import * as ImagePicker from 'expo-image-picker';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  FlatList,
  Modal,
  Platform,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  ApiError,
  parseContact,
  type BusinessApi,
  type Locale,
  type Location,
  type SalonPhoto,
  type SalonProfileSteps,
  type TeamPortfolio,
} from '../api';
import { allProfileSteps } from '../locales/salonProfileSteps';
import { photosLeft, uploadErrorText } from '../salonPhotos';
import { dialForTimeZone } from '../phone';
import { normalizePostalCode } from '../newSalon';
import { SalonCurrencyContext, useSalonCountries } from '../useSalonCountries';
import { currencyName, matching, salonTimeZones } from '../country';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { addressWords, fill, type Dictionary } from '../i18n';
import { LEGAL_KEYS, salonChanges, saveProblem, type SalonProblem } from '../salon';
import {
  BusinessNetworkContext,
  Button,
  Card,
  colors,
  ErrorText,
  Heading,
  Pressable,
  switchTouchTarget,
} from '../ui';
import { countText } from '../bookingRules';
import { BookingQuestionsSection } from './BookingQuestionsSection';
import { BookingRulesSection } from './BookingRulesSection';
import { LegalScreen } from './LegalScreen';
import { SalonLanguagesScreen } from './SalonLanguagesScreen';
import { SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import type { SalonChoice } from './SalonsScreen';
import { HandyTimesSection } from './HandyTimesSection';
import { handyWords } from '../handyTimes';
import { WhoSettlesSection } from './WhoSettlesSection';
import { SalesTaxScreen } from './SalesTaxScreen';
import { salesTaxWords } from './salesTaxWords';
import { DailyReportSettingsScreen } from './DailyReportSettingsScreen';
import { dailyReportWords } from './dailyReportWords';
import { VatSettingsScreen } from './VatSettingsScreen';
import { dayNetWords } from './dayNetWords';
import {
  SalonDraft,
  SalonDraftInput,
  settingsForm,
  useInlineError,
  matchesSettings,
  drinkPhotos,
  useSalonValue,
  type SalonEdits,
  type StoredSalonEdits,
} from './SalonDraft';
import { formWords } from './productFormWords';
import { SalonPlace } from './SalonPlace';
import { StaffWorks, StaffWorksPage } from './StaffWorks';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { locationCache } from './MessagesScreen';
import { SafeAreaView, SafeAreaProvider } from 'react-native-safe-area-context';
import { themedStyles } from '../theme';

type SettingsSection =
  | 'accounting'
  | 'online'
  | 'details'
  | 'languages'
  | 'country'
  | 'rules'
  | 'handy'
  | 'questions'
  | 'legal'
  | 'photos';

/** What each section changes: its save button and "save changes?" look at these fields only. */
const sectionFields: Partial<Record<SettingsSection, readonly (keyof SalonEdits)[]>> = {
  accounting: ['settlementMode', 'countCash'],
  online: ['onlineBookingEnabled'],
  details: [
    'name',
    'addressLine',
    'city',
    'state',
    'postalCode',
    'phone',
    'email',
    'description',
    'coordinates',
  ],
  country: ['country', 'timezone', 'currency'],
  rules: ['minLeadMinutes', 'bookingHorizonDays', 'clientCancelDeadlineMinutes', 'slotStepMinutes'],
  handy: ['handyTimesFirst'],
  questions: ['askMood', 'askDrink', 'drinks', 'drinkMenu', 'askNote'],
  legal: LEGAL_KEYS,
};
/** These draw their own pages and answer Android "back" themselves. */
const ownPages: readonly (string | null)[] = ['vat', 'dailyReport', 'languages', 'legal'];
/** Settings that are not the salon's own fields and are saved on their own screen. */
type OwnPage = 'vat' | 'dailyReport';
const isOwnPage = (section: string | null): section is OwnPage =>
  section === 'vat' || section === 'dailyReport';

// A partial response must never become the baseline for the next edit.
function checkLocation(value: Location, salon: SalonChoice, changes?: object) {
  if (
    value?.id !== salon.locationId ||
    (value.organizationId !== undefined && value.organizationId !== salon.orgId) ||
    !Number.isInteger(value.version) ||
    [value.name, value.addressLine, value.city, value.postalCode].some(
      (field) => typeof field !== 'string',
    ) ||
    (changes && Object.keys(changes).some((key) => !Object.hasOwn(value, key))) ||
    (value.drinkMenu !== undefined &&
      (!Array.isArray(value.drinkMenu) ||
        value.drinkMenu.some((row) => typeof row?.name !== 'string' || typeof row.id !== 'string')))
  )
    throw new TypeError('Incomplete salon settings');
}

const photoCache = new SalonReadCache<SalonPhoto[]>();

type FieldProblem = SalonProblem | 'email';

const problemByField = {
  name: 'name',
  addressLine: 'address',
  city: 'city',
  state: 'state',
  postalCode: 'postalCode',
  phone: 'phone',
  email: 'email',
  minLeadMinutes: 'lead',
  bookingHorizonDays: 'horizon',
  clientCancelDeadlineMinutes: 'deadline',
  coordinates: 'coordinates',
} as const;

// Only the request that filled a cache miss owns the pending entry. Leaving the
// screen before it completes lets the next visit start an independent read.
function readForScreen<T>(
  cache: SalonReadCache<T>,
  salon: SalonChoice,
  signal: AbortSignal,
  read: () => Promise<T>,
) {
  return cache.read(salon, () => {
    let abandon: () => void;
    const result = new Promise<T>((resolve, reject) => {
      abandon = () => {
        cache.clear(salon);
        reject(new Error('Screen closed'));
      };
      signal.addEventListener('abort', abandon);
      read().then(resolve, reject);
    });
    return withNetworkTimeout(result).finally(() => signal.removeEventListener('abort', abandon));
  });
}

/** «Ustawienia» is one long word: at large text on a narrow phone it would break in half. */
function SettingsHeading({ children }: { children: string }) {
  const { width, fontScale } = useWindowDimensions();
  const [largeText, setLargeText] = useState(false);
  return (
    <>
      {/* Web text autosizing leaves fontScale unchanged, so one line is measured. */}
      {Platform.OS === 'web' && (
        <Text
          aria-hidden
          style={[{ color: colors.text }, styles.measure]}
          onLayout={({ nativeEvent }) => setLargeText(nativeEvent.layout.height > 28)}
        >
          M
        </Text>
      )}
      <Heading compact={width < 400 && (fontScale >= 1.5 || largeText)}>{children}</Heading>
    </>
  );
}

/**
 * "Salon" (task 131): the owner or a manager changes the salon's name, address, phone and
 * description and switches online booking on or off. Opening hours, prices and the booking
 * terms stay in their own places (the team's schedule, "Usługi", the salon dashboard).
 * Booking rules, booking questions, languages and the legal texts are in their own files.
 * Task 321: "Miejsce na mapie katalogu" — the coordinates as Google Maps gives them.
 * Task 323: "Kraj i strefa czasowa" and "Waluta cen" — chosen from the cabinet's lists.
 * Task 325: "Zdjęcia salonu" — the photos on the booking page; one is removed at once (after
 * "Usunąć?"). Task 337: "+ Dodaj zdjęcie" — from the phone's gallery (several at once, up to 10).
 */
export function SalonScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
  /** The salon's name changed: the calendar's header shows the new one. */
  onRenamed: (name: string) => void;
  openServices?: () => void;
  openTeam?: () => void;
  initialSection?: 'vat' | null;
  /** Each specialist's percent (owner). */
  openPercents?: () => void;
}) {
  const { api, t, locale, salon, onBack, onRenamed } = props;
  const s = t.salon;
  const updateCurrency = useContext(SalonCurrencyContext);
  const [section, setSection] = useState<SettingsSection | OwnPage | null>(
    props.initialSection ?? null,
  );
  const [fieldProblem, setFieldProblem] = useState<FieldProblem | null>(null);
  const invalidInput = useRef<ComponentRef<typeof TextInput>>(null);
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [validateMenu, setValidateMenu] = useState(false);
  const [drinkErrors, setDrinkErrors] = useState<Record<string, string>>({});
  const uncertain = useRef<{ changes: object; submitted: SalonDraft['values'] } | null>(null);
  const uncertainDrinks = useRef(
    new Map<string, SalonDraft['values']['drinkMenu'][number]['photo']>(),
  );
  const beforeUpload = useRef<Set<string> | null>(null);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  /** A failed save opened this section: it keeps the save button though nothing changed in it. */
  const [sentTo, setSentTo] = useState<SettingsSection | null>(null);
  /** Task 325: the salon's photos (null while loading) and the one waiting for "remove?". */
  const [photos, setPhotos] = useState<SalonPhoto[] | null>(null);
  /** N22: "Zdjęcia" has two parts; `person` is the specialist whose works are open. */
  const [photoTab, setPhotoTab] = useState<'salon' | 'staff'>('salon');
  const [person, setPerson] = useState<{
    who: TeamPortfolio[number];
    adding: boolean;
  } | null>(null);
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const pendingPhotos = useRef<ImagePicker.ImagePickerAsset[]>([]);
  const [showAllSteps, setShowAllSteps] = useState(false);
  const [steps, setSteps] = useState<SalonProfileSteps | null>(null);
  useEffect(() => {
    if (section !== null) return;
    let active = true;
    api
      .salonProfileSteps(salon.orgId, salon.locationId)
      .then((next) => {
        if (active) setSteps(next);
      })
      .catch(() => {
        if (active) setSteps(null);
      });
    return () => {
      active = false;
    };
  }, [api, salon, section]);
  const photoWrite = useRef(false);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  /** Task 337: photos are being sent. */
  const [uploading, setUploading] = useState(false);

  const lifetime = useScreenLifetime(salon);
  const [previousEdits, rememberEdits] = useFormDraft<StoredSalonEdits | null>(
    `salon.settings.${salon.locationId}`,
    null,
  );
  const editsToRestore = useRef(previousEdits);
  const [location, setLocation] = useState<Location | null>(null);
  const [draft, setDraft] = useState<SalonDraft | null>(null);
  const form = draft?.values;
  const { countries, options, loading, failed, reload } = useSalonCountries(
    api,
    locale,
    section === 'country' || section === 'details',
  );
  const [countryError, setCountryError] = useState<'invalid' | 'locked' | null>(null);
  const invalidCountry =
    countryError === 'invalid' ||
    (!!form &&
      draft?.countryOrCurrencyChanged &&
      countries.length > 0 &&
      !countries.some((c) => c.country === form.country && c.currency === form.currency));
  const countryNotice = !loading && !countries.length && (
    <>
      <ErrorText>{failed ? t.error.network : t.salonCountry.unavailable}</ErrorText>
      <Button label={failed ? t.retry : t.day.refresh} onPress={reload} />
    </>
  );
  const changedHere = useSalonValue(
    draft,
    () =>
      !!draft &&
      !!section &&
      (section === sentTo
        ? draft.dirty
        : !isOwnPage(section) && draft.changedIn(sectionFields[section] ?? [])),
  );
  // These sections follow their own values, so typing does not redraw the whole screen.
  useSalonValue(draft, () =>
    section && ['details', 'rules', 'questions', 'legal'].includes(section) ? null : draft?.values,
  );

  const dictionary = useRef(t);
  dictionary.current = t;
  const load = useCallback(async () => {
    setLoadError('');
    const signal = lifetime.current!.signal;
    try {
      const saved = await readForScreen(locationCache, salon, signal, () =>
        api.location(salon.orgId, salon.locationId),
      );
      if (signal.aborted) return;
      checkLocation(saved, salon);
      setLocation(saved);
      setDraft(SalonDraft.restore(saved, editsToRestore.current));
      if (editsToRestore.current) {
        editsToRestore.current = null;
        rememberEdits(null);
      }
    } catch (e) {
      if (!signal.aborted) {
        locationCache.clear(salon);
        setLoadError(errorText(e, dictionary.current) || dictionary.current.error.network);
      }
    }
  }, [api, salon, lifetime, rememberEdits]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (section !== 'photos') return;
    const controller = new AbortController();
    setPhotos(null);
    readForScreen(photoCache, salon, controller.signal, () =>
      api.salonPhotos(salon.orgId, salon.locationId),
    ).then(
      (list) => {
        if (!controller.signal.aborted) setPhotos(list);
      },
      (e) => {
        if (!controller.signal.aborted)
          setError(errorText(e, dictionary.current) || dictionary.current.error.network);
      },
    );
    return () => controller.abort();
  }, [api, salon, section, photoAttempt]);

  async function refreshPhotos(signal: AbortSignal) {
    photoCache.clear(salon);
    const fresh = await withNetworkTimeout(api.salonPhotos(salon.orgId, salon.locationId), signal);
    if (!signal.aborted) {
      photoCache.set(salon, fresh);
      setPhotos(fresh);
    }
    return fresh;
  }

  async function removePhoto(id: string) {
    const signal = lifetime.current!.signal;
    if (photoWrite.current) return;
    photoWrite.current = true;
    setDeletingPhoto(true);
    setRemoving(null);
    setError('');
    setInfo('');
    try {
      await api.removeSalonPhoto(salon.orgId, salon.locationId, id);
      photoCache.clear(salon);
      if (signal.aborted) return;
      setPhotos((list) => list && list.filter((p) => p.id !== id));
      setInfo(s.photoRemoved);
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof OfflineError || e instanceof TypeError) {
        const fresh = await refreshPhotos(signal).catch(() => null);
        if (signal.aborted) return;
        if (fresh && !fresh.some((photo) => photo.id === id)) return setInfo(s.photoRemoved);
      }
      setError(errorText(e, t) || t.error.network);
    } finally {
      photoWrite.current = false;
      if (!signal.aborted) setDeletingPhoto(false);
    }
  }

  async function movePhoto(from: number, to: number) {
    if (!photos || photoWrite.current || to < 0 || to >= photos.length) return;
    const signal = lifetime.current!.signal;
    const ordered = photos.slice();
    ordered.splice(to, 0, ordered.splice(from, 1)[0]!);
    photoWrite.current = true;
    setDeletingPhoto(true);
    setError('');
    setInfo('');
    try {
      await api.orderSalonPhotos(
        salon.orgId,
        salon.locationId,
        ordered.map((p) => p.id),
      );
      photoCache.clear(salon);
      if (!signal.aborted) setPhotos(ordered);
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof OfflineError || e instanceof TypeError) {
        const fresh = await refreshPhotos(signal).catch(() => null);
        if (signal.aborted) return;
        if (
          fresh &&
          fresh.length === ordered.length &&
          fresh.every((photo, i) => photo.id === ordered[i]?.id)
        )
          return;
      }
      setError(errorText(e, t) || t.error.network);
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        photoCache.clear(salon);
        setPhotoAttempt((n) => n + 1);
      }
    } finally {
      photoWrite.current = false;
      if (!signal.aborted) setDeletingPhoto(false);
    }
  }

  /** Task 337: photos from the gallery, one after another, as many as still fit. */
  async function addPhotos(retry = false) {
    const signal = lifetime.current!.signal;
    const left = photosLeft(photos?.length ?? 0);
    setError('');
    setInfo('');
    if (!retry && left === 0) return setError(s.photosFull);
    if (photoWrite.current) return;
    photoWrite.current = true;
    setUploading(true);
    try {
      let list = photos ?? [];
      if (retry && beforeUpload.current) {
        const previous = beforeUpload.current;
        const fresh = await refreshPhotos(signal);
        if (signal.aborted) return;
        beforeUpload.current = null;
        // The API has no upload token. Never replay a file if a new id could be ours.
        if (fresh.some((photo) => !previous.has(photo.id))) {
          pendingPhotos.current.shift();
          return setError(t.error.generic);
        }
        // Preserve confirmed local additions if a read replica is behind.
        list = [...fresh, ...list.filter((photo) => !fresh.some((item) => item.id === photo.id))];
      }
      if (!retry) {
        const picked = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsMultipleSelection: left > 1,
          selectionLimit: left,
          // Smaller files: the API takes at most 3 MB per photo.
          quality: 0.7,
        }).catch(() => null);
        if (signal.aborted) return;
        if (!picked) return setError(s.photoNoAccess);
        if (picked.canceled || picked.assets.length === 0) return;
        beforeUpload.current = null;
        pendingPhotos.current = picked.assets.slice(0, left);
      }
      while (pendingPhotos.current.length) {
        if (!photosLeft(list.length)) return setError(s.photosFull);
        const asset = pendingPhotos.current[0]!;
        const blob = await (await fetch(asset.uri, { signal })).blob();
        if (signal.aborted) return;
        const type = checkedPhotoType(blob, asset.mimeType);
        if (!type || blob.size > 3 * 1024 * 1024) {
          pendingPhotos.current.shift();
          setError(type ? s.photoTooLarge : s.photoBadType);
          return;
        }
        beforeUpload.current = new Set(list.map((photo) => photo.id));
        const saved = await api.addSalonPhoto(salon.orgId, salon.locationId, blob, type);
        photoCache.clear(salon);
        if (signal.aborted) return;
        pendingPhotos.current.shift();
        beforeUpload.current = null;
        list = [...list, saved];
        setPhotos(list);
      }
      setInfo(s.photoAdded);
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof ApiError && e.status < 500) beforeUpload.current = null;
      if (uploadErrorText(e, t)) pendingPhotos.current.shift();
      setError(uploadErrorText(e, t) ?? (errorText(e, t) || t.error.network));
    } finally {
      photoWrite.current = false;
      if (!signal.aborted) setUploading(false);
    }
  }

  const showErrorBySave = changedHere && section === 'details';

  const leaveProfile = useCallback(
    (open: () => void) => {
      if (busy || photoWrite.current) return;
      if (draft?.dirty) rememberEdits(draft.storedEdits);
      open();
    },
    [busy, draft, rememberEdits],
  );

  function profileLink(open?: () => void) {
    return open && (() => leaveProfile(open));
  }

  const check = useLeaveCheck({
    t,
    dirty: changedHere,
    what:
      section === 'legal'
        ? t.settings.changed.online
        : section === 'handy'
          ? t.settings.changed.rules
          : section && section !== 'photos' && section !== 'dailyReport'
            ? t.settings.changed[section]
            : '',
    busy,
    save,
    discard: () => {
      if (section === sentTo) discard();
      else if (section && !isOwnPage(section)) draft?.revert(sectionFields[section] ?? []);
      setError('');
      setFieldProblem(null);
      setDrinkErrors({});
      setCountryError(null);
    },
  });
  function goBack() {
    if (busy || photoWrite.current) return;
    if (!section) return leaveProfile(onBack);
    if (!changedHere) {
      setError('');
      setInfo('');
    }
    check.leave(() => {
      setSection(null);
      setSentTo(null);
    });
  }
  useBackButton(goBack, !ownPages.includes(section) && !person);

  useEffect(() => {
    if (fieldProblem) invalidInput.current?.focus();
  }, [fieldProblem, section]);

  function discard() {
    uncertain.current = null;
    uncertainDrinks.current.clear();
    setDrinkErrors({});
    if (!location) return;
    setCountryError(null);
    setDraft(new SalonDraft(settingsForm(location)));
    setError('');
    setInfo('');
    setFieldProblem(null);
    setSentTo(null);
  }

  // The server keeps what the ready legal texts need while clients book online.
  const [legalLoss, setLegalLoss] = useState<'contact' | 'country' | null>(null);
  const place = addressWords(locale, form?.country ?? '');
  const problems: Record<FieldProblem, string> = {
    name: s.badName,
    address: place.badAddress,
    city: s.badCity,
    state: stateWords[locale].choose,
    postalCode: place.badPostalCode,
    phone: legalLoss === 'contact' ? t.settings.legal.keepContact : phoneExample(s.badPhone),
    email: legalLoss === 'contact' ? t.settings.legal.keepContact : t.clientCard.badEmail,
    lead: s.badLead,
    horizon: s.badHorizon,
    deadline: s.badDeadline,
    coordinates: s.badCoordinates,
    legalTooLong: s.legalTooLong,
  };

  /** The save could not finish: show where the person has to look. */
  function sendTo(next: SettingsSection) {
    setSection(next);
    setSentTo(next);
  }

  async function save(): Promise<boolean> {
    if (!location || !draft || saving.current) return false;
    const form = draft.values;
    setError('');
    setInfo('');
    setFieldProblem(null);
    setLegalLoss(null);
    setValidateMenu(true);
    setDrinkErrors({});
    if (form.drinkMenu.some((row) => !row.name.trim())) {
      sendTo('questions');
      return false;
    }
    const market = countries.find((c) => c.country === form.country);
    const changedCountry = draft.countryOrCurrencyChanged;
    if (changedCountry && (!market || market.currency !== form.currency)) {
      sendTo('country');
      return false;
    }
    // A country change can invalidate even an untouched postal code.
    const postalCode = changedCountry
      ? normalizePostalCode(form.postalCode, market?.postalCodePattern)
      : form.postalCode;
    if (postalCode === null) {
      sendTo('details');
      setFieldProblem('postalCode');
      return false;
    }
    const checked = salonChanges(location, { ...form, postalCode }, market?.postalCodePattern);
    if ('problem' in checked) {
      if (checked.problem === 'legalTooLong') sendTo('legal');
      else if (['lead', 'horizon', 'deadline'].includes(checked.problem)) sendTo('rules');
      else sendTo('details');
      if (checked.problem === 'legalTooLong') setError(problems.legalTooLong);
      else setFieldProblem(checked.problem);
      return false;
    }
    const email =
      form.email === (location.email ?? '')
        ? location.email
        : form.email.trim().toLowerCase() || null;
    const contact = email ? parseContact(email) : null;
    if (email !== location.email && email && (!contact || !('email' in contact))) {
      sendTo('details');
      setFieldProblem('email');
      return false;
    }
    const changes = email === location.email ? checked.changes : { ...checked.changes, email };
    const hasPhotoEdits = form.drinkMenu.some((row) => row.photo !== undefined);
    if (!hasPhotoEdits && Object.keys(changes).length === 0) {
      setDraft(new SalonDraft(settingsForm(location)));
      setSentTo(null);
      setInfo(s.nothing);
      return true;
    }
    if (draft.hasConflict && error !== s.changedMeanwhile) {
      setError(s.changedMeanwhile);
      return false;
    }
    const signal = lifetime.current!.signal;
    saving.current = true;
    setBusy(true);
    try {
      let saved = location;
      const previous = uncertain.current;
      if (previous) {
        // Check the version before replaying a lost PATCH. The list omits the
        // drink menu, so fetch full details whenever the version has advanced.
        const locations = await withNetworkTimeout(api.locations(salon.orgId), signal);
        if (signal.aborted) return false;
        const version = locations.find((item) => item.id === salon.locationId)?.version;
        if (version !== location.version) {
          saved = await api.location(salon.orgId, salon.locationId, signal);
          checkLocation(saved, salon);
          if (signal.aborted) return false;
          uncertain.current = null;
          const confirmed = matchesSettings(saved, previous.changes);
          // A field reverted to its old value drops out of the new PATCH.
          // Matching the remaining subset must not discard that edit.
          const reverted =
            confirmed && Object.keys(previous.changes).some((key) => !Object.hasOwn(changes, key));
          if (reverted || !matchesSettings(saved, changes)) {
            setLocation(saved);
            setDraft(
              confirmed ? draft.afterSave(previous.submitted, saved) : draft.afterConflict(saved),
            );
            if (saved.name !== location.name) onRenamed(saved.name);
            if (saved.currency !== location.currency)
              updateCurrency?.(saved.id, saved.currency, saved.country);
            if (!confirmed) setError(s.changedMeanwhile);
            return false;
          }
        }
        uncertain.current = null;
      }
      if (saved === location && Object.keys(changes).length) {
        try {
          saved = await api.updateLocation(
            salon.orgId,
            salon.locationId,
            location.version,
            changes,
          );
          checkLocation(saved, salon, changes);
        } catch (cause) {
          if (signal.aborted) return false;
          if (cause instanceof OfflineError || cause instanceof TypeError)
            uncertain.current = { changes, submitted: form };
          if (!(cause instanceof ApiError && cause.status === 409)) throw cause;
          locationCache.clear(salon);
          saved = await api.location(salon.orgId, salon.locationId, signal);
          checkLocation(saved, salon);
          if (signal.aborted) return false;
          if (!matchesSettings(saved, changes)) {
            setLocation(saved);
            setDraft(draft.afterConflict(saved));
            setError(s.changedMeanwhile);
            return false;
          }
        }
      }
      if (signal.aborted) return false;
      const pendingById = drinkPhotos(form.drinkMenu, saved.drinkMenu ?? []);
      if (!pendingById) {
        setLocation(saved);
        setDraft(draft.afterConflict(saved));
        setError(s.changedMeanwhile);
        return false;
      }
      // Drink PUT replaces the photo and gives it a new URL. Check only
      // interrupted files still selected for the same drink, before replay.
      const interrupted = [...uncertainDrinks.current].filter(
        ([id, photo]) => pendingById.get(id) === photo,
      );
      if (interrupted.length && saved.drinkMenu) {
        const fresh = await api.location(salon.orgId, salon.locationId, signal);
        if (signal.aborted) return false;
        const menu = saved.drinkMenu.map((row) => {
          const pending = interrupted.find(([id]) => id === row.id);
          const current = fresh.drinkMenu?.find((item) => item.id === row.id);
          if (!pending || !current) return row;
          const applied =
            pending[1] === null
              ? current.photoUrl === null
              : current.photoUrl && current.photoUrl !== row.photoUrl;
          if (!applied) return row;
          pendingById.delete(row.id);
          return { ...row, photoUrl: current.photoUrl };
        });
        saved = { ...saved, drinkMenu: menu };
      }
      uncertainDrinks.current.clear();
      const failed: Record<string, string> = {};
      if (hasPhotoEdits && saved.drinkMenu) {
        const updated = await Promise.all(
          saved.drinkMenu.map(async (row) => {
            const pending = pendingById.get(row.id);
            if (pending === undefined) return row;
            try {
              const blob = pending ? await (await fetch(pending.uri, { signal })).blob() : null;
              if (signal.aborted) return row;
              const contentType = blob && checkedPhotoType(blob, pending?.mimeType);
              if (
                blob &&
                (blob.size > 2 * 1024 * 1024 ||
                  (contentType !== 'image/jpeg' && contentType !== 'image/webp'))
              ) {
                failed[row.id] = s.drinkPhotoFormat;
                return row;
              }
              const photoUrl = await api.saveDrinkPhoto(
                salon.orgId,
                salon.locationId,
                row.id,
                blob && contentType ? { blob, contentType } : null,
              );
              return { ...row, photoUrl };
            } catch (e) {
              if (e instanceof OfflineError || e instanceof TypeError)
                uncertainDrinks.current.set(row.id, pending);
              failed[row.id] =
                e instanceof ApiError && [413, 415].includes(e.status)
                  ? s.drinkPhotoFormat
                  : errorText(e, t) || t.error.network;
              return row;
            }
          }),
        );
        saved = { ...saved, drinkMenu: updated };
      }
      if (signal.aborted) return false;
      locationCache.set(salon, saved);
      setLocation(saved);
      const next = draft.afterSave(form, saved);
      if (Object.keys(failed).length) {
        next.change(
          'drinkMenu',
          next.values.drinkMenu.map((row) =>
            Object.hasOwn(failed, row.key) ? { ...row, photo: pendingById.get(row.key) } : row,
          ),
        );
        setDrinkErrors(failed);
        sendTo('questions');
      }
      setDraft(next);
      const complete = !Object.keys(failed).length;
      if (complete) {
        setSentTo(null);
        setInfo(s.saved);
      }
      if (saved.currency !== location.currency)
        updateCurrency?.(saved.id, saved.currency, saved.country);
      if (saved.name !== location.name) onRenamed(saved.name);
      return complete;
    } catch (e) {
      locationCache.clear(salon);
      if (signal.aborted) return false;
      const problem = saveProblem(e);
      if (
        e instanceof ApiError &&
        e.details.some((d) => d.path === 'country' || d.path === 'currency')
      ) {
        sendTo('country');
        const locked = e.code === 'CURRENCY_LOCKED';
        setCountryError(locked ? 'locked' : 'invalid');
        if (!locked) reload();
      } else if (problem === 'legalTexts' && location.onlineBookingEnabled && changes.country) {
        sendTo('country');
        setLegalLoss('country');
      } else if (
        problem === 'legalTexts' &&
        location.onlineBookingEnabled &&
        (changes.phone === null || (location.email && !email))
      ) {
        sendTo('details');
        setLegalLoss('contact');
        setFieldProblem(changes.phone === null ? 'phone' : 'email');
      } else if (problem === 'legalTexts') {
        sendTo('legal');
      } else if (problem === 'changedMeanwhile') {
        setError(s.changedMeanwhile);
      } else {
        const field =
          e instanceof ApiError &&
          e.details
            .map(({ path }) =>
              Object.hasOwn(problemByField, path)
                ? problemByField[path as keyof typeof problemByField]
                : path === 'latitude' || path === 'longitude'
                  ? 'coordinates'
                  : undefined,
            )
            .find((issue) => issue !== undefined);
        if (field) {
          sendTo(['lead', 'horizon', 'deadline'].includes(field) ? 'rules' : 'details');
          setFieldProblem(field);
        } else if (changes.drinkMenu?.length && e instanceof ApiError) {
          const index = Number(e.details[0]?.path.match(/drinkMenu\.(\d+)/)?.[1]) || 0;
          setDrinkErrors({
            [form.drinkMenu[index]?.key ?? form.drinkMenu[0]!.key]:
              errorText(e, t) || t.error.network,
          });
          sendTo('questions');
        } else setError(errorText(e, t) || t.error.network);
      }
      return false;
    } finally {
      saving.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  const field = (
    key: 'name' | 'addressLine' | 'city' | 'postalCode' | 'phone' | 'email' | 'coordinates',
    label: string,
    options: {
      maxLength?: number;
      keyboardType?: 'email-address' | 'phone-pad' | 'number-pad' | 'numbers-and-punctuation';
      hint?: string;
      placeholder?: string;
    },
  ) => {
    const wrap = key === 'name' || key === 'addressLine';
    const problem = fieldProblem === problemByField[key] ? problems[fieldProblem] : null;
    return draft ? (
      <FormGroup style={styles.field}>
        <Text style={styles.label}>{label}</Text>
        <SalonDraftInput
          draft={draft}
          field={key}
          ref={problem ? invalidInput : undefined}
          accessibilityLabel={label}
          accessibilityHint={problem ?? options.hint}
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? `salon-error-${key}` : undefined}
          autoCapitalize={key === 'email' ? 'none' : undefined}
          autoCorrect={key === 'email' ? false : undefined}
          multiline={wrap}
          submitBehavior={wrap ? 'blurAndSubmit' : undefined}
          scrollEnabled={wrap ? false : undefined}
          maxLength={options.maxLength}
          keyboardType={options.keyboardType}
          placeholder={options.placeholder}
          placeholderTextColor={colors.placeholder}
          onEdited={problem ? () => setFieldProblem(null) : undefined}
          style={[styles.input, wrap && styles.wrappedInput, problem && styles.invalid]}
        />
        {problem ? (
          <View nativeID={`salon-error-${key}`}>
            <ErrorText>{`! ${problem}`}</ErrorText>
          </View>
        ) : null}
        {options.hint ? <Text style={styles.small}>{options.hint}</Text> : null}
      </FormGroup>
    ) : null;
  };

  const w = t.settings;
  const days = Number(form?.bookingHorizonDays);
  const rulesHint = days
    ? `${w.rules.horizon} ${fill(w.rules.ahead, { n: countText(days, 'day', locale) })}`
    : w.rules.step;
  const sections: { key: SettingsSection; icon: string; title: string; hint: string }[] = [
    {
      key: 'online',
      icon: '↗',
      title: s.online,
      hint: form?.onlineBookingEnabled ? s.onlineOn : s.onlineOff,
    },
    {
      key: 'details',
      icon: '⌂',
      title: t.navigation.salonDetails,
      hint: location?.name ?? salon.locationName,
    },
    ...(salon.role === 'staff'
      ? []
      : [
          {
            key: 'accounting' as const,
            icon: '◉',
            title: t.accounting.mode,
            hint: t.accounting[form?.settlementMode ?? 'managers'],
          },
        ]),
    { key: 'languages', icon: '◎', title: s.languages, hint: w.languages.hint },
    { key: 'country', icon: '◷', title: s.country, hint: s.timeZoneHint },
    { key: 'rules', icon: '▦', title: s.rules, hint: rulesHint },
    {
      key: 'handy',
      icon: '◔',
      title: handyWords[locale].title,
      hint: form?.handyTimesFirst ? handyWords[locale].handy : handyWords[locale].equal,
    },
    { key: 'questions', icon: '?', title: s.questions, hint: w.questions.hint },
    {
      key: 'legal',
      icon: '§',
      title: w.legal.title,
      hint: `${w.legal.terms} · ${w.legal.privacy}`,
    },
    { key: 'photos', icon: '▧', title: s.photos, hint: s.photosHint },
  ];
  const taxed = salon.country === 'US';
  const vat = {
    key: 'vat' as const,
    icon: '%',
    title: taxed ? salesTaxWords[locale].title : dayNetWords[locale].settings,
    hint: taxed ? salesTaxWords[locale].hint : dayNetWords[locale].settingsHint,
  };
  const dailyReport = {
    key: 'dailyReport' as const,
    icon: '▤',
    title: dailyReportWords[locale].title,
    hint: dailyReportWords[locale].menuHint,
  };
  const menu = sections.flatMap((item) =>
    item.key !== 'accounting'
      ? [item]
      : salon.role === 'owner'
        ? [item, vat, dailyReport]
        : [item, dailyReport],
  );
  const stepKeys = Object.keys(steps ?? {}) as (keyof SalonProfileSteps)[];
  const nextStep = stepKeys.find((key) => !steps?.[key]);
  const selected = sections.find((item) => item.key === section);
  const zones = useMemo(
    () =>
      section === 'country'
        ? salonTimeZones(
            locale,
            form?.country === location?.country ? location?.timezone : undefined,
            form?.country,
          ).map((z) => ({
            value: z.timeZone,
            label: z.label,
          }))
        : [],
    [section, locale, location?.timezone, location?.country, form?.country],
  );
  if (section === 'vat' && taxed)
    return (
      <SalesTaxScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        backLabel={t.navigation.settings}
        onBack={goBack}
      />
    );
  if (section === 'vat')
    return (
      <VatSettingsScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        backLabel={t.navigation.settings}
        onBack={goBack}
        onTeam={() => {
          if (props.openPercents) leaveProfile(props.openPercents);
        }}
      />
    );
  if (section === 'dailyReport')
    return (
      <DailyReportSettingsScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        backLabel={t.navigation.settings}
        onBack={goBack}
      />
    );
  if (section === 'languages')
    return (
      <SalonLanguagesScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        title={s.languages}
        onBack={goBack}
      />
    );
  if (section === 'legal' && draft && location)
    return (
      <>
        <LegalScreen
          api={api}
          t={t}
          locale={locale}
          salon={salon}
          location={location}
          draft={draft}
          busy={busy}
          error={inlineError(error)}
          info={info}
          blocked={sentTo === 'legal'}
          save={save}
          onBack={goBack}
        />
        {check.sheet}
      </>
    );
  if (section === 'photos' && person)
    return (
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <StaffWorksPage
          api={api}
          t={t}
          locale={locale}
          salon={salon}
          person={person.who}
          adding={person.adding}
          onBack={() => setPerson(null)}
        />
      </ScrollView>
    );
  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        key={section ?? 'settings'}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.row}>
          <Button
            kind="link"
            label={selected ? `‹ ${t.navigation.settings}` : s.back}
            onPress={goBack}
            disabled={busy || uploading || deletingPhoto}
          />
        </View>
        {selected ? (
          <Heading>{selected.key === 'photos' ? formWords[locale].photos : selected.title}</Heading>
        ) : (
          <SettingsHeading>{t.navigation.settings}</SettingsHeading>
        )}
        {!section && draft && (
          <Button
            label={t.salonProfile.addPhotos}
            onPress={() => {
              setError('');
              setInfo('');
              setSection('photos');
            }}
          />
        )}
        {!section && steps && nextStep && (
          <Card>
            <Text role="heading" style={styles.value}>
              {t.salonProfile.title} ·{' '}
              {Math.round((100 * Object.values(steps).filter(Boolean).length) / stepKeys.length)}%
            </Text>
            {(showAllSteps ? stepKeys : [nextStep]).map((key) => {
              const open =
                key === 'images' || key === 'services'
                  ? profileLink(props.openServices)
                  : key === 'hours' || key === 'portraits'
                    ? profileLink(props.openTeam)
                    : () => {
                        setPhotoTab(key === 'portfolio' ? 'staff' : 'salon');
                        setSection(
                          ['cover', 'salon', 'portfolio'].includes(key) ? 'photos' : 'details',
                        );
                      };
              return (
                <Button
                  key={key}
                  kind="link"
                  disabled={!open || busy}
                  label={(steps[key] ? '✓ ' : '○ ') + t.salonProfile[key]}
                  a11yLabel={
                    (steps[key] ? t.setup.doneLabel : t.setup.todoLabel) +
                    ' · ' +
                    t.salonProfile[key]
                  }
                  onPress={() => open?.()}
                />
              );
            })}
            <Button
              kind="link"
              label={allProfileSteps[locale] + (showAllSteps ? ' ▾' : ' ▸')}
              a11yLabel={allProfileSteps[locale]}
              expanded={showAllSteps}
              onPress={() => setShowAllSteps((open) => !open)}
            />
          </Card>
        )}
        {error && section !== 'photos' && !showErrorBySave ? (
          <ErrorText>{inlineError(error)}</ErrorText>
        ) : null}
        {info ? (
          <Text style={styles.info} role="status">
            {info}
          </Text>
        ) : null}
        {selected?.key === 'photos' && (
          <View
            role="radiogroup"
            accessibilityLabel={formWords[locale].photos}
            style={styles.photoTabs}
          >
            {(
              [
                ['salon', t.mySpace.salon],
                ['staff', t.happyHours.staff],
              ] as const
            ).map(([tab, label]) => (
              <Pressable
                key={tab}
                role="radio"
                accessibilityLabel={label}
                aria-checked={photoTab === tab}
                disabled={uploading || deletingPhoto}
                onPress={() => setPhotoTab(tab)}
                style={[styles.photoTab, photoTab === tab && styles.photoTabOn]}
              >
                <Text style={photoTab === tab ? styles.value : styles.muted}>{label}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {selected?.key === 'photos' && photoTab === 'staff' ? (
          <StaffWorks
            api={api}
            salon={salon}
            t={t}
            locale={locale}
            onOpen={(who, adding) => setPerson({ who, adding })}
          />
        ) : selected?.key === 'photos' ? (
          <Card>
            <Text style={styles.section}>{s.photos}</Text>
            <Text style={styles.small}>{s.photosHint}</Text>
            {photos === null ? (
              error ? (
                <Button
                  label={t.day.refresh}
                  onPress={() => {
                    setError('');
                    setPhotoAttempt((attempt) => attempt + 1);
                  }}
                />
              ) : (
                <Text role="status" style={styles.small}>
                  {t.loading}
                </Text>
              )
            ) : null}
            {photos && photos.length === 0 ? (
              <Text style={[styles.small, { marginTop: 10 }]}>{s.photosNone}</Text>
            ) : null}
            <View style={[styles.row, { marginTop: 10 }]}>
              {(photos ?? []).map((photo, i) => {
                const name = fill(s.photo, { n: String(i + 1) });
                return (
                  <View key={photo.id} style={styles.photoBox}>
                    <Thumbnail
                      url={api.absoluteUrl(photo.url)}
                      label={name}
                      width={140}
                      height={105}
                    />
                    {i === 0 ? (
                      <Text style={{ color: colors.text }}>{t.salonProfile.cover}</Text>
                    ) : (
                      <Button
                        kind="secondary"
                        disabled={uploading || deletingPhoto}
                        label={t.salonProfile.setCover}
                        a11yLabel={t.salonProfile.setCover + ' · ' + name}
                        onPress={() => movePhoto(i, 0)}
                      />
                    )}
                    {(
                      [
                        [-1, t.salonProfile.earlier],
                        [1, t.salonProfile.later],
                      ] as const
                    ).map(([offset, label]) => (
                      <Button
                        key={offset}
                        kind="link"
                        label={label}
                        a11yLabel={label + ' · ' + name}
                        disabled={
                          uploading ||
                          deletingPhoto ||
                          i + offset < 0 ||
                          i + offset >= (photos?.length ?? 0)
                        }
                        onPress={() => movePhoto(i, i + offset)}
                      />
                    ))}
                    {removing === photo.id ? (
                      <View style={{ gap: 4 }}>
                        <Text style={styles.small}>{s.photoRemoveAsk}</Text>
                        <Button
                          kind="secondary"
                          label={s.photoRemoveYes}
                          a11yLabel={`${s.photoRemoveYes}: ${name}`}
                          onPress={() => void removePhoto(photo.id)}
                        />
                        <Button kind="link" label={s.replaceNo} onPress={() => setRemoving(null)} />
                      </View>
                    ) : (
                      <Button
                        kind="link"
                        label={s.photoRemove}
                        disabled={uploading || deletingPhoto}
                        a11yLabel={`${s.photoRemove}: ${name}`}
                        onPress={() => setRemoving(photo.id)}
                      />
                    )}
                  </View>
                );
              })}
            </View>
            {error ? <ErrorText>{inlineError(error)}</ErrorText> : null}
            {photos ? (
              <View style={[styles.row, { marginTop: 10 }]}>
                {pendingPhotos.current.length > 0 && !uploading && (
                  <Button label={t.day.refresh} onPress={() => addPhotos(true)} />
                )}
                <Button
                  kind="secondary"
                  label={uploading ? s.photoUploading : s.photoAdd}
                  disabled={uploading || deletingPhoto || photosLeft(photos.length) === 0}
                  onPress={() => void addPhotos()}
                />
              </View>
            ) : null}
            {photos && photosLeft(photos.length) === 0 ? (
              <Text style={styles.small}>{s.photosFull}</Text>
            ) : null}
          </Card>
        ) : draft && form ? (
          selected ? (
            {
              accounting: () => <WhoSettlesSection draft={draft} t={t} />,
              online: () => (
                <Card>
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.value}>{s.online}</Text>
                      <Text style={styles.small}>
                        {form.onlineBookingEnabled ? s.onlineOn : s.onlineOff}
                      </Text>
                    </View>
                    <Switch
                      style={switchTouchTarget}
                      accessibilityLabel={s.online}
                      value={form.onlineBookingEnabled}
                      onValueChange={(on) => draft.change('onlineBookingEnabled', on)}
                      trackColor={{ true: colors.accent, false: colors.line }}
                    />
                  </View>
                </Card>
              ),
              details: () => (
                <Card>
                  {field('name', s.name, { maxLength: 100 })}
                  {field('addressLine', place.address, { maxLength: 200 })}
                  {field('city', s.city, { maxLength: 100 })}
                  {form.country === 'US' && (
                    <StateField
                      draft={draft}
                      t={t}
                      locale={locale}
                      disabled={busy}
                      problem={fieldProblem === 'state' ? problems.state : null}
                      onChosen={() =>
                        setFieldProblem((current) => (current === 'state' ? null : current))
                      }
                    />
                  )}
                  {field('postalCode', place.postalCode, {
                    maxLength: 12,
                  })}
                  {field('phone', s.phone, {
                    maxLength: 20,
                    keyboardType: 'phone-pad',
                    hint: s.phoneHint,
                  })}
                  {field('email', t.clientCard.email, { keyboardType: 'email-address' })}
                  <FormGroup style={styles.field}>
                    <Text style={styles.label}>{s.description}</Text>
                    <SalonDraftInput
                      draft={draft}
                      field="description"
                      accessibilityLabel={s.description}
                      maxLength={1000}
                      multiline
                      numberOfLines={4}
                      style={[styles.input, styles.multiline]}
                    />
                    <Text style={styles.small}>{s.descriptionHint}</Text>
                  </FormGroup>
                  {location && (location.latitude === null || location.longitude === null) ? (
                    <Text role="note" style={styles.note}>
                      {s.notOnMap}
                    </Text>
                  ) : null}
                  <SalonPlace
                    draft={draft}
                    locale={locale}
                    onFound={() =>
                      setFieldProblem((current) => (current === 'coordinates' ? null : current))
                    }
                  />
                  {field('coordinates', s.map, {
                    maxLength: 60,
                    keyboardType: 'numbers-and-punctuation',
                    hint: s.mapHint,
                    placeholder: inUsa() ? '30.26720, -97.74310' : '52.23251, 20.95634',
                  })}
                </Card>
              ),
              country: () => (
                <Card>
                  <Text style={styles.section}>{s.country}</Text>
                  <ChoiceList
                    t={t}
                    label={t.salonCountry.location}
                    invalid={invalidCountry || countryError === 'locked'}
                    hint={t.salonCountry.hint}
                    value={form.country}
                    disabled={busy || loading || !countries.length}
                    options={options}
                    onChange={(country) => {
                      const choice = countries.find((c) => c.country === country);
                      if (!choice) return;
                      if (country !== form.country) {
                        draft.change(
                          'timezone',
                          country === location?.country ? location.timezone : choice.timezone,
                        );
                      }
                      draft.change('country', country);
                      draft.change(
                        'currency',
                        country === location?.country ? location.currency : choice.currency,
                      );
                      setCountryError(null);
                      setLegalLoss(null);
                    }}
                  />
                  {countryNotice}
                  {invalidCountry && <ErrorText>! {t.salonCountry.invalid}</ErrorText>}
                  {countryError === 'locked' && location && (
                    <ErrorText>
                      ! {fill(t.salonCountry.currencyLocked, { currency: location.currency })}
                    </ErrorText>
                  )}
                  {legalLoss === 'country' && (
                    <ErrorText>! {t.settings.legal.keepCountry}</ErrorText>
                  )}
                  <ChoiceList
                    t={t}
                    label={t.salonCountry.zone}
                    hint={s.timeZoneHint}
                    value={form.timezone}
                    options={zones}
                    onChange={(timezone) => draft.change('timezone', timezone)}
                  />
                  <Text
                    style={{ color: colors.text }}
                    accessibilityLabel={s.currency + ': ' + form.currency}
                  >
                    {s.currency} · {currencyName(form.currency, locale)}
                  </Text>
                  <Text style={styles.small}>{s.currencyHint}</Text>
                  {form.timezone !== location?.timezone && (
                    <Text style={{ color: colors.text }}>
                      {s.phone + ' · +' + dialForTimeZone(form.timezone)}
                    </Text>
                  )}
                </Card>
              ),
              rules: () => (
                <BookingRulesSection
                  draft={draft}
                  t={t}
                  locale={locale}
                  problems={
                    fieldProblem === 'lead' ||
                    fieldProblem === 'horizon' ||
                    fieldProblem === 'deadline'
                      ? { [fieldProblem]: problems[fieldProblem] }
                      : {}
                  }
                />
              ),
              handy: () => <HandyTimesSection draft={draft} locale={locale} />,
              questions: () => (
                <BookingQuestionsSection
                  draft={draft}
                  api={api}
                  t={t}
                  busy={busy}
                  validate={validateMenu}
                  errors={drinkErrors}
                  inlineError={inlineError}
                />
              ),
              // Shown by their own screens above, as soon as the salon is read.
              languages: () => null,
              legal: () => null,
            }[selected.key]()
          ) : (
            <Card>
              {menu.map((item) => (
                <Pressable
                  accessibilityLabel={item.title}
                  accessibilityHint={item.hint}
                  key={item.key}
                  accessibilityRole="button"
                  onPress={() => {
                    setError('');
                    setInfo('');
                    setSection(item.key);
                  }}
                  style={styles.settingsRow}
                >
                  <Text aria-hidden style={styles.settingsIcon}>
                    {item.icon}
                  </Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.value}>{item.title}</Text>
                    <Text style={styles.small}>{item.hint}</Text>
                  </View>
                  <Text aria-hidden style={styles.small}>
                    ›
                  </Text>
                </Pressable>
              ))}
            </Card>
          )
        ) : loadError ? (
          <>
            <ErrorText>{inlineError(loadError)}</ErrorText>
            <Button label={t.day.refresh} onPress={() => void load()} />
            <Button kind="secondary" label={s.photos} onPress={() => setSection('photos')} />
          </>
        ) : (
          <Text style={styles.muted}>{t.loading}</Text>
        )}
      </ScrollView>
      {changedHere ? (
        <SaveBar
          label={s.save}
          busy={busy}
          error={error && showErrorBySave ? inlineError(error) : undefined}
          onSave={save}
        />
      ) : null}
      {check.sheet}
    </View>
  );
}

/**
 * Task 323: the chosen value with "Zmień"; open, a search field and the list to tap one in.
 * Long lists (50 countries) stay short on a phone this way.
 */
export function ChoiceList<T extends string>(props: {
  t: Dictionary;
  label: string;
  hint: string;
  value: T;
  disabled?: boolean;
  invalid?: boolean;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const s = props.t.salon;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const chosen = props.options.find((o) => o.value === props.value)?.label ?? props.value;
  const shown = useMemo(
    () => (open ? matching(props.options, typed) : []),
    [open, props.options, typed],
  );
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <View
        aria-invalid={props.invalid}
        style={[styles.switchRow, props.invalid && { borderWidth: 1, borderColor: colors.danger }]}
      >
        <Text style={[styles.value, { flex: 1 }]} accessibilityLabel={`${props.label}: ${chosen}`}>
          {chosen}
        </Text>
        <Button
          kind="link"
          label={s.choiceChange}
          disabled={props.disabled}
          expanded={open}
          a11yLabel={`${s.choiceChange}: ${props.label}`}
          onPress={() => {
            setOpen(true);
            setTyped('');
          }}
        />
      </View>
      {open ? (
        <Modal visible accessibilityLabel={props.label} onRequestClose={() => setOpen(false)}>
          <SafeAreaProvider>
            <SafeAreaView style={styles.picker}>
              <Heading>{props.label}</Heading>
              <Button
                kind="link"
                label={s.choiceClose}
                a11yLabel={`${s.choiceClose}: ${props.label}`}
                onPress={() => setOpen(false)}
              />
              <TextInput
                accessibilityLabel={fill(s.choiceSearch, { what: props.label })}
                placeholder={s.choiceSearchPlaceholder}
                placeholderTextColor={colors.placeholder}
                value={typed}
                onChangeText={setTyped}
                style={styles.input}
              />
              <FlatList
                data={shown}
                keyExtractor={(option) => option.value}
                accessibilityRole="radiogroup"
                accessibilityLabel={props.label}
                ItemSeparatorComponent={choiceGaps.row}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={<Text style={styles.small}>{s.choiceNone}</Text>}
                renderItem={({ item: option }) => {
                  const on = option.value === props.value;
                  return (
                    <Pressable
                      key={option.value}
                      accessibilityRole="radio"
                      accessibilityLabel={option.label}
                      accessibilityState={{ checked: on }}
                      aria-checked={on}
                      onPress={() => {
                        props.onChange(option.value);
                        setOpen(false);
                        setTyped('');
                      }}
                      style={[styles.option, on && styles.optionOn]}
                    >
                      <Text style={[styles.chipText, on && { fontWeight: '700' }]}>
                        {on ? '✓ ' : ''}
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                }}
              />
            </SafeAreaView>
          </SafeAreaProvider>
        </Modal>
      ) : null}
      <Text style={styles.small}>{props.hint}</Text>
    </View>
  );
}

/** The state of a salon in the USA. It also suggests the time zone, which can still be changed. */
function StateField(props: {
  draft: SalonDraft;
  t: Dictionary;
  locale: Locale;
  disabled: boolean;
  problem: string | null;
  onChosen: () => void;
}) {
  const { draft, problem } = props;
  const words = stateWords[props.locale];
  const state = useSalonValue(draft, () => draft.values.state);
  return (
    <>
      <ChoiceList
        t={props.t}
        label={words.state}
        invalid={!!problem}
        hint={words.hint}
        value={state}
        disabled={props.disabled}
        options={US_STATE_OPTIONS}
        onChange={(next) => {
          draft.change('state', next);
          const zone = usState(next)?.timeZone;
          if (zone) draft.change('timezone', zone);
          props.onChosen();
        }}
      />
      {problem && <ErrorText>! {problem}</ErrorText>}
    </>
  );
}

const choiceGaps = listGap(2);

const styles = themedStyles(() => ({
  invalid: { borderColor: colors.danger },
  measure: { position: 'absolute', opacity: 0, fontSize: 16 },
  photoTabs: {
    flexDirection: 'row',
    backgroundColor: colors.soft,
    borderRadius: 14,
    padding: 4,
  },
  photoTab: {
    flex: 1,
    minHeight: 44,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  photoTabOn: { backgroundColor: colors.card },
  settingsRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  settingsIcon: { color: colors.ink, fontSize: 19, width: 24, textAlign: 'center' },
  screen: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  switchRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  field: { gap: 4, marginBottom: 10 },
  label: { fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  value: { fontSize: 16, color: colors.ink, fontWeight: '600' },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  info: { color: colors.ink, fontSize: 15 },
  input: {
    minHeight: 44,
    minWidth: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  wrappedInput: {
    textAlignVertical: 'top',
    ...Platform.select({ web: { fieldSizing: 'content' } }),
  },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  photoBox: { width: 140, gap: 4 },
  legal: { minHeight: 180, maxHeight: 360, textAlignVertical: 'top', fontSize: 14 },
  note: {
    color: colors.ink,
    fontSize: 14,
    backgroundColor: colors.soft,
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  section: { fontSize: 16, color: colors.ink, fontWeight: '700', marginBottom: 10 },
  chip: {
    maxWidth: '100%',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 15, color: colors.ink },
  picker: { flex: 1, gap: 8, padding: 20, backgroundColor: colors.background },
  option: { paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10 },
  optionOn: { backgroundColor: colors.soft },
}));
