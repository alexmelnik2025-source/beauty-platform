import { SalonCurrencyContext } from './useSalonCountries';
import { OfflineBanner } from './OfflineBanner';
import { BusinessNetwork, OfflineError } from './network';
import { restoreSalonDrafts, FormDrafts } from './formDrafts';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { BusinessApi, type Locale } from './api';
import { API_URL } from './config';
import { errorText } from './errors';
import { DICTIONARIES } from './i18n';
import { CalendarNavigation } from './calendarNavigation';
import { DayScreen } from './screens/DayScreen';
import type { OrganizationAttempt } from './newSalon';
import {
  clearCompletedSalons,
  NewSalonScreen,
  type PendingOrganization,
} from './screens/NewSalonScreen';
import { SalonsScreen, type SalonChoice } from './screens/SalonsScreen';
import { SignInScreen } from './screens/SignInScreen';
import { readLocale, saveLocale, tokenStore } from './storage';
import { BusinessNetworkContext, Button, colors, ErrorText } from './ui';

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
  | { kind: 'day'; choices: Salon[]; salon: Salon };

const deviceName = `Business app (${Platform.OS})`;

/** Business app: sign-in with a code → choose the salon → the day calendar. */
export default function App() {
  const network = useMemo(() => new BusinessNetwork(), []);
  const notice = useSyncExternalStore(network.subscribe, network.snapshot, network.snapshot);
  const api = useMemo(
    () => new BusinessApi(API_URL, tokenStore, undefined, deviceName, network),
    [network],
  );
  const [locale, setLocale] = useState<Locale>('pl');
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [pendingOrganization, setPendingOrganization] = useState<PendingOrganization | null>(null);
  const organizationAttempt = useRef<OrganizationAttempt | null>(null);
  const salonDrafts = useRef(new Map<string, Salon['drafts']>());
  const starting = useRef<Promise<void> | null>(null);
  const t = DICTIONARIES[locale];

  const applyLocale = useCallback(
    (locale: Locale) => {
      api.setRequestLocale(locale);
      setLocale(locale);
      if (typeof document !== 'undefined') document.documentElement.lang = locale;
    },
    [api],
  );
  const chooseLocale = useCallback(
    (language: Locale) => {
      applyLocale(language);
      void saveLocale(language);
    },
    [applyLocale],
  );
  const updateCurrency = useCallback((locationId: string, currency: string) => {
    setStage((current) => {
      if (
        current.kind !== 'day' ||
        current.salon.locationId !== locationId ||
        current.salon.currency === currency
      )
        return current;
      const salon = { ...current.salon, currency };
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
        if (!api.signedIn && !(await api.restore())) {
          setStage({ kind: 'signIn' });
          return;
        }
        restoring = false;
        const me = await api.me();
        const choices: Salon[] = [];
        const userId = me.user?.id;
        for (const org of me.organizations) {
          for (const location of await api.locations(org.id)) {
            const scope = userId && JSON.stringify([userId, org.id, location.id]);
            let drafts = scope ? salonDrafts.current.get(scope) : undefined;
            if (!drafts) {
              drafts = await restoreSalonDrafts(userId, org.id, location.id);
              if (scope) salonDrafts.current.set(scope, drafts);
            }
            choices.push({
              orgId: org.id,
              orgName: org.name,
              role: org.role,
              locationId: location.id,
              locationName: location.name,
              city: location.city,
              currency: location.currency,
              timeZone: location.timezone ?? 'Europe/Warsaw',
              drafts,
            });
          }
        }
        await clearCompletedSalons(
          choices.filter((choice) => choice.role === 'owner').map((choice) => choice.orgId),
        );
        const only = choices.length === 1 ? choices[0] : undefined;
        setStage(only ? { kind: 'day', choices, salon: only } : { kind: 'salons', choices });
      } catch (error) {
        setStage(!restoring && !api.signedIn ? { kind: 'signIn' } : { kind: 'failed', error });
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

  const signOut = useCallback(async () => {
    const results = await Promise.allSettled([
      api.signOut(),
      ...Array.from(salonDrafts.current.values(), (drafts) => drafts.discard()),
    ]);
    salonDrafts.current.clear();
    organizationAttempt.current = null;
    setPendingOrganization(null);
    setStage({
      kind: 'signIn',
      failedLogout: results.some((result) => result.status === 'rejected'),
    });
  }, [api]);

  const openFreshSalonList = useCallback(() => {
    setPendingOrganization(null);
    return start();
  }, [start]);

  return (
    <BusinessNetworkContext.Provider value={network}>
      <SafeAreaProvider>
        <KeyboardAvoidingView
          style={styles.root}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <SafeAreaView style={styles.root}>
            <StatusBar style="dark" />
            <View style={styles.content}>
              <OfflineBanner
                t={t}
                notice={
                  stage.kind === 'failed' && stage.error instanceof OfflineError
                    ? { retry: start }
                    : notice
                }
              />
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
                <FormDrafts store={stage.salon.drafts}>
                  <CalendarNavigation timeZone={stage.salon.timeZone}>
                    <SalonCurrencyContext.Provider value={updateCurrency}>
                      <DayScreen
                        api={api}
                        t={t}
                        locale={locale}
                        salon={stage.salon}
                        timeZone={stage.salon.timeZone}
                        canChangeSalon={stage.choices.length > 1}
                        onChangeSalon={() => setStage({ kind: 'salons', choices: stage.choices })}
                        onSignOut={signOut}
                        onLocale={chooseLocale}
                      />
                    </SalonCurrencyContext.Provider>
                  </CalendarNavigation>
                </FormDrafts>
              )}
            </View>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </BusinessNetworkContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' },
});
