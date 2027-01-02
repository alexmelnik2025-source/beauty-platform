'use client';

import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AccessLevel } from '@/lib/access';
import { api, ApiError, hasAccessToken, restoreSession, setAccessToken } from '@/lib/api';
import { errorText, I18nProvider, useI18n } from '@/lib/i18n';
import { americanWords, withoutGdpr } from '@/lib/i18n/american';
import type { Dict } from '@/lib/i18n/pl';
import type { Location, Me, Organization, PermissionCatalog, Role } from '@/lib/types';
import { clockText, isTwelveHour, isUsTimeZone, salonTag } from '@/lib/us';
import { Spinner } from './ui';

interface SessionValue {
  me: Me;
  orgId: string;
  role: Role;
  /** Właściciel / Menedżer / Recepcja / Specjalista Pro / Specjalista. */
  access: AccessLevel;
  permissions: Record<string, boolean>;
  locations: Location[];
  location: Location;
  setLocationId: (id: string) => void;
  reload: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);
/** Sign-out of a platform administrator who has no salon; null = there is a salon. */
const PanelOnlyContext = createContext<(() => Promise<void>) | null>(null);
export const usePanelOnly = () => useContext(PanelOnlyContext);

interface Onboarding {
  company: Pick<Organization, 'id' | 'name' | 'country'> | null;
  creationKey: string;
  rememberCompany: (id: string | null) => void;
}

const OnboardingContext = createContext<Onboarding | null>(null);

export function useOnboarding(): Onboarding {
  const value = useContext(OnboardingContext);
  if (!value) throw new Error('useOnboarding outside onboarding');
  return value;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession outside SessionProvider');
  return value;
}

/**
 * The tag for dates, times and money in the cabinet: the reader's language, with American English
 * or Spanish when the open salon is in the USA (lib/us.ts). Use it instead of LOCALE_TAGS[locale].
 */
export function useSalonTag(): string {
  const { locale } = useI18n();
  return salonTag(locale, useContext(SessionContext)?.location.timezone);
}

/** What stands before the cents in a typed amount: "49,50"; "49.50" in the USA. */
export const decimalMark = (tag: string) => (isTwelveHour(tag) ? '.' : ',');

/** "15:30" of the API → the text for the eye in the open salon ("3:30 PM" in the USA). */
export function useClock(): (time: string) => string {
  const tag = useSalonTag();
  return useCallback((time: string) => clockText(time, tag), [tag]);
}

/** The words of the open salon: American ones in the USA; null while they are on their way. */
function useSalonWords(timeZone: string | undefined): Dict | null {
  const { locale, t: usual } = useI18n();
  const american = isUsTimeZone(timeZone);
  const t = useMemo(() => (american ? withoutGdpr(usual) : usual), [american, usual]);
  const wanted = locale === 'en' && american;
  const [own, setOwn] = useState<{ t: Dict; words: Dict }>();
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    import('@/lib/i18n/enUS').then(
      ({ enUS }) => !gone && setOwn({ t, words: americanWords(t, enUS) }),
      // Without the file the cabinet still opens, in the usual English.
      () => !gone && setOwn({ t, words: t }),
    );
    return () => {
      gone = true;
    };
  }, [wanted, t]);
  if (!wanted) return t;
  return own?.t === t ? own.words : null;
}

