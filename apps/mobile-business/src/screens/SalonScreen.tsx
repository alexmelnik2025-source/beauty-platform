import { OfflineError } from '../network';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { FormGroup, FormScrollView as ScrollView } from '../FormScrollView';
import { checkedPhotoType, Thumbnail } from './ProfilePhotos';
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
  BackHandler,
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
} from '../api';
import { allProfileSteps } from '../locales/salonProfileSteps';
import { photosLeft, uploadErrorText } from '../salonPhotos';
import { dialForTimeZone } from '../phone';
import { normalizePostalCode } from '../newSalon';
import { SalonCurrencyContext, useSalonCountries } from '../useSalonCountries';
import { currencyName, matching, salonTimeZones } from '../country';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import {
  LEGAL_KEYS,
  placeholders,
  SLOT_STEPS,
  salonChanges,
  saveProblem,
  type LegalKey,
  type SalonProblem,
} from '../salon';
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
import { SPOKEN, toggleLanguage } from '../profile';
import { DrinkMenuEditor } from './DrinkMenuEditor';
import { DRINK_ICON, MOOD_ICON } from '../wishes';
import type { SalonChoice } from './SalonsScreen';
import { WhoSettlesSection } from './WhoSettlesSection';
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
  type StoredSalonEdits,
} from './SalonDraft';
import { SalonPlace } from './SalonPlace';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { locationCache } from './MessagesScreen';
import { SafeAreaView, SafeAreaProvider } from 'react-native-safe-area-context';

