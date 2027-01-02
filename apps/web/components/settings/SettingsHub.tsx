'use client';
import { handySettings } from '@/lib/handy-times';
import { ProfileSteps } from '@/components/ProfileSteps';

import { DrinkMenuEditor, type DraftDrink } from '../wishes/DrinkMenuEditor';
import { DRINK_ICON, MOOD_ICON } from '@/components/wishes/wishes';
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useSession } from '@/components/Session';
import { SalonLanguages } from '@/components/Languages';
import { SalonPhotos } from '@/components/SalonPhotos';
import { CopyField, ShareBooking } from '@/components/ShareBooking';
import { ErrorBox, FieldError, RetryBox, Sheet, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { BRAND_COLORS, brandStyle } from '@/lib/brand';
import { formatCoordinates, parseCoordinates } from '@/lib/coordinates';
import { dialForTimeZone, normalizePhone } from '@/lib/phone';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { CountryField, StateField, useSalonCountries, zonesOf } from '@/components/SalonCountry';
import { comebackWords } from './comebackWords';
import { stateWords } from '@/components/stateWords';
import { clockText, salonTag } from '@/lib/us';

import type { LegalTemplates, Location, Organization } from '@/lib/types';
import {
  companyChanges,
  CompanyDetails,
  companyOf,
  companyProblem,
  LEGAL_KEYS,
  LegalSettings,
  type Company,
  type CompanyField,
  type LegalKey,
} from './LegalSettings';

type LocationSettings = Location & { reminderDaysBefore: number };

/** Task Q6: the sections of "Ustawienia", as a list; each opens its own card. */
const SECTIONS = ['booking', 'salon', 'wishes', 'rebook', 'share', 'legal'] as const;
type SectionKey = (typeof SECTIONS)[number];

/**
 * Task «Mój salon» (owner 28.11.2026): the cards are on two pages — «Rezerwacje online» (the link,
 * times and reminders, wishes and drinks, "Pora na kolejną wizytę", link and QR; "Ochrona przed
 * odwołaniami" is the tab next to it) and «Dane salonu» (address, photos, languages, terms). An address
 * with a card of the other page ("?s=booking" on «Dane salonu») still opens that card.
 */
export type SettingsHubKind = 'booking' | 'salon';
const HUB_SECTIONS: Record<SettingsHubKind, readonly SectionKey[]> = {
  booking: ['booking', 'wishes', 'rebook', 'share'],
  salon: ['salon', 'legal'],
};
const SECTION_ICON: Record<SectionKey, string> = {
  booking: '📅',
  salon: '🏠',
  wishes: '☕',
  rebook: '🔁',
  share: '🔗',
  legal: '📄',
};

/** The state to save: two letters in the USA, none anywhere else. */
const stateOf = (l: Pick<LocationSettings, 'country' | 'state'>) =>
  l.country === 'US' ? l.state || null : null;

/** The section in the address ("?s=legal"), so a reload or a link from "Pierwsze kroki" opens it. */
function sectionFromAddress(): SectionKey | null {
  const s = new URLSearchParams(window.location.search).get('s');
  return SECTIONS.find((key) => key === s) ?? null;
}

/**
 * Task 680 (owner's rule: errors at the field): the fields of "Ustawienia" that can show an error
 * under them, and the card each one is in — saving from another card opens it.
 */
const FIELD_SECTION = {
  name: 'salon',
  addressLine: 'salon',
  city: 'salon',
  state: 'salon',
  postalCode: 'salon',
  phone: 'salon',
  minLeadMinutes: 'booking',
  bookingHorizonDays: 'booking',
  clientCancelDeadlineMinutes: 'booking',
  reminderDaysBefore: 'rebook',
  reminderHoursBefore: 'rebook',
  rebookReminderDays: 'rebook',
  birthdayEnabled: 'rebook',
  birthdayDiscountPercent: 'rebook',
  birthdayValidityDays: 'rebook',
  birthdaySendDaysBefore: 'rebook',
  winbackEnabled: 'rebook',
  winbackDays: 'rebook',
  winbackText: 'rebook',
  comebackEnabled: 'rebook',
  comebackDays: 'rebook',
  marketingToHour: 'rebook',
} as const satisfies Record<string, SectionKey>;
type SettingsField = keyof typeof FIELD_SECTION;
const FIELDS = Object.keys(FIELD_SECTION) as SettingsField[];
/** The whole numbers each number field takes (as the server checks them). */
const NUMBER_RANGE: Partial<Record<SettingsField, [number, number]>> = {
  minLeadMinutes: [0, 10080],
  bookingHorizonDays: [1, 365],
  clientCancelDeadlineMinutes: [0, 10080],
  reminderDaysBefore: [1, 30],
  reminderHoursBefore: [1, 48],
  rebookReminderDays: [7, 365],
  birthdayDiscountPercent: [1, 100],
  birthdayValidityDays: [1, 365],
  winbackDays: [1, 365],
  comebackDays: [7, 365],
};

/** Which field the server's answer is about; null when it is about something else. */
function settingsFieldOf(err: unknown): SettingsField | null {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return null;
  if (!Array.isArray(err.details)) return null;
  const paths = (err.details as { path?: string }[]).map((d) => d.path);
  return FIELDS.find((f) => paths.includes(f)) ?? null;
}

/** Placeholders like {KRS} that the salon still has to replace, each once. */
function placeholders(...texts: (string | null)[]): string[] {
  return [...new Set(texts.join('\n').match(/\{[A-Z_]+\}/g) ?? [])];
}

/** A message as the client gets it; `times` are the links under "Pora wrócić". */
interface Preview {
  subject: string;
  text: string;
  times?: string[];
}

export function SettingsHub({ kind }: { kind: SettingsHubKind }) {
  const { t, locale } = useI18n();
  const handy = handySettings(locale);
  const w = comebackWords(locale);
  const hubSections = HUB_SECTIONS[kind];
  const first: SectionKey = hubSections[0] ?? 'booking';
  const hubTitle = kind === 'booking' ? t.nav.onlineBooking : t.nav.salonData;
  const session = useSession();
  const options = useSalonCountries();
  const [countryError, setCountryError] = useState<'invalid' | 'locked' | null>(null);
  const url = `/v1/organizations/${session.orgId}/locations/${session.location.id}`;
  const [menu, setMenu] = useState<DraftDrink[]>([]);
  const [loc, setLoc] = useState<LocationSettings | null>(null);
  const [form, setForm] = useState<LocationSettings | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<{ kind: string; text: string } | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const templateRequests = useRef<Record<LegalKey, number>>({ bookingTerms: 0, privacyPolicy: 0 });
  const [coordinates, setCoordinates] = useState('');
  const [templateNote, setTemplateNote] = useState(false);
  /**
   * Task 749 (owner's rule: errors where the action is): a template that could not be fetched is
   * said under its own "Wstaw szablon", not as a box at the top of the card.
   */
  const [templateError, setTemplateError] = useState<{ key: LegalKey; text: string } | null>(null);
  const [coordinatesError, setCoordinatesError] = useState('');
  const [problem, setProblem] = useState<{ field: SettingsField; text: string } | null>(null);
  // Owner 01.01.2027: the base texts of a Polish salon and the company details they are made from.
  const [base, setBase] = useState<LegalTemplates | null>(null);
  const [baseError, setBaseError] = useState('');
  const [savedCompany, setSavedCompany] = useState<Company | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  // The numbers of a company follow the country it is registered in, not the salon's.
  const [companyCountry, setCompanyCountry] = useState('PL');
  const [companyError, setCompanyError] = useState<CompanyField | null>(null);
  const [legalLoads, setLegalLoads] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  // null: the list of sections (on a computer the first card stays open next to it).
  const [section, setSection] = useState<SectionKey | null>(null);

  useEffect(() => {
    setSection(sectionFromAddress());
    const back = () => setSection(sectionFromAddress());
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);

  function openSection(key: SectionKey | null) {
    setSection(key);
    setMessage('');
    const params = new URLSearchParams(window.location.search);
    if (key) params.set('s', key);
    else params.delete('s');
    const query = params.toString();
    window.history.pushState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}`,
    );
    window.scrollTo(0, 0);
  }

  // The field with the error gets the cursor once its card is shown.
  useEffect(() => {
    if (!problem && !coordinatesError && !companyError) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problem, coordinatesError, companyError, section]);

  useEffect(() => {
    api<Location>(url)
      .then((l) => {
        const settings = {
          birthdayDiscountPercent: 10,
          birthdayValidityDays: 30,
          winbackDays: 60,
          comebackEnabled: false,
          comebackHabit: true,
          comebackDays: 35,
          marketingFromHour: 10,
          marketingToHour: 19,
          ...l,
          reminderDaysBefore: l.reminderDaysBefore ?? 3,
        };
        setMenu((settings.drinkMenu ?? []).map((d) => ({ ...d, key: d.id })));
        setLoc(settings);
        setForm(settings);
        setCoordinates(formatCoordinates(l.latitude, l.longitude));
      })
      .catch((err) => setError(errorText(t, err)));
  }, [url, t]);

  const baseTexts = loc?.country === 'PL';
  // Nothing ready is offered in the USA: the template is Polish law.
  const template = loc?.country !== 'US';
  const legalShown = !!loc && (section ?? first) === 'legal';
  const version = loc?.version;
  // Read again after every save: the base text follows the salon's rules and contacts.
  useEffect(() => {
    if (!legalShown) return;
    let alive = true;
    setBaseError('');
    Promise.all([
      baseTexts ? api<LegalTemplates>(`${url}/legal-templates`) : null,
      api<Organization>(`/v1/organizations/${session.orgId}`),
    ]).then(
      ([texts, org]) => {
        if (!alive) return;
        setBase(texts);
        setSavedCompany(companyOf(org));
        setCompanyCountry(org.country);
        // Details being typed stay.
        setCompany((current) => current ?? companyOf(org));
      },
      (err) => alive && setBaseError(errorText(t, err)),
    );
    return () => {
      alive = false;
    };
  }, [legalShown, baseTexts, url, version, legalLoads, session.orgId, t]);

  if (!form || !loc) return error ? <ErrorBox>{error}</ErrorBox> : <Spinner />;
  // Task 191: a salon without a place is only in the catalogue's list, not on its map.
  const loadedWithoutPlace = loc.latitude === null || loc.longitude === null;
  const link = `${window.location.origin}/${locale}/b/${loc.slug}`;
  // Owner 26.12.2026: never chosen (null) — a salon that already sends the gift keeps "on the
  // birthday"; one that switches it on for the first time is offered "7 days before".
  const birthdaySendDays = form.birthdaySendDaysBefore ?? (loc.birthdayEnabled ? 0 : 7);
  /** Editing a field takes its error away. */
  const clear = (key: keyof LocationSettings) => {
    if (problem?.field === key) setProblem(null);
  };
  const num = (key: keyof LocationSettings) => (e: { target: { value: string } }) => {
    // An emptied number field stays empty (NaN) and says so at "Zapisz", not 0.
    setForm({ ...form, [key]: e.target.value === '' ? Number.NaN : Number(e.target.value) });
    clear(key);
  };
  const text = (key: keyof LocationSettings) => (e: { target: { value: string } }) => {
    if (key === 'bookingTerms' || key === 'privacyPolicy') templateRequests.current[key]++;
    setForm({ ...form, [key]: e.target.value });
    clear(key);
  };
  const invalid = (field: SettingsField) => ({
    'aria-invalid': problem?.field === field || undefined,
    'aria-describedby': problem?.field === field ? `settings-${field}-error` : undefined,
  });
  const fieldError = (field: SettingsField) => (
    <FieldError
      id={`settings-${field}-error`}
      text={problem?.field === field ? problem.text : undefined}
    />
  );
  /** What is wrong with a field, said the same way before saving and after the server's answer. */
  function fieldText(field: SettingsField): string {
    const range = NUMBER_RANGE[field];
    if (range) return fill(t.guard.numberRange, { min: String(range[0]), max: String(range[1]) });
    if (
      field === 'winbackText' ||
      field === 'birthdayEnabled' ||
      field === 'birthdaySendDaysBefore' ||
      field === 'winbackEnabled'
    )
      return t.delivery.invalid;
    if (field === 'comebackEnabled') return w.choose;
    if (field === 'marketingToHour') return t.delivery.invalid;
    if (field === 'phone') return t.booking.phoneInvalid;
    if (field === 'postalCode' && form?.postalCode.trim()) return t.settings.postalCodeInvalid;
    if (field === 'state') return stateWords[locale].choose;
    return t.onboarding.fieldRequired;
  }
  /** The first field the server would refuse, checked here so the error is at the field at once. */
  function firstProblem(f: LocationSettings): SettingsField | null {
    for (const field of FIELDS) {
      if (
        ['reminderDaysBefore', 'reminderHoursBefore', 'rebookReminderDays'].includes(field) &&
        f[field] === 0
      )
        continue;
      if (
        field === 'birthdayEnabled' ||
        field === 'birthdaySendDaysBefore' ||
        field === 'winbackEnabled' ||
        field === 'winbackText'
      )
        continue;
      if (
        !f.birthdayEnabled &&
        (field === 'birthdayDiscountPercent' || field === 'birthdayValidityDays')
      )
        continue;
      if (!f.winbackEnabled && field === 'winbackDays') continue;
      if (field === 'comebackEnabled') {
        if (f.comebackEnabled && !f.comebackHabit && !f.comebackDays) return field;
        continue;
      }
      if (field === 'comebackDays' && (!f.comebackEnabled || f.comebackDays === 0)) continue;
      if (field === 'marketingToHour') {
        if (f.comebackEnabled && f.marketingFromHour! >= f.marketingToHour!) return field;
        continue;
      }
      // Only an American address has a state.
      if (field === 'state' && f.country !== 'US') continue;
      const range = NUMBER_RANGE[field];
      if (range) {
        const value = f[field] as number;
        if (!Number.isInteger(value) || value < range[0] || value > range[1]) return field;
      } else if (field === 'phone') {
        const phone = f.phone?.trim() ? normalizePhone(f.phone, dialForTimeZone(f.timezone)) : '';
        if (phone && !/^\+[1-9]\d{6,14}$/.test(phone)) return field;
      } else if (field === 'postalCode') {
        if (f.postalCode.trim().length < 3) return field;
      } else if (!String(f[field] ?? '').trim()) return field;
    }
    return null;
  }
  function showProblem(field: SettingsField) {
    setProblem({ field, text: fieldText(field) });
    if ((section ?? first) !== FIELD_SECTION[field]) openSection(FIELD_SECTION[field]);
  }

  const drinkMenuInput = menu.map(({ id, name }) => ({ id, name }));
  const menuChanged =
    JSON.stringify(drinkMenuInput) !==
    JSON.stringify((loc?.drinkMenu ?? []).map(({ id, name }) => ({ id, name })));

  /** The base text saved unchanged stays the base text, so it keeps following the rules. */
  const legalText = (key: LegalKey) => {
    const value = form?.[key] ?? '';
    return baseTexts && value === base?.[key] ? '' : value;
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form || !loc || busy) return;
    const point = parseCoordinates(coordinates);
    if (point === 'invalid') {
      // The error stays at its field (task Q6), so its card opens.
      setCoordinatesError(t.directory.coordinatesInvalid);
      if ((section ?? first) !== 'booking') openSection('booking');
      return;
    }
    setCoordinatesError('');
    const wrong = firstProblem(form);
    if (wrong) {
      showProblem(wrong);
      return;
    }
    if (menu.some((row) => !row.name.trim())) {
      setMenu(
        menu.map((row) => (row.name.trim() ? row : { ...row, error: t.onboarding.fieldRequired })),
      );
      setSection('wishes');
      return;
    }
    const details = company && savedCompany ? companyChanges(company, savedCompany) : null;
    const wrongDetail = details && companyProblem(company!, savedCompany!, companyCountry);
    if (wrongDetail) {
      setCompanyError(wrongDetail);
      if ((section ?? first) !== 'legal') openSection('legal');
      return;
    }
    setProblem(null);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      // First: online booking can be switched on once the base texts are complete.
      if (details) {
        const org = await api<Organization>(`/v1/organizations/${session.orgId}`, {
          method: 'PATCH',
          body: details,
        });
        setSavedCompany(companyOf(org));
        setCompany((current) => (current === company ? companyOf(org) : current));
      }
      const saved = await api<LocationSettings>(url, {
        method: 'PATCH',
        body: {
          version: loc.version,
          name: form.name,
          addressLine: form.addressLine,
          city: form.city,
          postalCode: form.postalCode,
          latitude: point?.latitude ?? null,
          longitude: point?.longitude ?? null,
          phone: form.phone ? normalizePhone(form.phone, dialForTimeZone(form.timezone)) : null,
          ...(form.country !== loc.country || form.currency !== loc.currency
            ? { country: form.country, currency: form.currency }
            : {}),
          ...(stateOf(form) !== stateOf(loc) ? { state: stateOf(form) } : {}),
          ...((form.brandColor ?? null) !== (loc.brandColor ?? null)
            ? { brandColor: form.brandColor }
            : {}),
          timezone: form.timezone,
          onlineBookingEnabled: form.onlineBookingEnabled,
          askMood: form.askMood,
          askDrink: form.askDrink,
          ...(menuChanged ? { drinkMenu: drinkMenuInput } : {}),
          askNote: form.askNote,
          minLeadMinutes: form.minLeadMinutes,
          bookingHorizonDays: form.bookingHorizonDays,
          clientCancelDeadlineMinutes: form.clientCancelDeadlineMinutes,
          reminderDaysBefore: form.reminderDaysBefore,
          reminderHoursBefore: form.reminderHoursBefore,
          waitlistHoldMinutes: form.waitlistHoldMinutes,
          rebookReminderDays: form.rebookReminderDays,
          rebookReminderText: form.rebookReminderText ?? '',
          birthdayEnabled: !!form.birthdayEnabled,
          ...(form.birthdayEnabled && {
            birthdayDiscountPercent: form.birthdayDiscountPercent,
            birthdayValidityDays: form.birthdayValidityDays,
            // Sent once it differs from what is saved — also "never chosen" (null), so a salon
            // switching the gift on saves the choice it saw.
            ...(birthdaySendDays !== (loc.birthdaySendDaysBefore ?? null) && {
              birthdaySendDaysBefore: birthdaySendDays,
            }),
          }),
          ...((form.comebackEnabled || loc.comebackEnabled) && {
            comebackEnabled: !!form.comebackEnabled,
          }),
          ...(form.comebackEnabled && {
            comebackHabit: form.comebackHabit,
            comebackDays: form.comebackDays,
            marketingFromHour: form.marketingFromHour,
            marketingToHour: form.marketingToHour,
          }),
          winbackEnabled: !!form.winbackEnabled,
          ...(form.winbackEnabled && {
            winbackDays: form.winbackDays,
            winbackText: form.winbackText ?? '',
          }),
          slotStepMinutes: form.slotStepMinutes,
          ...(!!form.handyTimesFirst !== !!loc.handyTimesFirst
            ? { handyTimesFirst: !!form.handyTimesFirst }
            : {}),
          description: form.description ?? '',
          // Only when changed: a salon that took bookings before the texts existed can still
          // save its other settings.
          ...Object.fromEntries(
            LEGAL_KEYS.map((key) => [key, legalText(key)] as const).filter(
              ([key, value]) => value !== (loc[key] ?? ''),
            ),
          ),
        },
      });
      const updatedMenu = await Promise.all(
        (saved.drinkMenu ?? []).map(async (item, index): Promise<DraftDrink> => {
          const row = menu[index];
          const draft = { ...item, key: item.id };
          if (!row || row.file === undefined) return draft;
          try {
            const endpoint = url + '/photos/drinks/' + item.id;
            const photo = row.file
              ? await api<{ url: string }>(endpoint, { method: 'PUT', file: row.file })
              : await api<void>(endpoint, { method: 'DELETE' });
            return { ...draft, photoUrl: photo?.url ?? null };
          } catch (err) {
            return { ...draft, file: row.file, error: errorText(t, err) };
          }
        }),
      );
      setMenu(updatedMenu);
      const withPhotos = {
        ...saved,
        drinkMenu: updatedMenu.map(({ id, name, photoUrl }) => ({ id: id!, name, photoUrl })),
      };
      setLoc(withPhotos);
      // Merge edits made while the PATCH or drink photos were in flight onto the new version.
      setForm((current) => {
        if (!current || current === form) return withPhotos;
        const edits = Object.entries(current).filter(
          ([key, value]) => !Object.is(value, form[key as keyof LocationSettings]),
        );
        return { ...withPhotos, ...Object.fromEntries(edits) };
      });
      setCoordinates((current) =>
        current === coordinates ? formatCoordinates(saved.latitude, saved.longitude) : current,
      );
      setTemplateNote(false);
      if (updatedMenu.some((row) => row.error)) setSection('wishes');
      else setMessage(t.actions.saved);
      void session.reload();
    } catch (err) {
      if (
        err instanceof ApiError &&
        Array.isArray(err.details) &&
        err.details.some((d) => d.path === 'country' || d.path === 'currency')
      ) {
        const locked = err.code === 'CURRENCY_LOCKED';
        setCountryError(locked ? 'locked' : 'invalid');
        if (!locked) options.reload();
        openSection('salon');
        return;
      }
      const field = settingsFieldOf(err);
      if (field) showProblem(field);
      else setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  async function insertTemplate(key: LegalKey) {
    if (!form) return;
    if (form[key]?.trim() && !window.confirm(t.legal.replaceAsk)) return;
    const request = ++templateRequests.current[key];
    setTemplateError(null);
    try {
      const templates = await api<LegalTemplates>(`${url}/legal-templates`);
      if (request !== templateRequests.current[key]) return;
      setForm((current) => current && { ...current, [key]: templates[key] });
      setTemplateNote(true);
    } catch (err) {
      if (request !== templateRequests.current[key]) return;
      setTemplateError({ key, text: errorText(t, err) });
    }
  }

  const changeCompany = (key: CompanyField, value: string) => {
    setCompany((current) => current && { ...current, [key]: value });
    if (companyError === key) setCompanyError(null);
  };
  const missing = placeholders(form.bookingTerms, form.privacyPolicy);
  // Task Q6: changes wait in the form until "Zapisz" in the bar; "Odrzuć" brings back what is saved.
  const dirty =
    menuChanged ||
    menu.some((row) => row.file !== undefined) ||
    JSON.stringify(form) !== JSON.stringify(loc) ||
    (!!company && !!savedCompany && !!companyChanges(company, savedCompany)) ||
    coordinates !== formatCoordinates(loc.latitude, loc.longitude);
  const shown: SectionKey = section ?? first;
  const title: Record<SectionKey, string> = {
    booking: t.settings.booking,
    salon: t.settings.salon,
    wishes: t.wishes.settingsTitle,
    rebook: t.reminders.title,
    share: t.share.title,
    legal: t.legal.title,
  };

  function campaignNumber(
    field: 'birthdayDiscountPercent' | 'birthdayValidityDays' | 'winbackDays',
  ) {
    const value = form?.[field];
    return (
      <label className="field">
        <span>{t.reminders[field]}</span>
        <input
          type="number"
          min={NUMBER_RANGE[field]?.[0]}
          max={NUMBER_RANGE[field]?.[1]}
          value={Number.isNaN(value) ? '' : (value ?? '')}
          {...invalid(field)}
          onChange={num(field)}
        />
        {fieldError(field)}
      </label>
    );
  }

  function previewButton(kind: string) {
    return (
      <>
        <button
          type="button"
          className="btn btn--quiet"
          disabled={previewBusy}
          onClick={async () => {
            setPreviewBusy(true);
            setPreviewError(null);
            try {
              setPreview(
                await api<Preview>(url + '/notification-preview', {
                  method: 'POST',
                  body: {
                    kind,
                    ...(kind === 'winback' ? { salonText: form?.winbackText ?? '' } : {}),
                    ...(kind === 'rebook' ? { salonText: form?.rebookReminderText ?? '' } : {}),
                  },
                }),
              );
            } catch (err) {
              setPreviewError({ kind, text: errorText(t, err) });
            } finally {
              setPreviewBusy(false);
            }
          }}
        >
          {t.reminders.preview}
        </button>
        {previewError?.kind === kind ? <p role="alert">{previewError.text}</p> : null}
      </>
    );
  }
  function discard() {
    if (!loc) return;
    setCountryError(null);
    for (const key of LEGAL_KEYS) templateRequests.current[key]++;
    setMenu((loc.drinkMenu ?? []).map((d) => ({ ...d, key: d.id })));
    setForm(loc);
    setCoordinates(formatCoordinates(loc.latitude, loc.longitude));
    setCoordinatesError('');
    setProblem(null);
    setTemplateNote(false);
    setCompany(savedCompany);
    setCompanyError(null);
    setError('');
  }

  return (
    <>
      {/* Task 655: on a phone an open section shows only "‹ Ustawienia" and its own title — not the page title twice. */}
      <div className={`page-head${section ? ' settings-head--section' : ''}`}>
        <h1>{hubTitle}</h1>
      </div>
      <form
        ref={formRef}
        className={`page form settings${section ? '' : ' settings--home'}`}
        onSubmit={save}
        noValidate
      >
        {dirty ? (
          <div className="unsaved-bar" role="region" aria-label={t.settings.unsaved}>
            <strong className="grow">{t.settings.unsaved}</strong>
            <button type="button" className="btn btn--quiet" onClick={discard} disabled={busy}>
              {t.settings.discard}
            </button>
            <button
              className="btn"
              disabled={busy}
              aria-describedby={error ? 'settings-save-error' : undefined}
            >
              {t.common.save}
            </button>
            {/* Task 829 (owner's rule: errors where the action is): a refused save is said under
                "Zapisz" in this bar, not in a box inside the open card. */}
            <FieldError id="settings-save-error" text={error} />
          </div>
        ) : null}
        <nav className="settings-nav" aria-label={hubTitle}>
          <ul className="list">
            {hubSections.map((key) => (
              <li key={key}>
                <button
                  type="button"
                  className="list-row"
                  aria-current={shown === key ? 'page' : undefined}
                  onClick={() => openSection(key)}
                >
                  <span className="settings-icon" aria-hidden="true">
                    {SECTION_ICON[key]}
                  </span>
                  <span className="grow">
                    <strong>{title[key]}</strong>
                    <span className="small muted">{t.settings.sections[key]}</span>
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="settings-card">
          <button
            type="button"
            className="link-btn settings-back"
            onClick={() => openSection(null)}
          >
            ‹ {hubTitle}
          </button>
          {dirty ? null : <ErrorBox>{error}</ErrorBox>}
          {message && !dirty ? (
            <p className="note" role="status">
              {message}
            </p>
          ) : null}
          {shown === 'booking' ? (
            <section className="section">
              <h2>{t.settings.booking}</h2>
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.onlineBookingEnabled}
                  onChange={(e) => setForm({ ...form, onlineBookingEnabled: e.target.checked })}
                />
                <span>{t.settings.enabled}</span>
              </label>
              <div className="field">
                <span id="settings-booking-link">{t.settings.link}</span>
                <CopyField value={link} labelledBy="settings-booking-link" />
              </div>
              <div className="row">
                <label className="field">
                  <span>{t.settings.lead}</span>
                  <input
                    type="number"
                    min={0}
                    max={10080}
                    value={Number.isNaN(form.minLeadMinutes) ? '' : form.minLeadMinutes}
                    {...invalid('minLeadMinutes')}
                    onChange={num('minLeadMinutes')}
                  />
                  {fieldError('minLeadMinutes')}
                </label>
                <label className="field">
                  <span>{t.settings.horizon}</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={Number.isNaN(form.bookingHorizonDays) ? '' : form.bookingHorizonDays}
                    {...invalid('bookingHorizonDays')}
                    onChange={num('bookingHorizonDays')}
                  />
                  {fieldError('bookingHorizonDays')}
                </label>
              </div>
              {loadedWithoutPlace ? (
                <p className="note" role="note">
                  {t.directory.notOnMap}
                </p>
              ) : null}
              <label className="field">
                <span>{t.directory.coordinates}</span>
                <input
                  value={coordinates}
                  inputMode="decimal"
                  placeholder={loc?.country === 'US' ? '30.26720, -97.74310' : '52.23251, 20.95634'}
                  aria-invalid={coordinatesError ? true : undefined}
                  aria-describedby={coordinatesError ? 'coordinates-error' : undefined}
                  onChange={(e) => {
                    setCoordinates(e.target.value);
                    setCoordinatesError('');
                  }}
                />
                {coordinatesError ? (
                  <span className="field-error" id="coordinates-error" role="alert">
                    {coordinatesError}
                  </span>
                ) : null}
                <span className="small muted">{t.directory.coordinatesHint}</span>
              </label>
              <div className="row">
                <label className="field">
                  <span>{t.settings.deadline}</span>
                  <input
                    type="number"
                    min={0}
                    max={10080}
                    value={
                      Number.isNaN(form.clientCancelDeadlineMinutes)
                        ? ''
                        : form.clientCancelDeadlineMinutes
                    }
                    {...invalid('clientCancelDeadlineMinutes')}
                    onChange={num('clientCancelDeadlineMinutes')}
                  />
                  {fieldError('clientCancelDeadlineMinutes')}
                </label>
                <label className="field">
                  <span>{t.settings.step}</span>
                  <select value={form.slotStepMinutes} onChange={num('slotStepMinutes')}>
                    {[5, 10, 15, 30].map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <fieldset className="field" style={{ border: 0, margin: 0, padding: 0 }}>
                <legend>{handy.title}</legend>
                {(
                  [
                    [false, handy.equal, handy.equalHint],
                    [true, handy.handy, handy.handyHint],
                  ] as const
                ).map(([first, label, hint]) => (
                  <label key={label} className="check">
                    <input
                      type="radio"
                      name="handy-times"
                      checked={!!form.handyTimesFirst === first}
                      onChange={() => setForm({ ...form, handyTimesFirst: first })}
                    />
                    <span>
                      {label}
                      <br />
                      <span className="small muted">{hint}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            </section>
          ) : null}
          {shown === 'salon' ? (
            <>
              <ProfileSteps base={url} version={loc.version} />
              <section className="section">
                <h2>{t.settings.salon}</h2>
                <label className="field">
                  <span>{t.settings.name}</span>
                  <input required value={form.name} {...invalid('name')} onChange={text('name')} />
                  {fieldError('name')}
                </label>
                <label className="field">
                  <span>{t.settings.address}</span>
                  <input
                    required
                    id="salon-address"
                    value={form.addressLine}
                    {...invalid('addressLine')}
                    onChange={text('addressLine')}
                  />
                  {fieldError('addressLine')}
                </label>
                <div className="row">
                  <label className="field">
                    <span>{t.settings.city}</span>
                    <input
                      required
                      value={form.city}
                      {...invalid('city')}
                      onChange={text('city')}
                    />
                    {fieldError('city')}
                  </label>
                  <label className="field">
                    <span>{t.settings.postalCode}</span>
                    <input
                      required
                      value={form.postalCode}
                      {...invalid('postalCode')}
                      onChange={text('postalCode')}
                    />
                    {fieldError('postalCode')}
                  </label>
                </div>
                {form.country === 'US' ? (
                  <StateField
                    disabled={busy}
                    value={form.state ?? ''}
                    error={problem?.field === 'state' ? problem.text : undefined}
                    onChange={(state, timezone) => {
                      setForm({ ...form, state, timezone });
                      if (problem?.field === 'state') setProblem(null);
                    }}
                  />
                ) : null}
                <label className="field">
                  <span>{t.settings.phone}</span>
                  <input
                    type="tel"
                    value={form.phone ?? ''}
                    {...invalid('phone')}
                    onChange={text('phone')}
                  />
                  {fieldError('phone')}
                </label>
                <CountryField
                  {...options}
                  disabled={busy}
                  value={form.country}
                  onChange={(c) => {
                    setForm({
                      ...form,
                      country: c.country,
                      timezone: c.country === loc.country ? loc.timezone : c.timezone,
                      currency: c.country === loc.country ? loc.currency : c.currency,
                    });
                    setCountryError(null);
                  }}
                  error={
                    countryError === 'locked'
                      ? fill(t.salonCountry.currencyLocked, { currency: loc.currency })
                      : countryError
                        ? t.salonCountry.invalid
                        : undefined
                  }
                />
                <label className="field">
                  <span>{t.salonCountry.zone}</span>
                  <select value={form.timezone} onChange={text('timezone')}>
                    {zonesOf(form.country, LOCALE_TAGS[locale]).map((z) => (
                      <option key={z.timeZone} value={z.timeZone}>
                        {z.label}
                      </option>
                    ))}
                    {/* A zone set before this list existed stays selectable. */}
                    {zonesOf(form.country, LOCALE_TAGS[locale]).some(
                      (z) => z.timeZone === form.timezone,
                    ) ? null : (
                      <option value={form.timezone}>{form.timezone}</option>
                    )}
                  </select>
                  <span className="small muted">{t.settings.timeZoneHint}</span>
                </label>
                <label className="field">
                  <span>{t.settings.currency}</span>
                  <input readOnly value={form.currency} />
                  <span className="small muted">{t.settings.currencyHint}</span>
                </label>
                <label className="field">
                  <span>{t.profile.description}</span>
                  <textarea
                    rows={4}
                    maxLength={1000}
                    id="salon-description"
                    value={form.description ?? ''}
                    onChange={text('description')}
                  />
                  <span className="small muted">{t.profile.descriptionHint}</span>
                </label>
                <p className="small muted">{t.profile.hoursHint}</p>
                <SalonLanguages base={url} own={loc.languages ?? []} />
              </section>
              {session.role === 'owner' ? (
                <section className="section" aria-labelledby="brand-color-title">
                  <h2 id="brand-color-title">{t.settings.brandColor}</h2>
                  <p className="small muted">{t.settings.brandColorHint}</p>
                  <div className="swatches" role="group" aria-labelledby="brand-color-title">
                    {BRAND_COLORS.map((color, i) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={t.settings.brandColors[i]}
                        aria-pressed={(form.brandColor ?? BRAND_COLORS[0]) === color}
                        style={{ '--sw': color } as CSSProperties}
                        // Black is the same as no colour of the salon's own.
                        onClick={() => setForm({ ...form, brandColor: i === 0 ? null : color })}
                      />
                    ))}
                  </div>
                  <div className="field">
                    <span>{t.settings.brandColorPreview}</span>
                    <span
                      className="brand-preview"
                      data-testid="brand-preview"
                      style={brandStyle(form.brandColor)}
                    >
                      <span className="btn">{t.booking.startBooking}</span>
                    </span>
                  </div>
                  <p className="small muted">{t.settings.brandColorText}</p>
                </section>
              ) : null}
              <SalonPhotos base={url} />
            </>
          ) : null}
          {shown === 'wishes' ? (
            <section className="section" aria-labelledby="wishes-title">
              <h2 id="wishes-title">{t.wishes.settingsTitle}</h2>
              <p className="small muted">{t.wishes.settingsHint}</p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.askMood}
                  onChange={(e) => setForm({ ...form, askMood: e.target.checked })}
                />
                <span>
                  {MOOD_ICON.chat} {MOOD_ICON.quiet} {MOOD_ICON.relax} {t.wishes.askMood}
                </span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.askDrink}
                  onChange={(e) => setForm({ ...form, askDrink: e.target.checked })}
                />
                <span>
                  {DRINK_ICON.coffee} {t.wishes.askDrink}
                </span>
              </label>
              {form.askDrink ? (
                <DrinkMenuEditor disabled={busy} rows={menu} onChange={setMenu} />
              ) : null}
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.askNote}
                  onChange={(e) => setForm({ ...form, askNote: e.target.checked })}
                />
                <span>✍️ {t.wishes.askNote}</span>
              </label>
            </section>
          ) : null}
          {shown === 'rebook' ? (
            <section className="section" aria-labelledby="rebook-title">
              <h2 id="rebook-title">{t.reminders.title}</h2>
              {(['reminderDaysBefore', 'reminderHoursBefore'] as const).map((field) => {
                const days = field === 'reminderDaysBefore';
                const enabled = form[field] !== 0;
                return (
                  <div key={field} className="stack">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => {
                          setForm({ ...form, [field]: e.target.checked ? 3 : 0 });
                          clear(field);
                        }}
                      />
                      <span>{days ? t.reminders.early : t.reminders.late}</span>
                    </label>
                    {enabled ? (
                      <label className="field">
                        <span>{days ? t.reminders.days : t.reminders.hours}</span>
                        <select value={form[field]} {...invalid(field)} onChange={num(field)}>
                          {(days
                            ? Array.from({ length: 30 }, (_, i) => i + 1)
                            : [2, 3, 6, 12, 24, 48]
                          ).map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                        {fieldError(field)}
                      </label>
                    ) : null}
                    {previewButton(days ? 'days' : 'hours')}
                  </div>
                );
              })}
              <h3>{w.title}</h3>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!form.comebackEnabled}
                  {...invalid('comebackEnabled')}
                  onChange={(e) => {
                    setForm({ ...form, comebackEnabled: e.target.checked });
                    clear('comebackEnabled');
                  }}
                />
                <span>{w.send}</span>
              </label>
              {fieldError('comebackEnabled')}
              {form.comebackEnabled ? (
                <div role="group" aria-label={w.title} className="stack">
                  {form.onlineBookingEnabled ? null : <p className="note">{w.online}</p>}
                  {loc.rebookReminderDays > 0 && !loc.comebackEnabled ? (
                    <p className="small muted">
                      {fill(w.replaces, { title: t.settings.rebookTitle })}
                    </p>
                  ) : null}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!form.comebackHabit}
                      onChange={(e) => {
                        setForm({ ...form, comebackHabit: e.target.checked });
                        clear('comebackEnabled');
                      }}
                    />
                    <span>
                      {w.habit}
                      <br />
                      <span className="small muted">{w.habitHint}</span>
                    </span>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.comebackDays !== 0}
                      onChange={(e) => {
                        setForm({ ...form, comebackDays: e.target.checked ? 35 : 0 });
                        clear('comebackEnabled');
                        if (problem?.field === 'comebackDays') setProblem(null);
                      }}
                    />
                    <span>
                      {w.fixed}
                      <br />
                      <span className="small muted">{w.fixedHint}</span>
                    </span>
                  </label>
                  {form.comebackDays !== 0 ? (
                    <label className="field">
                      <span>{w.days}</span>
                      <input
                        type="number"
                        min={7}
                        max={365}
                        value={Number.isNaN(form.comebackDays) ? '' : form.comebackDays}
                        {...invalid('comebackDays')}
                        onChange={num('comebackDays')}
                      />
                      {fieldError('comebackDays')}
                    </label>
                  ) : null}
                  <div className="row" role="group" aria-label={w.hours}>
                    {(['marketingFromHour', 'marketingToHour'] as const).map((field) => (
                      <label key={field} className="field">
                        <span>
                          {w.hours}: {(field === 'marketingFromHour' ? w.from : w.to).toLowerCase()}
                        </span>
                        <select
                          value={form[field]}
                          {...(field === 'marketingToHour' ? invalid(field) : {})}
                          onChange={(e) => {
                            setForm({ ...form, [field]: Number(e.target.value) });
                            clear('marketingToHour');
                          }}
                        >
                          {Array.from({ length: 24 }, (_, h) => h).map((h) => (
                            <option key={h} value={h}>
                              {clockText(
                                `${String(h).padStart(2, '0')}:00`,
                                salonTag(locale, form.timezone),
                              )}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  {fieldError('marketingToHour')}
                  <ul className="small">
                    <li>
                      {w.booked}: {w.always}
                    </li>
                    <li>
                      {w.most} {w.mostHint}: {w.mostValue}
                    </li>
                    <li>
                      {w.discount}: {w.none}
                    </li>
                  </ul>
                  <p className="small muted">{w.note}</p>
                  {previewButton('comeback')}
                </div>
              ) : (
                <>
                  <h3>{t.settings.rebookTitle}</h3>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.rebookReminderDays > 0}
                      onChange={(e) => {
                        setForm({ ...form, rebookReminderDays: e.target.checked ? 28 : 0 });
                        clear('rebookReminderDays');
                      }}
                    />
                    <span>{t.settings.rebookOn}</span>
                  </label>
                  {form.rebookReminderDays > 0 ? (
                    <>
                      <label className="field">
                        <span>{t.settings.rebookDays}</span>
                        <input
                          type="number"
                          min={7}
                          max={365}
                          value={
                            Number.isNaN(form.rebookReminderDays) ? '' : form.rebookReminderDays
                          }
                          {...invalid('rebookReminderDays')}
                          onChange={num('rebookReminderDays')}
                        />
                        {fieldError('rebookReminderDays')}
                      </label>
                      <label className="field">
                        <span>{t.settings.rebookText}</span>
                        <textarea
                          rows={3}
                          maxLength={500}
                          placeholder={t.settings.rebookTextPlaceholder}
                          value={form.rebookReminderText ?? ''}
                          onChange={text('rebookReminderText')}
                        />
                      </label>
                    </>
                  ) : null}
                  <p className="small muted">{t.settings.rebookHint}</p>
                  {previewButton('rebook')}
                </>
              )}
              {(['birthday', 'winback'] as const).map((campaign) => {
                const toggle = campaign === 'birthday' ? 'birthdayEnabled' : 'winbackEnabled';
                return (
                  <div
                    key={campaign}
                    role="group"
                    aria-label={t.reminders[campaign]}
                    className="stack"
                  >
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!!form[toggle]}
                        {...invalid(toggle)}
                        onChange={(e) => {
                          setForm({ ...form, [toggle]: e.target.checked });
                          if (problem?.field.startsWith(campaign)) setProblem(null);
                        }}
                      />
                      <span>{t.reminders[campaign]}</span>
                    </label>
                    {fieldError(toggle)}
                    {form[toggle] &&
                      (campaign === 'birthday' ? (
                        <>
                          {campaignNumber('birthdayDiscountPercent')}
                          {campaignNumber('birthdayValidityDays')}
                          <label className="field">
                            <span>{t.reminders.birthdaySendDaysBefore}</span>
                            <select
                              value={birthdaySendDays}
                              {...invalid('birthdaySendDaysBefore')}
                              onChange={(e) => {
                                setForm({
                                  ...form,
                                  birthdaySendDaysBefore: Number(e.target.value),
                                });
                                clear('birthdaySendDaysBefore');
                              }}
                            >
                              <option value={7}>{t.reminders.birthdaySendBefore}</option>
                              <option value={0}>{t.reminders.birthdaySendOnDay}</option>
                            </select>
                            {fieldError('birthdaySendDaysBefore')}
                          </label>
                        </>
                      ) : (
                        <>
                          {campaignNumber('winbackDays')}
                          <label className="field">
                            <span>{t.reminders.winbackText}</span>
                            <textarea
                              rows={3}
                              maxLength={500}
                              value={form.winbackText ?? ''}
                              {...invalid('winbackText')}
                              onChange={text('winbackText')}
                            />
                            {fieldError('winbackText')}
                          </label>
                        </>
                      ))}
                    {previewButton(campaign)}
                  </div>
                );
              })}
              <label className="field">
                <span>{t.settings.waitlistHold}</span>
                <select value={form.waitlistHoldMinutes} onChange={num('waitlistHoldMinutes')}>
                  {[0, 10, 15, 30, 60].map((m) => (
                    <option key={m} value={m}>
                      {m === 0
                        ? t.settings.waitlistHoldOff
                        : `${m} ${t.settings.waitlistHoldMinutes}`}
                    </option>
                  ))}
                </select>
              </label>
              {previewButton('waitlist')}
              {(
                [
                  ['review', t.reviewsCabinet.title],
                  ['client_confirmation', t.reminders.success],
                  ['client_rescheduled', t.notifications.types['appointment.rescheduled']],
                  ['client_cancelled', t.notifications.types['appointment.cancelled']],
                ] as const
              ).map(([kind, label]) => (
                <div key={kind} className="row">
                  <span>{label}</span>
                  {previewButton(kind)}
                </div>
              ))}
              {preview ? (
                <Sheet title={t.reminders.preview} onClose={() => setPreview(null)}>
                  <article lang={loc.defaultLocale} className="stack">
                    <strong>{preview.subject}</strong>
                    <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      {preview.text}
                    </p>
                    {preview.times ? <p>{preview.times.join(' · ')}</p> : null}
                  </article>
                </Sheet>
              ) : null}
            </section>
          ) : null}
          {shown === 'share' ? <ShareBooking slug={loc.slug} name={loc.name} /> : null}
          {shown === 'legal' && baseTexts ? (
            <LegalSettings
              base={base}
              baseError={baseError}
              onRetry={() => setLegalLoads((n) => n + 1)}
              own={{
                bookingTerms: form.bookingTerms ?? '',
                privacyPolicy: form.privacyPolicy ?? '',
              }}
              onText={(key, value) => setForm({ ...form, [key]: value || null })}
              company={company}
              onCompany={changeCompany}
              companyError={companyError}
              country={companyCountry}
              owner={session.role === 'owner'}
              link={(key) =>
                loc.onlineBookingEnabled && (loc[key] || loc.legalReady)
                  ? `/${locale}/b/${loc.slug}/${key === 'bookingTerms' ? 'regulamin' : 'privacy'}`
                  : null
              }
            />
          ) : null}
          {shown === 'legal' && !baseTexts ? (
            <section className="section" aria-labelledby="legal-title">
              <h2 id="legal-title">{t.legal.title}</h2>
              <p className="small muted">{t.legal.hint}</p>
              {template ? <p className="small">{t.salonCountry.polishText}</p> : null}
              {LEGAL_KEYS.map((key) => (
                <div className="field" key={key}>
                  <label className="field">
                    <span>{key === 'bookingTerms' ? t.legal.terms : t.legal.privacy}</span>
                    <textarea
                      aria-label={key === 'bookingTerms' ? t.legal.terms : t.legal.privacy}
                      rows={8}
                      maxLength={50000}
                      value={form[key] ?? ''}
                      onChange={text(key)}
                    />
                  </label>
                  <div className="row">
                    {template ? (
                      <button
                        type="button"
                        className="btn btn--quiet"
                        aria-describedby={
                          templateError?.key === key ? `legal-template-error-${key}` : undefined
                        }
                        onClick={() => void insertTemplate(key)}
                      >
                        {t.legal.useTemplate}
                      </button>
                    ) : null}
                    {loc[key] ? (
                      <a
                        className="btn btn--quiet"
                        href={`/${locale}/b/${loc.slug}/${key === 'bookingTerms' ? 'regulamin' : 'privacy'}`}
                        target="_blank"
                        rel="noopener"
                      >
                        {t.legal.preview}
                      </a>
                    ) : null}
                  </div>
                  <FieldError
                    id={`legal-template-error-${key}`}
                    text={templateError?.key === key ? templateError.text : undefined}
                  />
                </div>
              ))}
              {templateNote ? <p className="note">{t.legal.templateNote}</p> : null}
              {missing.length > 0 ? (
                <p className="note" role="status">
                  {fill(t.legal.missing, { list: missing.join(', ') })}
                </p>
              ) : null}
              {baseError ? (
                <RetryBox onRetry={() => setLegalLoads((n) => n + 1)}>{baseError}</RetryBox>
              ) : null}
              {company && companyCountry !== 'PL' ? (
                <>
                  <h3>{t.legal.company}</h3>
                  <CompanyDetails
                    company={company}
                    onCompany={changeCompany}
                    companyError={companyError}
                    country={companyCountry}
                    owner={session.role === 'owner'}
                  />
                </>
              ) : null}
            </section>
          ) : null}
        </div>
      </form>
    </>
  );
}
