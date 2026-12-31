import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  type ClientApi,
  type MarketChoice,
  type MarketProfile,
  type MarketCountry,
  type Locale,
} from './api';
import { withNetworkTimeout } from './withNetworkTimeout';
import { validationField } from './errors';
import { marketPrice } from './shop';

function readCountry(country: MarketCountry): MarketCountry {
  if (
    typeof country?.country !== 'string' ||
    !country.country.trim() ||
    typeof country.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(country.currency) ||
    typeof country.name !== 'string' ||
    !country.name.trim() ||
    // Older price-only profiles default to hundredths. Keep explicit values within Intl limits.
    (country.currencyPrecision !== undefined &&
      (!Number.isInteger(country.currencyPrecision) ||
        country.currencyPrecision < 0 ||
        country.currencyPrecision > 20))
  )
    throw new TypeError('Invalid Market country');

  // Price-only profiles omit address settings. Keep the editor's required fields iterable.
  const fields = country.addressFields;
  if (fields === undefined && country.phonePrefix === undefined)
    return { ...country, addressFields: ['street', 'postalCode', 'city'] };
  if (
    !Array.isArray(fields) ||
    fields.length !== 3 ||
    !fields.includes('street') ||
    !fields.includes('city') ||
    !fields.includes('postalCode')
  )
    throw new TypeError('Invalid Market address fields');
  return country;
}

function completeChoice(choice: MarketChoice) {
  if (typeof choice?.country !== 'string' || !choice.country.trim()) return false;
  const address = choice.address;
  return (
    address === null ||
    (typeof address?.street === 'string' &&
      typeof address.city === 'string' &&
      typeof address.postalCode === 'string' &&
      typeof address.phone === 'string' &&
      [address.street, address.city, address.postalCode, address.phone].every((field) =>
        field.trim(),
      ))
  );
}

function readProfile(profile: MarketProfile, submitted?: MarketChoice): MarketProfile {
  const selection = profile?.selection;
  if (
    !Array.isArray(profile?.countries) ||
    (selection !== null && !completeChoice(selection)) ||
    (submitted &&
      (selection?.country !== submitted.country || !!submitted.address !== !!selection.address))
  )
    throw new TypeError('Invalid Market profile');
  const countries = profile.countries.map(readCountry);
  if (submitted && !countries.some((entry) => entry.country === submitted.country))
    throw new TypeError('Missing saved Market country');
  return { ...profile, countries };
}

export function useClientMarket(api: ClientApi, active: boolean, sessionEnded: () => void) {
  const session = api.sessionId;
  const [requestedSession, request] = useState<number>();
  const requestProfile = useCallback(() => request(session), [session]);
  const enabled = active || requestedSession === session;
  const [snapshot, setSnapshot] = useState<{
    session: number;
    profile?: MarketProfile;
    error?: unknown;
    rejected?: string;
  }>();
  const [revision, advance] = useState(0);
  const [attempt, retry] = useState(0);
  const [saving, setSaving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const current = snapshot?.session === session ? snapshot : undefined;
  const profile = current?.profile;
  const selected = profile?.countries.find(
    (c) => c.country === profile.selection?.country && c.country !== current?.rejected,
  );
  useEffect(() => {
    setSaving(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [session]);
  useEffect(() => {
    if (!enabled || profile) return;
    const controller = new AbortController();
    withNetworkTimeout(api.marketProfile(controller.signal))
      .then((result) => {
        if (!controller.signal.aborted && api.sessionId === session)
          setSnapshot({ session, profile: readProfile(result) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        controller.abort();
        if (error instanceof ApiError && error.status === 401 && !api.signedIn) sessionEnded();
        else if (api.sessionId === session) setSnapshot({ session, error });
      });
    return () => controller.abort();
  }, [enabled, api, session, profile, attempt, sessionEnded]);

  async function save(selection: MarketChoice) {
    if (!profile || pending.current || api.sessionId !== session) return false;
    const request = new AbortController();
    pending.current = request;
    setSaving(true);
    try {
      // Guest choices live only in this session, never in another person's account.
      const result = api.signedIn
        ? await withNetworkTimeout(api.saveMarket(selection, request.signal))
        : { ...profile, selection };
      if (request.signal.aborted || api.sessionId !== session) return false;
      setSnapshot({ session, profile: readProfile(result, selection) });
      advance((n) => n + 1);
      return true;
    } catch (error) {
      if (
        !request.signal.aborted &&
        api.sessionId === session &&
        validationField(error, ['country'])
      )
        setSnapshot({ session, profile, rejected: selection.country });
      if (error instanceof ApiError && error.status === 401 && !api.signedIn) sessionEnded();
      throw error;
    } finally {
      request.abort();
      if (pending.current === request) {
        pending.current = null;
        setSaving(false);
      }
    }
  }
  return {
    requestProfile,
    revision,
    rejected: current?.rejected,
    profile,
    selected,
    error: current?.error,
    saving,
    save,
    reload: () => {
      setSnapshot(undefined);
      retry((n) => n + 1);
    },
  };
}

export const ClientMarketContext = createContext<ReturnType<typeof useClientMarket> | null>(null);

// Salon and completed-visit screens only need Market once they have products to show.
export function useSalonMarket(active: boolean) {
  const market = useContext(ClientMarketContext);
  const request = market?.requestProfile;
  useEffect(() => {
    if (active) request?.();
  }, [active, request]);
  const country = market?.selected?.country;
  const profile = market?.profile;
  const pending = !!market && !profile && !market.error;
  const choose = !!profile && !country && (!!profile.selection || profile.countries.length !== 1);
  return { country, choose, ready: !pending && !choose };
}

export function marketUnavailable(
  profile: MarketProfile | undefined,
  selected: MarketCountry | undefined,
  currency: string,
  rejected?: string,
) {
  if (!profile) return false;
  if (profile.selection) return selected?.currency !== currency;
  return !profile.countries.some((c) => c.country !== rejected && c.currency === currency);
}

export function useMarketPrice() {
  const market = useContext(ClientMarketContext);
  return (amount: number, currency: string, locale: Locale) => {
    const settings =
      market?.selected ?? market?.profile?.countries.find((c) => c.currency === currency);
    return marketPrice(amount, currency, locale, settings);
  };
}