const remember = (key: string, value?: string | null): string | null => {
  try {
    if (value === null) localStorage.removeItem(key);
    else if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/**
 * Signs the user in from the refresh cookie, loads their organizations and the
 * chosen salon. Without an organization the owner is sent to the setup page.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const onboarding = pathname.endsWith('/app/onboarding');
  // N94: the platform panel needs no salon of its own.
  const panel = pathname.includes('/app/admin');
  const [value, setValue] = useState<Omit<SessionValue, 'setLocationId' | 'reload' | 'signOut'>>();
  const [setup, setSetup] = useState<Onboarding>();
  const [panelOnly, setPanelOnly] = useState(false);

  const [failure, setFailure] = useState<{ action: 'load' | 'logout'; error: unknown }>();
  const load = useCallback(async () => {
    // Task 204: "reload" after saving settings or creating the salon keeps the access token it has
    // (it holds only the user and the session; a stale one is renewed on 401). Renewing it here
    // rotated the refresh cookie for nothing, and a page load at that moment signed the user out.
    if (!hasAccessToken() && !(await restoreSession())) {
      router.replace(`/${locale}/login`);
      return;
    }
    const me = await api<Me>('/v1/me');
    const pendingKey = `bp.onboarding.${me.user.id}`;
    const pending = onboarding ? remember(pendingKey) : null;
    const org =
      me.organizations.find((o) => o.id === pending && o.role === 'owner') ??
      me.organizations.find((o) => o.id === remember('bp.org')) ??
      me.organizations[0];
    if (onboarding) {
      // Only an owner can resume an empty company. Other roles may simply have no visible branches.
      let company: Onboarding['company'] = null;
      if (org?.role === 'owner') {
        const path = `/v1/organizations/${org.id}`;
        const locations = await api<Location[]>(`${path}/locations`);
        if (!locations.length) company = await api<Organization>(path);
        else if (org.id === pending) {
          // The location was saved but the browser missed the response.
          remember('bp.org', org.id);
          remember(pendingKey, null);
          router.replace(`/${locale}/app/calendar`);
          return;
        }
      }
      setSetup({
        company,
        // The API scopes keys by user and route. Two tabs starting from the same
        // account share the write, while a later, deliberate new company gets a new key.
        creationKey: `onboarding-${me.organizations.at(-1)?.id ?? 'first'}`,
        rememberCompany: (id) => {
          if (id) remember('bp.org', id);
          remember(pendingKey, id);
        },
      });
      return;
    }
    const noSalon = () => {
      setPanelOnly(me.isPlatformAdmin);
      if (panel && me.isPlatformAdmin) return;
      router.replace(`/${locale}/app/${me.isPlatformAdmin ? 'admin/sellers' : 'onboarding'}`);
    };
    if (!org) {
      noSalon();
      return;
    }
    remember('bp.org', org.id);
    const [locations, perms] = await Promise.all([
      api<Location[]>(`/v1/organizations/${org.id}/locations`),
      api<PermissionCatalog>(`/v1/organizations/${org.id}/permissions`),
    ]);
    const location = locations.find((l) => l.id === remember('bp.loc')) ?? locations[0];
    if (!location) {
      noSalon();
      return;
    }
    setSetup(undefined);
    setPanelOnly(false);
    setValue({
      me,
      orgId: org.id,
      role: perms.me.role,
      access: perms.me.access,
      permissions: perms.me.permissions,
      locations,
      location,
    });
  }, [locale, onboarding, panel, router]);

  const open = useCallback(async () => {
    setFailure(undefined);
    try {
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        router.replace(`/${locale}/login`);
        return;
      }
      setFailure({ action: 'load', error });
    }
  }, [load, locale, router]);

  useEffect(() => {
    void open();
  }, [open]);

  const signOut = useCallback(async () => {
    setFailure(undefined);
    setValue(undefined);
    try {
      localStorage.removeItem('bp.org');
      localStorage.removeItem('bp.loc');
    } catch {
      // Storage can be disabled.
    }
    try {
      await api('/v1/auth/logout', { method: 'POST' });
      setAccessToken(null);
      router.replace(`/${locale}/login`);
    } catch (error) {
      setFailure({ action: 'logout', error });
    }
  }, [locale, router]);

  const full = useMemo<SessionValue | undefined>(
    () =>
      value && {
        ...value,
        setLocationId: (id: string) => {
          remember('bp.loc', id);
          const location = value.locations.find((l) => l.id === id);
          if (location) setValue({ ...value, location });
        },
        reload: load,
        signOut,
      },
    [value, load, signOut],
  );

  const words = useSalonWords(value?.location.timezone);

  if (failure) {
    const logout = failure.action === 'logout';
    return (
      <main className="narrow stack">
        <p role="alert">{errorText(t, failure.error)}</p>
        <button className="btn btn--block" onClick={logout ? signOut : open}>
          {logout ? t.common.signOut : t.common.retry}
        </button>
      </main>
    );
  }
  if (onboarding)
    return setup ? (
      <OnboardingContext.Provider value={setup}>{children}</OnboardingContext.Provider>
    ) : (
      <Spinner />
    );
  if (panel && panelOnly) {
    return <PanelOnlyContext.Provider value={signOut}>{children}</PanelOnlyContext.Provider>;
  }
  if (!full || !words) return <Spinner />;
  return (
    <I18nProvider locale={locale} t={words}>
      <SessionContext.Provider value={full}>{children}</SessionContext.Provider>
    </I18nProvider>
  );
}
