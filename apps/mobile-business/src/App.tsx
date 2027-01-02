import { showFor } from './american';
import { preferenceWords } from './locales/preferenceWords';
import { SalonCurrencyContext } from './useSalonCountries';
import { OfflineBanner } from './OfflineBanner';
import {
  boundedRequest,
  BusinessNetwork,
  isAccessDenial,
  OfflineError,
  watchConnection,
} from './network';
import { clearMissingWebDrafts, draftKey } from './draftScopes';
import { restoreSalonDrafts, FormDrafts } from './formDrafts';
import { StatusBar } from 'expo-status-bar';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ActivityIndicator, AppState, KeyboardAvoidingView, Platform, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, BusinessApi, type Locale } from './api';
import { forgetSalonReads } from './salonReadCache';
import { samePermissions } from './rights';
import { API_URL } from './config';
import { errorText } from './errors';
import { DICTIONARIES } from './i18n';
import { CalendarNavigation } from './calendarNavigation';
import { DayScreen } from './screens/DayScreen';
import { SettleGate } from './screens/SettleGate';
import type { OrganizationAttempt } from './newSalon';
import {
  clearCompletedSalons,
  NewSalonScreen,
  type PendingOrganization,
} from './screens/NewSalonScreen';
import { SalonsScreen, type SalonChoice } from './screens/SalonsScreen';
import { SignInScreen } from './screens/SignInScreen';
import {
  readLocale,
  readOpenTheme,
  readTheme,
  reconcileNativeDrafts,
  saveLocale,
  saveOpenTheme,
  saveTheme,
  tokenStore,
} from './storage';
import { setTheme } from './colors';
import { applyDeviceTheme } from './deviceTheme';
import { ThemeContext } from './themeChoice';
import type { ThemeName } from './palette';
import { BusinessNetworkContext, Button, colors, ErrorText } from './ui';
import { themedStyles } from './theme';

type Salon = SalonChoice & {
  timeZone: string;
  drafts: Awaited<ReturnType<typeof restoreSalonDrafts>>;
};

type Stage =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'signIn'; failedLogout?: boolean }
  | { kind: 'salons'; choices: Salon[] }
  | { kind: 'newSalon'; choices: Salon[] }
  | { kind: 'day'; choices: Salon[]; salon: Salon; accessVersion?: number };

const deviceName = `Business app (${Platform.OS})`;

// Opening the app, signing in and out have no screen of their own that could offer a retry.
// A token renewal is not here: its late answer still carries the only valid token.
const accountRequest = /\/v1\/(me|auth\/(logout|code|code\/verify))$/;
const salonList = /\/v1\/organizations\/[^/]+\/locations$/;
function appFetch(url: string, init?: RequestInit): Promise<Response> {
  const request = fetch(url, init);
  return accountRequest.test(url) || (init?.method === 'GET' && salonList.test(url))
    ? boundedRequest(request)
    : request;
}