type SettingsSection =
  | 'accounting'
  | 'online'
  | 'details'
  | 'languages'
  | 'country'
  | 'rules'
  | 'questions'
  | 'legal'
  | 'photos';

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
          style={styles.measure}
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
 * Task 319: "Zasady rezerwacji" — the lead time, how far ahead, the change deadline, the step.
 * Task 320: "Pytania przy rezerwacji" — mood, a drink (and which ones the salon has), a note.
 * Task 321: "Miejsce na mapie katalogu" — the coordinates as Google Maps gives them.
 * Task 322: "Języki w salonie" — the languages shown on the booking page.
 * Task 323: "Kraj i strefa czasowa" and "Waluta cen" — chosen from the cabinet's lists.
 * Task 324: "Regulamin i prywatność" — the two texts, with the server's template to start from.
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
  const [section, setSection] = useState<SettingsSection | 'vat' | null>(
    props.initialSection ?? null,
  );
  const [fieldProblem, setFieldProblem] = useState<FieldProblem | null>(null);
  const invalidInput = useRef<ComponentRef<typeof TextInput>>(null);
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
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
  /** Task 324: the text whose template waits for "replace?"; a template was put in (not saved). */
  const [replacing, setReplacing] = useState<LegalKey | null>(null);
  const [missingLegal, setMissingLegal] = useState<LegalKey[]>([]);
  const [templated, setTemplated] = useState(false);
  /** Task 325: the salon's photos (null while loading) and the one waiting for "remove?". */
  const [photos, setPhotos] = useState<SalonPhoto[] | null>(null);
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
  const [countryError, setCountryError] = useState(false);
  const invalidCountry =
    countryError ||
    (!!form &&
      !!location &&
      countries.length > 0 &&
      (form.country !== location.country || form.currency !== location.currency) &&
      !countries.some((c) => c.country === form.country && c.currency === form.currency));
  const countryNotice = !loading && !countries.length && (
    <>
      <ErrorText>{failed ? t.error.network : t.salonCountry.unavailable}</ErrorText>
      <Button label={failed ? t.retry : t.day.refresh} onPress={reload} />
    </>
  );
  const dirty = useSalonValue(draft, () => draft?.dirty ?? false);
  // Text inputs subscribe separately. The only other editable control in a
  // section with text fields is the booking time step.
  useSalonValue(draft, () => {
    if (section === 'details' || section === 'legal') return null;
    if (section === 'rules') return draft?.values.slotStepMinutes;
    return draft?.values;
  });
  const templateRequests = useRef(new Map<LegalKey, object>());
  useEffect(() => {
    const pending = templateRequests.current;
    return () => pending.clear();
  }, [section, draft]);

  const dictionary = useRef(t);
  dictionary.current = t;
  const load = useCallback(async () => {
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
        setError(errorText(e, dictionary.current) || dictionary.current.error.network);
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

  const showErrorBySave = dirty && section === 'details';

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

  const goBack = useCallback(() => {
    if (busy || photoWrite.current) return;
    if (section) {
      setSection(null);
      setError('');
      setInfo('');
    } else {
      leaveProfile(onBack);
    }
  }, [section, busy, leaveProfile, onBack]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack();
      return true;
    });
    return () => sub.remove();
  }, [goBack]);

  useEffect(() => {
    if (fieldProblem) invalidInput.current?.focus();
  }, [fieldProblem, section]);

  function discard() {
    uncertain.current = null;
    uncertainDrinks.current.clear();
    setDrinkErrors({});
    if (!location) return;
    setCountryError(false);
    setDraft(new SalonDraft(settingsForm(location)));
    setError('');
    setInfo('');
    setFieldProblem(null);
    setMissingLegal([]);
    setReplacing(null);
    setTemplated(false);
  }

  const problems: Record<FieldProblem, string> = {
    name: s.badName,
    address: s.badAddress,
    city: s.badCity,
    postalCode: s.badPostalCode,
    phone: s.badPhone,
    email: t.clientCard.badEmail,
    lead: s.badLead,
    horizon: s.badHorizon,
    deadline: s.badDeadline,
    coordinates: s.badCoordinates,
    legalTooLong: s.legalTooLong,
  };

  /** Task 324: the template replaces the text (asked first when something is written). */
  async function insertTemplate(key: LegalKey, confirmed = false) {
    if (!draft || templateRequests.current.has(key)) return;
    const original = draft.values[key];
    if (original.trim() && !confirmed) {
      setReplacing(key);
      return;
    }
    const signal = lifetime.current!.signal;
    const request = {};
    templateRequests.current.set(key, request);
    const current = () => !signal.aborted && templateRequests.current.get(key) === request;
    setReplacing(null);
    setError('');
    try {
      const templates = await api.legalTemplates(salon.orgId, salon.locationId);
      if (!current() || draft.values[key] !== original) return;
      draft.change(key, templates[key]);
      setMissingLegal((keys) => keys.filter((field) => field !== key));
      setTemplated(true);
    } catch (e) {
      if (current()) setError(errorText(e, t) || t.error.network);
    } finally {
      if (current()) templateRequests.current.delete(key);
    }
  }

  async function save() {
    if (!location || !draft || saving.current) return;
    const form = draft.values;
    setError('');
    setInfo('');
    setFieldProblem(null);
    setMissingLegal([]);
    setValidateMenu(true);
    setDrinkErrors({});
    if (form.drinkMenu.some((row) => !row.name.trim())) {
      setSection('questions');
      return;
    }
    const market = countries.find((c) => c.country === form.country);
    const changedCountry = form.country !== location.country || form.currency !== location.currency;
    if (changedCountry && (!market || market.currency !== form.currency)) {
      setSection('country');
      return;
    }
    // A country change can invalidate even an untouched postal code.
    const postalCode = changedCountry
      ? normalizePostalCode(form.postalCode, market?.postalCodePattern)
      : form.postalCode;
    if (postalCode === null) {
      setSection('details');
      setFieldProblem('postalCode');
      return;
    }
    const checked = salonChanges(location, { ...form, postalCode }, market?.postalCodePattern);
    if ('problem' in checked) {
      if (checked.problem === 'legalTooLong') setSection('legal');
      else if (['lead', 'horizon', 'deadline'].includes(checked.problem)) setSection('rules');
      else setSection('details');
      if (checked.problem === 'legalTooLong') setError(problems.legalTooLong);
      else setFieldProblem(checked.problem);
      return;
    }
    const email =
      form.email === (location.email ?? '')
        ? location.email
        : form.email.trim().toLowerCase() || null;
    const contact = email ? parseContact(email) : null;
    if (email !== location.email && email && (!contact || !('email' in contact))) {
      setSection('details');
      setFieldProblem('email');
      return;
    }
    const changes = email === location.email ? checked.changes : { ...checked.changes, email };
    const hasPhotoEdits = form.drinkMenu.some((row) => row.photo !== undefined);
    if (!hasPhotoEdits && Object.keys(changes).length === 0) {
      setDraft(new SalonDraft(settingsForm(location)));
      setTemplated(false);
      setInfo(s.nothing);
      return;
    }
    if (draft.hasConflict && error !== s.changedMeanwhile) {
      setError(s.changedMeanwhile);
      return;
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
        if (signal.aborted) return;
        const version = locations.find((item) => item.id === salon.locationId)?.version;
        if (version !== location.version) {
          saved = await api.location(salon.orgId, salon.locationId, signal);
          checkLocation(saved, salon);
          if (signal.aborted) return;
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
            if (saved.currency !== location.currency) updateCurrency?.(saved.id, saved.currency);
            if (!confirmed) setError(s.changedMeanwhile);
            return;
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
          if (signal.aborted) return;
          if (cause instanceof OfflineError || cause instanceof TypeError)
            uncertain.current = { changes, submitted: form };
          if (!(cause instanceof ApiError && cause.status === 409)) throw cause;
          locationCache.clear(salon);
          saved = await api.location(salon.orgId, salon.locationId, signal);
          checkLocation(saved, salon);
          if (signal.aborted) return;
          if (!matchesSettings(saved, changes)) {
            setLocation(saved);
            setDraft(draft.afterConflict(saved));
            setError(s.changedMeanwhile);
            return;
          }
        }
      }
      if (signal.aborted) return;
      const pendingById = drinkPhotos(form.drinkMenu, saved.drinkMenu ?? []);
      if (!pendingById) {
        setLocation(saved);
        setDraft(draft.afterConflict(saved));
        setError(s.changedMeanwhile);
        return;
      }
      // Drink PUT replaces the photo and gives it a new URL. Check only
      // interrupted files still selected for the same drink, before replay.
      const interrupted = [...uncertainDrinks.current].filter(
        ([id, photo]) => pendingById.get(id) === photo,
      );
      if (interrupted.length && saved.drinkMenu) {
        const fresh = await api.location(salon.orgId, salon.locationId, signal);
        if (signal.aborted) return;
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
      if (signal.aborted) return;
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
        setSection('questions');
      }
      setDraft(next);
      setTemplated(false);
      if (!Object.keys(failed).length) setInfo(s.saved);
      if (saved.currency !== location.currency) updateCurrency?.(saved.id, saved.currency);
      if (saved.name !== location.name) onRenamed(saved.name);
    } catch (e) {
      locationCache.clear(salon);
      if (signal.aborted) return;
      const problem = saveProblem(e);
      if (
        e instanceof ApiError &&
        e.details.some((d) => d.path === 'country' || d.path === 'currency')
      ) {
        setSection('country');
        setCountryError(true);
        reload();
      } else if (problem === 'legalTexts') {
        setSection('legal');
        const missing = LEGAL_KEYS.filter((key) => !draft.values[key].trim());
        if (missing.length) setMissingLegal(missing);
        else setError(s.legalTexts);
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
          setSection(['lead', 'horizon', 'deadline'].includes(field) ? 'rules' : 'details');
          setFieldProblem(field);
        } else if (changes.drinkMenu?.length && e instanceof ApiError) {
          const index = Number(e.details[0]?.path.match(/drinkMenu\.(\d+)/)?.[1]) || 0;
          setDrinkErrors({
            [form.drinkMenu[index]?.key ?? form.drinkMenu[0]!.key]:
              errorText(e, t) || t.error.network,
          });
          setSection('questions');
        } else setError(errorText(e, t) || t.error.network);
      }
    } finally {
      saving.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  const field = (
    key:
      | 'name'
      | 'addressLine'
      | 'city'
      | 'postalCode'
      | 'phone'
      | 'email'
      | 'minLeadMinutes'
      | 'bookingHorizonDays'
      | 'clientCancelDeadlineMinutes'
      | 'coordinates',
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

  /** Task 320: one question on the last booking step, switched on or off. */
  const question = (key: 'askMood' | 'askDrink' | 'askNote', text: string, label: string) =>
    form && draft ? (
      <View style={[styles.switchRow, { marginTop: 10 }]}>
        <Text aria-hidden style={[styles.value, { flex: 1, fontWeight: '400' }]}>
          {text}
        </Text>
        <Switch
          style={switchTouchTarget}
          accessibilityLabel={label}
          value={form[key]}
          onValueChange={(on) => draft.change(key, on)}
          trackColor={{ true: colors.accent, false: colors.line }}
        />
      </View>
    ) : null;

  const languages = staffLanguageCodes(form?.languages ?? [], locale);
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
    { key: 'languages', icon: '◎', title: s.languages, hint: s.languagesHint },
    { key: 'country', icon: '◷', title: s.country, hint: s.timeZoneHint },
    { key: 'rules', icon: '▦', title: s.rules, hint: s.stepHint },
    { key: 'questions', icon: '?', title: s.questions, hint: s.questionsHint },
    { key: 'legal', icon: '§', title: s.legal, hint: s.legalHint },
    { key: 'photos', icon: '▧', title: s.photos, hint: s.photosHint },
  ];
  const vat = {
    key: 'vat' as const,
    icon: '%',
    title: dayNetWords[locale].settings,
    hint: dayNetWords[locale].settingsHint,
  };
  const menu = sections.flatMap((item) =>
    item.key === 'accounting' && salon.role === 'owner' ? [item, vat] : [item],
  );
  const stepKeys = Object.keys(steps ?? {}) as (keyof SalonProfileSteps)[];
  const nextStep = stepKeys.find((key) => !steps?.[key]);
  const selected = sections.find((item) => item.key === section);
  const zones = useMemo(
    () =>
      section === 'country'
        ? salonTimeZones(locale, location?.timezone).map((z) => ({
            value: z.timeZone,
            label: z.label,
          }))
        : [],
    [section, locale, location?.timezone],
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
          <Heading>{selected.title}</Heading>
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
                  : key === 'hours' || key === 'portraits' || key === 'portfolio'
                    ? profileLink(props.openTeam)
                    : () => setSection(key === 'cover' || key === 'salon' ? 'photos' : 'details');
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
        {draft && form ? (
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
                      onValueChange={(onlineBookingEnabled) => {
                        draft.change('onlineBookingEnabled', onlineBookingEnabled);
                        if (!onlineBookingEnabled) setMissingLegal([]);
                      }}
                      trackColor={{ true: colors.accent, false: colors.line }}
                    />
                  </View>
                </Card>
              ),
              details: () => (
                <Card>
                  {field('name', s.name, { maxLength: 100 })}
                  {field('addressLine', s.address, { maxLength: 200 })}
                  {field('city', s.city, { maxLength: 100 })}
                  {field('postalCode', s.postalCode, {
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
                    placeholder: '52.23251, 20.95634',
                  })}
                </Card>
              ),
              languages: () => (
                <Card>
                  <Text style={styles.section}>{s.languages}</Text>
                  <Text style={styles.small}>{s.languagesHint}</Text>
                  <View style={[styles.row, { marginTop: 10 }]}>
                    {SPOKEN.map((l) => {
                      const on = form.languages.includes(l.code);
                      return (
                        <Pressable
                          key={l.code}
                          accessibilityRole="checkbox"
                          accessibilityLabel={l.name}
                          accessibilityState={{ checked: on }}
                          aria-checked={on}
                          onPress={() =>
                            draft.change('languages', toggleLanguage(form.languages, l.code))
                          }
                          style={[styles.chip, on && styles.chipOn]}
                        >
                          <Text style={[styles.chipText, on && { color: colors.card }]}>
                            {l.flag} {l.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </Card>
              ),
              country: () => (
                <Card>
                  <Text style={styles.section}>{s.country}</Text>
                  <ChoiceList
                    t={t}
                    label={t.salonCountry.location}
                    invalid={invalidCountry}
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
                      setCountryError(false);
                    }}
                  />
                  {countryNotice}
                  {invalidCountry && <ErrorText>! {t.salonCountry.invalid}</ErrorText>}
                  <ChoiceList
                    t={t}
                    label={t.salonCountry.zone}
                    hint={s.timeZoneHint}
                    value={form.timezone}
                    options={zones}
                    onChange={(timezone) => draft.change('timezone', timezone)}
                  />
                  <Text accessibilityLabel={s.currency + ': ' + form.currency}>
                    {s.currency} · {currencyName(form.currency, locale)}
                  </Text>
                  <Text style={styles.small}>{s.currencyHint}</Text>
                  {form.timezone !== location?.timezone && (
                    <Text>{s.phone + ' · +' + dialForTimeZone(form.timezone)}</Text>
                  )}
                </Card>
              ),
              rules: () => (
                <Card>
                  <Text style={styles.section}>{s.rules}</Text>
                  {field('minLeadMinutes', s.lead, {
                    maxLength: 5,
                    keyboardType: 'number-pad',
                    hint: s.leadHint,
                  })}
                  {field('bookingHorizonDays', s.horizon, {
                    maxLength: 3,
                    keyboardType: 'number-pad',
                  })}
                  {field('clientCancelDeadlineMinutes', s.deadline, {
                    maxLength: 5,
                    keyboardType: 'number-pad',
                    hint: s.deadlineHint,
                  })}
                  <View style={styles.field}>
                    <Text style={styles.label}>{s.step}</Text>
                    <View role="group" accessibilityLabel={s.step} style={styles.row}>
                      {SLOT_STEPS.map((minutes) => (
                        <Chip
                          key={minutes}
                          label={fill(s.stepMinutes, { n: String(minutes) })}
                          on={form.slotStepMinutes === minutes}
                          onPress={() => draft.change('slotStepMinutes', minutes)}
                        />
                      ))}
                    </View>
                    <Text style={styles.small}>{s.stepHint}</Text>
                  </View>
                </Card>
              ),
              questions: () => (
                <Card>
                  <Text style={styles.section}>{s.questions}</Text>
                  <Text style={styles.small}>{s.questionsHint}</Text>
                  {question(
                    'askMood',
                    `${MOOD_ICON.chat} ${MOOD_ICON.quiet} ${MOOD_ICON.relax} ${s.askMood}`,
                    s.askMood,
                  )}
                  {question('askDrink', `${DRINK_ICON.coffee} ${s.askDrink}`, s.askDrink)}
                  {form.askDrink ||
                  Object.keys(drinkErrors).length > 0 ||
                  (validateMenu && form.drinkMenu.some((row) => !row.name.trim())) ? (
                    <DrinkMenuEditor
                      draft={draft}
                      api={api}
                      t={t}
                      busy={busy}
                      validate={validateMenu}
                      errors={drinkErrors}
                      inlineError={inlineError}
                    />
                  ) : null}
                  {question('askNote', `✍️ ${s.askNote}`, s.askNote)}
                </Card>
              ),
              legal: () => (
                <Card>
                  <Text style={styles.section}>{s.legal}</Text>
                  <Text style={styles.small}>{s.legalHint}</Text>
                  {missingLegal.length === LEGAL_KEYS.length && (
                    <Text role="note" style={styles.note}>
                      {s.legalTexts}
                    </Text>
                  )}
                  {LEGAL_KEYS.map((key) => {
                    const required = missingLegal.includes(key);
                    const label = key === 'bookingTerms' ? s.terms : s.privacy;
                    return (
                      <View key={key} style={[styles.field, { marginTop: 10 }]}>
                        <Text style={styles.label}>{label}</Text>
                        <FormGroup>
                          <SalonDraftInput
                            draft={draft}
                            field={key}
                            accessibilityLabel={label}
                            aria-invalid={required}
                            aria-describedby={required ? `salon-error-${key}` : undefined}
                            accessibilityHint={required ? s.legalRequired : undefined}
                            onEdited={() => {
                              if (replacing === key) setReplacing(null);
                              if (required && draft.values[key].trim()) {
                                setMissingLegal((keys) => keys.filter((field) => field !== key));
                              }
                            }}
                            maxLength={50000}
                            multiline
                            numberOfLines={8}
                            style={[styles.input, styles.legal, required && styles.invalid]}
                          />
                          {required && (
                            <View nativeID={`salon-error-${key}`}>
                              <ErrorText>{`! ${s.legalRequired}`}</ErrorText>
                            </View>
                          )}
                        </FormGroup>
                        {replacing === key ? (
                          <View style={styles.row}>
                            <Text style={[styles.small, { flexBasis: '100%' }]}>
                              {s.replaceAsk}
                            </Text>
                            <Button
                              kind="secondary"
                              label={s.replaceYes}
                              onPress={() => void insertTemplate(key, true)}
                            />
                            <Button
                              kind="link"
                              label={s.replaceNo}
                              onPress={() => setReplacing(null)}
                            />
                          </View>
                        ) : (
                          <View style={styles.row}>
                            <Button
                              kind="link"
                              label={s.useTemplate}
                              a11yLabel={`${s.useTemplate}: ${label}`}
                              onPress={() => void insertTemplate(key)}
                            />
                          </View>
                        )}
                      </View>
                    );
                  })}
                  <Text style={styles.small}>{s.markdownHint}</Text>
                  {templated ? (
                    <Text role="note" style={[styles.note, { marginTop: 10 }]}>
                      {s.templateNote}
                    </Text>
                  ) : null}
                  <LegalPlaceholders draft={draft} t={t} />
                </Card>
              ),
              photos: () => (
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
                            <Text>{t.salonProfile.cover}</Text>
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
                              <Button
                                kind="link"
                                label={s.replaceNo}
                                onPress={() => setRemoving(null)}
                              />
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
              ),
            }[selected.key]()
          ) : (
            <Card>
              {menu.map((item) => (
                <Pressable
                  accessibilityLabel={item.title}
                  accessibilityHint={
                    item.key === 'details' && languages
                      ? item.hint + ' · ' + languages.label
                      : item.hint
                  }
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
                    {item.key === 'details' && languages && (
                      <Text accessibilityLabel={languages.label} style={styles.small}>
                        {languages.text}
                      </Text>
                    )}
                  </View>
                  <Text aria-hidden style={styles.small}>
                    ›
                  </Text>
                </Pressable>
              ))}
            </Card>
          )
        ) : error ? (
          <Button
            label={t.day.refresh}
            onPress={() => {
              setError('');
              void load();
            }}
          />
        ) : (
          <Text style={styles.muted}>{t.loading}</Text>
        )}
      </ScrollView>
      {dirty ? (
        <View style={styles.saveBar}>
          {error && showErrorBySave ? <ErrorText>{inlineError(error)}</ErrorText> : null}
          <View style={styles.saveActions}>
            <Text accessibilityLiveRegion="polite" style={styles.value}>
              {t.navigation.unsaved}
            </Text>
            <View style={[styles.row, { maxWidth: '100%' }]}>
              <Button
                compact
                kind="secondary"
                label={t.navigation.discard}
                disabled={busy}
                onPress={discard}
              />
              <Button compact label={s.save} busy={busy} onPress={() => void save()} />
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function LegalPlaceholders({ draft, t }: { draft: SalonDraft; t: Dictionary }) {
  const missing = useSalonValue(draft, () =>
    placeholders(draft.values.bookingTerms, draft.values.privacyPolicy).join(', '),
  );
  return missing ? (
    <Text role="status" style={[styles.note, { marginTop: 10 }]}>
      {fill(t.salon.missing, { list: missing })}
    </Text>
  ) : null;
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
                contentContainerStyle={{ gap: 2 }}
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

function Chip(props: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      aria-pressed={props.on}
      accessibilityState={{ selected: props.on }}
      onPress={props.onPress}
      style={[styles.chip, props.on && styles.chipOn]}
    >
      <Text style={[styles.chipText, props.on && { color: colors.card }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  invalid: { borderColor: colors.danger },
  measure: { position: 'absolute', opacity: 0, fontSize: 16 },
  settingsRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  settingsIcon: { color: colors.ink, fontSize: 19, width: 24, textAlign: 'center' },
  saveBar: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    padding: 8,
    gap: 6,
  },
  saveActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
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
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 15, color: colors.ink },
  picker: { flex: 1, gap: 8, padding: 20, backgroundColor: colors.background },
  option: { paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10 },
  optionOn: { backgroundColor: colors.soft },
});
