import type { BusinessNetwork } from '../network';
import { useSyncExternalStore, type ComponentProps } from 'react';
import { TextInput } from 'react-native';
import type { Location } from '../api';
import { SETTLEMENT_MODES } from '../settleWindow';
import { OFFERED_DRINKS } from '../wishes';
import { SPOKEN, sameSelection } from '../profile';
import { LEGAL_KEYS, salonForm, type SalonForm, type LegalKey } from '../salon';

type Values = SalonForm & { email: string };
export type SalonEdits = Partial<Values>;
export type StoredSalonEdits = SalonEdits & {
  originals?: SalonEdits;
  reviewedTerms?: Pick<Values, LegalKey>;
};
type TextKey =
  | 'name'
  | 'addressLine'
  | 'city'
  | 'postalCode'
  | 'phone'
  | 'email'
  | 'description'
  | 'minLeadMinutes'
  | 'bookingHorizonDays'
  | 'clientCancelDeadlineMinutes'
  | 'coordinates'
  | LegalKey;

export function settingsForm(location: Location): Values {
  return { ...salonForm(location), email: location.email ?? '' };
}

function sameField(key: keyof Values, current: Values, saved: Values) {
  if (key === 'languages' || key === 'drinks') return sameSelection(current[key], saved[key]);
  if (key === 'drinkMenu') {
    // Editing a name creates a new row object, even when restoring the original text.
    return (
      current.drinkMenu.length === saved.drinkMenu.length &&
      current.drinkMenu.every((row, i) => {
        const original = saved.drinkMenu[i]!;
        return row.id === original.id && row.name === original.name && row.photo === original.photo;
      })
    );
  }
  return current[key] === saved[key];
}

function validMenuRow(row: Values['drinkMenu'][number]) {
  return (
    typeof row?.key === 'string' &&
    !!row.key.trim() &&
    typeof row.name === 'string' &&
    (row.id === undefined || (typeof row.id === 'string' && !!row.id.trim())) &&
    (row.photoUrl === null || typeof row.photoUrl === 'string') &&
    (row.photo == null ||
      (typeof row.photo.uri === 'string' &&
        (row.photo.mimeType == null || typeof row.photo.mimeType === 'string')))
  );
}

// Restore fields independently so one broken list cannot discard unrelated edits.
function restoredFields(saved: Values, fields?: SalonEdits): SalonEdits {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return {};
  return Object.fromEntries(
    (Object.keys(saved) as (keyof Values)[])
      .filter((key) => {
        const value = fields[key];
        if (value === undefined || value === null) return false;
        switch (key) {
          case 'drinkMenu':
            return Array.isArray(fields.drinkMenu) && fields.drinkMenu.every(validMenuRow);
          case 'languages':
            return (
              Array.isArray(value) &&
              value.every((item) => SPOKEN.some(({ code }) => code === item))
            );
          case 'drinks':
            return (
              Array.isArray(value) &&
              value.every((item) => OFFERED_DRINKS.some((drink) => drink === item))
            );
          case 'settlementMode':
            return SETTLEMENT_MODES.some((mode) => mode === value);
          case 'slotStepMinutes':
            return Number.isFinite(value);
          default:
            return typeof value === typeof saved[key];
        }
      })
      .map((key) => [key, fields[key]]),
  );
}

// Keep one draft across sections. Inputs subscribe to their own value, while the screen
// follows the save bar and the controls in the currently visible section.
export class SalonDraft {
  private listeners = new Set<() => void>();
  private changed = new Set<keyof Values>();

  get hasConflict() {
    return Array.from(this.changed).some((key) => !sameField(key, this.original, this.saved));
  }

  public values: Values;
  constructor(
    private readonly saved: Values,
    edits?: SalonEdits | null,
    private readonly original: Values = saved,
  ) {
    this.values = { ...saved, ...edits };
    if (edits) {
      for (const key of Object.keys(edits) as (keyof Values)[]) this.track(key);
    }
  }

  get edits(): SalonEdits {
    return Object.fromEntries(Array.from(this.changed, (key) => [key, this.values[key]]));
  }

  get storedEdits(): StoredSalonEdits {
    // A reopened draft will use the latest server version. Remember the
    // baseline only for edited fields so unrelated web edits stay mergeable.
    const originals = Object.fromEntries(
      Array.from(this.changed, (key) => [key, this.original[key]]),
    );
    const edits = { ...this.edits, originals };
    if (!edits.onlineBookingEnabled) return edits;
    const { bookingTerms, privacyPolicy } = this.saved;
    return { ...edits, reviewedTerms: { bookingTerms, privacyPolicy } };
  }

  static restore(location: Location, stored: StoredSalonEdits | null) {
    const saved = settingsForm(location);
    const { reviewedTerms, originals } = stored ?? {};
    const edits = restoredFields(saved, stored ?? undefined);
    // Older drafts have no record of the terms the owner reviewed.
    if (
      edits.onlineBookingEnabled &&
      LEGAL_KEYS.some((key) => reviewedTerms?.[key] !== saved[key])
    ) {
      delete edits.onlineBookingEnabled;
    }
    return new SalonDraft(saved, edits, { ...saved, ...restoredFields(saved, originals) });
  }