/** Business app: sign-in with a code → choose the salon → the day calendar. */
export default function App() {
  const network = useMemo(() => new BusinessNetwork(), []);
  const notice = useSyncExternalStore(network.subscribe, network.snapshot, network.snapshot);
  const [locale, setLocale] = useState<Locale>('pl');
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [pendingOrganization, setPendingOrganization] = useState<PendingOrganization | null>(null);
  const organizationAttempt = useRef<OrganizationAttempt | null>(null);
  const salonDrafts = useRef(new Map<string, Salon['drafts']>());
  const erasing = useRef<Promise<unknown> | null>(null);
  const starting = useRef<Promise<void> | null>(null);
  const storageFailed = useRef(false);
  const loggingOut = useRef<Promise<void> | null>(null);
  const api: BusinessApi = useMemo(
    () =>
      new BusinessApi(
        API_URL,
        {
          get: tokenStore.get,
          set(value) {
            // Only a rejected refresh clears credentials during an active session.
            if (value === null && !loggingOut.current && !api.signedIn) {
              network.reset();
              organizationAttempt.current = null;
              setPendingOrganization(null);
              setStage((current) => ('choices' in current ? { kind: 'signIn' } : current));
            }
            return tokenStore.set(value);
          },
        },
        appFetch,
        deviceName,
        network,
      ),
    [network],
  );
  // Before any word, time or price is read: a salon in the USA has its own way.
  const open = stage.kind === 'day' ? stage.salon : undefined;
  showFor(open?.timeZone ?? null, locale, open?.country);
  const t = DICTIONARIES[locale];
  // Each person has their own colours on this device; nobody signed in — the usual ones.
  const [chosenTheme, setChosenTheme] = useState<ThemeName>(readOpenTheme);
  const [themeUnsaved, setThemeUnsaved] = useState(false);
  const person = useRef<string | undefined>(undefined);
  const signedOut = stage.kind === 'signIn';
  const theme = signedOut ? 'Classic' : chosenTheme;
  // Before any colour is read below.
  setTheme(theme);
  useLayoutEffect(() => applyDeviceTheme(colors.dark), [theme]);
  useEffect(() => {
    if (signedOut) void saveOpenTheme(null);
  }, [signedOut]);
  const themeChoice = useMemo(
    () => ({
      theme,
      unsaved: themeUnsaved,
      choose(next: ThemeName) {
        setChosenTheme(next);
        setThemeUnsaved(false);
        const userId = person.current;
        void (userId ? saveTheme(userId, next) : Promise.resolve(false)).then((saved) =>
          setThemeUnsaved(!saved),
        );
      },
    }),
    [theme, themeUnsaved],
  );

  const applyLocale = useCallback(
    (locale: Locale) => {
      api.setRequestLocale(locale);
      setLocale(locale);
      if (typeof document !== 'undefined') document.documentElement.lang = locale;
    },
    [api],
  );
  const [localeUnsaved, setLocaleUnsaved] = useState(false);
  const localeWrite = useRef(0);
  const chooseLocale = useCallback(
    (language: Locale) => {
      applyLocale(language);
      const attempt = ++localeWrite.current;
      setLocaleUnsaved(false);
      void saveLocale(language).then((saved) => {
        if (attempt === localeWrite.current) setLocaleUnsaved(!saved);
      });
    },
    [applyLocale],
  );
  const updateCurrency = useCallback((locationId: string, currency: string, country?: string) => {
    setStage((current) => {
      if (
        current.kind !== 'day' ||
        current.salon.locationId !== locationId ||
        (current.salon.currency === currency && current.salon.country === country)
      )
        return current;
      const salon = { ...current.salon, currency, country };
      return {
        ...current,
        salon,
        choices: current.choices.map((item) => (item === current.salon ? salon : item)),
      };
    });
  }, []);
  const start = useCallback(() => {
    if (starting.current) return starting.current;

    async function load() {
      let restoring = true;
      setStage((current) => (current.kind === 'loading' ? current : { kind: 'loading' }));
      try {
        // Retry joins the renewal that is still on its way.
        if (!api.signedIn && !(await boundedRequest(api.restore()))) {
          setStage({ kind: 'signIn' });
          return;
        }
        restoring = false;
        if (erasing.current) await erasing.current;
        const me = await api.me();
        const choices: Salon[] = [];
        const userId = me.user?.id;
        person.current = userId;
        const own = userId ? await readTheme(userId) : 'Classic';
        setThemeUnsaved(false);
        setChosenTheme(own);
        void saveOpenTheme(own);
        for (const org of me.organizations) {
          if (!org.id?.trim()) throw new Error('Missing organization id');
          const locations = await api.locations(org.id).catch((error: unknown) => {
            // Access may have ended between /me and the list of locations.
            if (isAccessDenial(error)) return [];
            throw error;
          });
          for (const location of locations) {
            if (!location.id?.trim()) throw new Error('Missing location id');
            const scope = userId && draftKey(userId, org.id, location.id);
            let drafts = scope ? salonDrafts.current.get(scope) : undefined;
            if (!drafts) {
              drafts = await restoreSalonDrafts(userId, org.id, location.id);
              if (scope) salonDrafts.current.set(scope, drafts);
            }
            choices.push({
              orgId: org.id,
              orgName: org.name ?? '',
              role: org.role,
              locationId: location.id,
              locationName: location.name ?? '',
              city: location.city ?? '',
              currency: location.currency,
              country: location.country,
              timeZone: location.timezone?.trim() || 'Europe/Warsaw',
              drafts,
            });
          }
        }
        if (userId) {
          const prefix = draftKey(userId) + '.';
          const allowed = choices.map(({ orgId, locationId }) =>
            draftKey(userId, orgId, locationId),
          );
          for (const [scope, store] of salonDrafts.current) {
            if (scope.startsWith(prefix) && !allowed.includes(scope)) {
              salonDrafts.current.delete(scope);
              await store.discard();
            }
          }
          if (Platform.OS === 'web') clearMissingWebDrafts(prefix, allowed);
          else await reconcileNativeDrafts(prefix, allowed);
        }
        await clearCompletedSalons(
          choices.filter((choice) => choice.role === 'owner').map((choice) => choice.orgId),
        );
        const only = choices.length === 1 ? choices[0] : undefined;
        setStage(only ? { kind: 'day', choices, salon: only } : { kind: 'salons', choices });
      } catch (error) {
        // The phone's storage may be locked for a moment. If it stays unreadable, sign in again.
        const unreadable =
          restoring && !(error instanceof ApiError || error instanceof OfflineError);
        const signedOut = restoring ? unreadable && storageFailed.current : !api.signedIn;
        storageFailed.current = unreadable;
        setStage(signedOut ? { kind: 'signIn' } : { kind: 'failed', error });
      }
    }

    starting.current = load().finally(() => {
      starting.current = null;
    });
    return starting.current;
  }, [api]);

  useEffect(() => {
    let active = true;
    void readLocale().then((language) => {
      if (active) {
        applyLocale(language);
        void start();
      }
    });
    return () => {
      active = false;
    };
  }, [applyLocale, start]);

  const startupOffline = stage.kind === 'failed' && stage.error instanceof OfflineError;
  useEffect(() => {
    if (!startupOffline && (!notice || notice.retrying)) return;
    const reconnect = startupOffline ? start : network.reconnect;
    if (Platform.OS !== 'web') return watchConnection(API_URL, reconnect);
    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, [network, notice, startupOffline, start]);

  const signOut = useCallback(() => {
    if (loggingOut.current) return loggingOut.current;
    loggingOut.current = Promise.allSettled([
      api.signOut(),
      ...Array.from(salonDrafts.current.values(), (drafts) => drafts.discard()),
    ]).then((results) => {
      loggingOut.current = null;
      salonDrafts.current.clear();
      organizationAttempt.current = null;
      setPendingOrganization(null);
      setStage({
        kind: 'signIn',
        failedLogout: results.some((result) => result.status === 'rejected'),
      });
    });
    return loggingOut.current;
  }, [api]);

  const salon = stage.kind === 'day' ? stage.salon : null;
  const choices = stage.kind === 'day' ? stage.choices : null;
  useLayoutEffect(() => {
    if (!salon || !choices) return;
    let pending: AbortController | undefined;
    const organization = `/v1/organizations/${encodeURIComponent(salon.orgId)}`;
    function lost(error: ApiError, removed: Salon[]) {
      if (network.access !== access || !api.signedIn) return;
      network.access = undefined;
      pending?.abort();
      network.reset();
      setStage({ kind: 'failed', error });

      // Unmount immediately, but do not restore the same keys until device writes finish.
      const stores = new Set(removed.map((item) => item.drafts));
      for (const item of removed) forgetSalonReads(item);
      for (const [scope, store] of salonDrafts.current) {
        if (stores.has(store)) salonDrafts.current.delete(scope);
      }
      erasing.current = Promise.allSettled([...stores].map((store) => store.discard()));
    }
    const access: NonNullable<BusinessNetwork['access']> = {
      organization,
      resource: organization + '/permissions',
      lost: (error) =>
        lost(
          error,
          choices.filter((item) => item.orgId === salon.orgId),
        ),
      async refresh() {
        if (pending || !api.signedIn) return;
        pending = new AbortController();
        const { signal } = pending;
        const initial = access.initial;
        // A temporary failure of one check must not hide a denial from the other.
        function checkDenial(error: unknown) {
          if (!signal.aborted && isAccessDenial(error)) access.lost?.(error);
        }
        try {
          const [catalog] = await Promise.all([
            api.permissions(salon.orgId, signal).catch(checkDenial),
            api.locations(salon.orgId, signal).then((locations) => {
              if (
                signal.aborted ||
                !Array.isArray(locations) ||
                locations.some((item) => typeof item?.id !== 'string' || !item.id.trim())
              )
                return;
              const available = new Set(locations.map((item) => item.id));
              if (available.has(salon.locationId)) return;
              lost(
                new ApiError(404, 'Location not found', 'NOT_FOUND'),
                choices.filter(
                  (item) => item.orgId === salon.orgId && !available.has(item.locationId),
                ),
              );
            }, checkDenial),
          ]);
          if (!catalog || !catalog.me || signal.aborted || !api.signedIn) return;
          const { me } = catalog;
          if (
            salon.role === me.role &&
            (!initial ||
              (initial.role === me.role && samePermissions(initial.permissions, me.permissions)))
          )
            return;

          // Close screens that may still hold data or actions from the old grants.
          setStage((current) => {
            if (current.kind !== 'day' || current.salon !== salon) return current;
            const updated = { ...salon, role: me.role };
            return {
              ...current,
              salon: updated,
              accessVersion: (current.accessVersion ?? 0) + 1,
              choices: current.choices.map((item) =>
                item === salon
                  ? updated
                  : item.orgId === salon.orgId
                    ? { ...item, role: me.role }
                    : item,
              ),
            };
          });
        } finally {
          if (pending?.signal === signal) pending = undefined;
        }
      },
    };
    network.access = access;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        pending?.abort();
        pending = undefined;
      }
      if (state === 'active') access.refresh();
    });
    return () => {
      network.access = undefined;
      pending?.abort();
      subscription.remove();
    };
  }, [api, network, salon, choices]);

  const openFreshSalonList = useCallback(() => {
    setPendingOrganization(null);
    return start();
  }, [start]);

  return (
    <ThemeContext.Provider value={themeChoice}>
      <BusinessNetworkContext.Provider value={network}>
        <SafeAreaProvider>
          <KeyboardAvoidingView
            style={styles.root}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <SafeAreaView style={styles.root}>
              <StatusBar style={colors.dark ? 'light' : 'dark'} />
              <View style={styles.content}>
                <OfflineBanner t={t} notice={startupOffline ? { retry: start } : notice} />
                {stage.kind === 'loading' ? (
                  notice ? null : (
                    <ActivityIndicator
                      style={{ marginTop: 80 }}
                      color={colors.ink}
                      accessibilityLabel={t.loading}
                      accessibilityState={{ busy: true }}
                    />
                  )
                ) : stage.kind === 'failed' ? (
                  stage.error instanceof OfflineError ? null : (
                    <View style={{ padding: 24, gap: 16 }}>
                      <ErrorText>{errorText(stage.error, t)}</ErrorText>
                      <Button label={t.day.refresh} onPress={start} />
                    </View>
                  )
                ) : stage.kind === 'signIn' ? (
                  <SignInScreen
                    api={api}
                    t={t}
                    locale={locale}
                    offlineBanner={!!notice}
                    failedLogout={stage.failedLogout}
                    onLocale={chooseLocale}
                    localeError={localeUnsaved ? preferenceWords[locale].language : undefined}
                    onSignedIn={openFreshSalonList}
                  />
                ) : stage.kind === 'salons' ? (
                  <SalonsScreen
                    t={t}
                    choices={stage.choices}
                    onSignOut={signOut}
                    onCreate={() => setStage({ kind: 'newSalon', choices: stage.choices })}
                    onChoose={(choice) => {
                      const salon = stage.choices.find((item) => item === choice);
                      if (salon) setStage({ kind: 'day', choices: stage.choices, salon });
                    }}
                  />
                ) : stage.kind === 'newSalon' ? (
                  <NewSalonScreen
                    api={api}
                    t={t}
                    locale={locale}
                    offlineBanner={!!notice}
                    organizationAttempt={organizationAttempt}
                    organization={pendingOrganization}
                    onOrganizationCreated={setPendingOrganization}
                    onCreated={openFreshSalonList}
                    onBack={() => setStage({ kind: 'salons', choices: stage.choices })}
                  />
                ) : (
                  <FormDrafts key={stage.accessVersion} store={stage.salon.drafts}>
                    <CalendarNavigation timeZone={stage.salon.timeZone}>
                      <SalonCurrencyContext.Provider value={updateCurrency}>
                        <SettleGate
                          t={t}
                          locale={locale}
                          salon={stage.salon}
                          timeZone={stage.salon.timeZone}
                          onChangeSalon={
                            stage.choices.length > 1
                              ? () => setStage({ kind: 'salons', choices: stage.choices })
                              : undefined
                          }
                          onSignOut={signOut}
                        >
                          <DayScreen
                            api={api}
                            t={t}
                            locale={locale}
                            salon={stage.salon}
                            timeZone={stage.salon.timeZone}
                            canChangeSalon={stage.choices.length > 1}
                            onChangeSalon={() =>
                              setStage({ kind: 'salons', choices: stage.choices })
                            }
                            onSignOut={signOut}
                            onLocale={chooseLocale}
                            localeError={
                              localeUnsaved ? preferenceWords[locale].language : undefined
                            }
                          />
                        </SettleGate>
                      </SalonCurrencyContext.Provider>
                    </CalendarNavigation>
                  </FormDrafts>
                )}
              </View>
            </SafeAreaView>
          </KeyboardAvoidingView>
        </SafeAreaProvider>
      </BusinessNetworkContext.Provider>
    </ThemeContext.Provider>
  );
}

const styles = themedStyles(() => ({
  root: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' },
}));
