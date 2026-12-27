import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import type { BusinessApi } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';

function section<T>(
  fetch: (signal: AbortSignal) => Promise<T>,
  afterSave?: (previous: T | null, saved: T) => void,
  version?: (data: T) => number,
) {
  let value: T | null = null;
  let expires = 0;
  let invalidations = 0;
  let lastWrite = 0;
  let committed = 0;
  const onSaved = new Set<(data: T) => void>();
  const fresh = () => (Date.now() < expires ? value : null);
  // Service overrides can change without a program version bump. Keep save ordering on ties.
  const compareVersion = (data: T) =>
    version && value !== null ? version(data) - version(value) : 0;
  function publish(data: T) {
    value = data;
    expires = Date.now() + 30_000;
  }
  return {
    fresh,
    onSaved,
    invalidate() {
      invalidations++;
      expires = 0;
    },
    async read(signal: AbortSignal) {
      const cached = fresh();
      if (cached !== null) return cached;
      const start = committed;
      const generation = invalidations;
      try {
        const data = await withNetworkTimeout(fetch(signal), signal);
        const order = compareVersion(data);
        if (!signal.aborted && (order > 0 || (order === 0 && start === committed))) {
          publish(data);
          if (generation !== invalidations) expires = 0;
        }
        return value;
      } catch (error) {
        if (start !== committed) return value;
        throw error;
      }
    },
    async save(request: Promise<T>) {
      // A newer save supersedes this one even across screen remounts.
      const start = ++lastWrite;
      expires = 0;
      const saved = await request;
      if (start !== lastWrite) return false;
      committed = start;
      afterSave?.(value, saved);
      if (compareVersion(saved) < 0) return true;
      publish(saved);
      onSaved.forEach((listener) => listener(saved));
      return true;
    },
  };
}

function createSections(api: BusinessApi, { orgId, locationId }: SalonChoice) {
  const history = section((signal) => api.loyaltyTransactions(orgId, 100, signal));
  return {
    program: section(
      (signal) => api.loyaltyProgram(orgId, signal),
      (previous, saved) => {
        // Transactions can start immediately after activation, even from another device.
        if (previous?.enabled !== saved.enabled) history.invalidate();
      },
      (program) => program.version,
    ),
    history,
    services: section(async (signal) =>
      (await api.services(orgId, locationId, signal)).filter((s) => s.active),
    ),
    products: section(async (signal) => (await api.products(orgId, locationId, signal)).products),
    tiers: section(() => api.loyaltyTiers(orgId)),
    promos: section(() => api.loyaltyBonusRules(orgId)),
    team: section((signal) => api.staff(orgId, locationId, signal)),
  };
}

// A new sign-in creates new salon choices, even for the same location.
const bySalon = new WeakMap<SalonChoice, ReturnType<typeof createSections>>();
export function loyaltySections(api: BusinessApi, salon: SalonChoice) {
  let sections = bySalon.get(salon);
  if (!sections) {
    sections = createSections(api, salon);
    bySalon.set(salon, sections);
  }
  return sections;
}

// Keep the editor mounted during conflict recovery, but never submit the stale snapshot.
export function useLoyaltyLoad<T>(
  load: ReturnType<typeof section<T>>,
  t: Dictionary,
  label: string,
) {
  const [data, setData] = useState<T | null>(load.fresh);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  function refresh() {
    if (pending.current) return;
    load.invalidate();
    pending.current = true;
    setError(null);
    setRefreshing(true);
    setAttempt((n) => n + 1);
  }
  useEffect(() => {
    let active = true;
    pending.current = true;
    const controller = screenRead(refresh);
    load.onSaved.add(setData);
    void load
      .read(controller.signal)
      .then(
        (value) => {
          if (active) {
            setData(load.fresh() ?? value);
            setError(null);
          }
        },
        (cause) => {
          if (active) setError(errorText(cause, t));
        },
      )
      .finally(() => {
        if (active) {
          pending.current = false;
          setRefreshing(false);
        }
      });
    return () => {
      active = false;
      load.onSaved.delete(setData);
      controller.abort();
    };
  }, [load, attempt, t]);
  // The shared banner owns offline retry. Keep refreshNotice truthy to block stale sheet saves.
  const offline = error === '';
  const notice = offline ? (
    <></>
  ) : error ? (
    <>
      <ErrorText>{error}</ErrorText>
      <Button
        kind="secondary"
        label={t.day.refresh}
        a11yLabel={t.day.refresh + ' · ' + label}
        onPress={refresh}
      />
    </>
  ) : !data || refreshing ? (
    <Text>{t.loading}</Text>
  ) : null;
  return {
    data,
    commit: load.save,
    refresh,
    notice,
    blocked: !!notice,
    offline,
    initial: !data && !error,
  };
}