  afterConflict(location: Location) {
    // The caller already presents the version conflict.
    return SalonDraft.restore(location, { ...this.storedEdits, originals: undefined });
  }

  afterSave(submitted: Values, location: Location) {
    const next = new SalonDraft(settingsForm(location));
    // The server may normalize the submitted values. Keep only edits made while saving.
    for (const key of Object.keys(submitted) as (keyof Values)[]) {
      if (this.values[key] === submitted[key]) continue;
      if (key === 'drinkMenu') {
        // A retry can confirm the first save after the user renamed or moved a new drink.
        // Match by its local key in the submitted order, never by its edited name or position.
        const menu = this.values.drinkMenu.map((row) => {
          if (row.id) return row;
          const index = submitted.drinkMenu.findIndex((item) => item.key === row.key);
          const saved = next.values.drinkMenu[index];
          if (!saved || saved.name !== submitted.drinkMenu[index]?.name.trim()) return row;
          return { ...row, id: saved.id, key: saved.key, photoUrl: saved.photoUrl };
        });
        next.change(key, menu);
      } else {
        next.change(key, this.values[key]);
      }
    }
    return next;
  }

  private track(key: keyof Values) {
    const same = sameField(key, this.values, this.saved);
    if (same) this.changed.delete(key);
    else this.changed.add(key);
  }

  get countryOrCurrencyChanged() {
    return this.changed.has('country') || this.changed.has('currency');
  }

  /** Did anything in this part of the settings change? */
  changedIn(keys: readonly (keyof SalonEdits)[]) {
    return keys.some((key) => this.changed.has(key));
  }

  /** "Не сохранять": these fields get their saved values back. */
  revert(keys: readonly (keyof SalonEdits)[]) {
    const saved = Object.fromEntries(keys.map((key) => [key, this.saved[key]]));
    this.values = { ...this.values, ...saved };
    for (const key of keys) this.changed.delete(key);
    this.listeners.forEach((listener) => listener());
  }

  get dirty() {
    return this.changed.size > 0;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  change<K extends keyof Values>(key: K, value: Values[K]) {
    if (this.values[key] === value) return;
    this.values = { ...this.values, [key]: value };
    this.track(key);
    this.listeners.forEach((listener) => listener());
  }
}

const noSubscription = () => () => {};

export function useSalonValue<T>(draft: SalonDraft | null, read: () => T) {
  return useSyncExternalStore(draft?.subscribe ?? noSubscription, read, read);
}

export function SalonDraftInput({
  draft,
  field,
  onEdited,
  ...props
}: ComponentProps<typeof TextInput> & {
  draft: SalonDraft;
  field: TextKey;
  onEdited?: () => void;
}) {
  const value = useSalonValue(draft, () => draft.values[field]);
  return (
    <TextInput
      {...props}
      style={[props.style, { minWidth: 0, maxWidth: '100%' }]}
      value={value}
      onChangeText={(text) => {
        draft.change(field, text);
        onEdited?.();
      }}
    />
  );
}

// A GET can include generated ids, photo URLs and fields outside the PATCH.
export function matchesSettings(saved: Location, changes: object) {
  return Object.entries(changes).every(([key, value]) => {
    const actual = saved[key as keyof Location];
    if (key === 'drinkMenu') {
      const menu: { id?: string; name: string }[] = value;
      return (
        saved.drinkMenu?.length === menu.length &&
        menu.every(({ id, name }, i) => {
          const row = saved.drinkMenu?.[i];
          return row?.name === name && (!id || row.id === id);
        })
      );
    }
    if (Array.isArray(value))
      return (
        Array.isArray(actual) &&
        actual.length === value.length &&
        value.every((item) => actual.some((entry) => entry === item))
      );
    return actual === value || (value === '' && actual === null);
  });
}

export function drinkPhotos(menu: Values['drinkMenu'], saved: NonNullable<Location['drinkMenu']>) {
  const photos = new Map<string, Values['drinkMenu'][number]['photo']>();
  const existing = new Set(menu.map((row) => row.id));
  const added = saved.filter((row) => !existing.has(row.id));
  for (const draft of menu) {
    // Existing drinks keep their ids. New rows get ids in submitted order.
    const row = draft.id ? saved.find((item) => item.id === draft.id) : added.shift();
    if (draft.photo === undefined) continue;
    if (!row || (!draft.id && row.name !== draft.name.trim())) return null;
    photos.set(row.id, draft.photo);
  }
  return photos;
}

// Keep retry state even when the shared offline banner owns the announcement.
export function useInlineError(network: BusinessNetwork | null, networkMessage: string) {
  const notice = useSyncExternalStore(
    network?.subscribe ?? noSubscription,
    () => network?.snapshot(),
    () => null,
  );
  return (message: string) => (notice && message === networkMessage ? '' : message);
}
