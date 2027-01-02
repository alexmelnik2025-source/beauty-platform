import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { NotificationResponse } from 'expo-notifications';
import type { ClientApi, Locale } from './api';
import { DICTIONARIES } from './i18n';

// Visit notifications from CLIENT_PUSH_TYPES. Older payloads omit the type.
const visitTypes = new Set([
  'client_confirmation',
  'client_awaiting_approval',
  'client_reminder_days',
  'client_reminder',
  'client_rescheduled',
  'client_changed',
  'client_cancelled',
  'visit_summary',
]);

export function appointmentFromPush(data: unknown): string | null {
  if (!data || typeof data !== 'object' || !('appointmentId' in data)) return null;
  if ('type' in data && (typeof data.type !== 'string' || !visitTypes.has(data.type))) return null;
  return typeof data.appointmentId === 'string' ? data.appointmentId.trim() || null : null;
}

export function waitlistEntryFromPush(data: unknown): string | null {
  if (
    !data ||
    typeof data !== 'object' ||
    !('type' in data) ||
    data.type !== 'waitlist_offer' ||
    !('waitlistEntryId' in data)
  )
    return null;
  return typeof data.waitlistEntryId === 'string' ? data.waitlistEntryId.trim() || null : null;
}

/**
 * The birthday gift and the "Refer a friend" reward (owner 26.12.2026): the push opens
 * "Moje bonusy", where the coupon or the bonuses are.
 * Returns the salon (organization) of the push, or '' when the push does not name it.
 */
export function bonusesFromPush(data: unknown): string | null {
  if (
    !data ||
    typeof data !== 'object' ||
    !('type' in data) ||
    (data.type !== 'birthday_gift' && data.type !== 'referral_reward')
  )
    return null;
  return 'organizationId' in data && typeof data.organizationId === 'string'
    ? data.organizationId.trim()
    : '';
}

/** A gift voucher paid for at the salon: the push opens the vouchers in the wallet. */
export function voucherFromPush(data: unknown): boolean {
  return (
    typeof data === 'object' && data !== null && 'type' in data && data.type === 'voucher_paid'
  );
}

/** "Somebody is free" for a search that had found nobody: the push opens that search. */
export function searchAlertFromPush(data: unknown): string | null {
  if (
    !data ||
    typeof data !== 'object' ||
    !('type' in data) ||
    data.type !== 'search_alert' ||
    !('searchAlertId' in data)
  )
    return null;
  return typeof data.searchAlertId === 'string' ? data.searchAlertId.trim() || null : null;
}

/** N25: a specialist asks to show a photo of the visit; the push opens that request. */
export function invibConsentFromPush(data: unknown): string | null {
  if (
    !data ||
    typeof data !== 'object' ||
    !('type' in data) ||
    data.type !== 'invib_consent' ||
    !('invibWorkId' in data)
  )
    return null;
  return typeof data.invibWorkId === 'string' ? data.invibWorkId.trim() || null : null;
}

export function useClientPush(
  api: ClientApi,
  personId: string | null,
  locale: Locale,
  open: (id: string) => void,
  openOffer: (id: string) => void,
  openBonuses: (organizationId: string) => void = () => undefined,
  openVouchers: () => void = () => undefined,
  openSearch: (alertId: string) => void = () => undefined,
  openConsent: (workId: string) => void = () => undefined,
) {
  const [device, setDevice] = useState<{ personId: string; token: string } | null>(null);
  const prompted = useRef(false);
  const writes = useRef(Promise.resolve());
  const openVisit = useEffectEvent(open);
  const showOffer = useEffectEvent(openOffer);
  const showBonuses = useEffectEvent(openBonuses);
  const showVouchers = useEffectEvent(openVouchers);
  const showSearch = useEffectEvent(openSearch);
  const showConsent = useEffectEvent(openConsent);
  const labels = useEffectEvent(() => DICTIONARIES[locale].visits);

  useEffect(() => {
    if (!personId || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return;
    let active = true;
    let stopPresentation: (() => void) | undefined;
    let subscription: { remove(): void } | undefined;
    async function start(id: string) {
      const notifications = await import('expo-notifications');
      if (!active) return;
      notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      });
      stopPresentation = () => notifications.setNotificationHandler(null);
      const handled = new Set<string>();
      function tapped(response: NotificationResponse | null) {
        if (!active || !response) return;
        const request = response.notification?.request;
        notifications.clearLastNotificationResponse();
        if (
          !request?.content ||
          typeof request.identifier !== 'string' ||
          !request.identifier.trim() ||
          handled.has(request.identifier)
        )
          return;
        handled.add(request.identifier);
        const appointment = appointmentFromPush(request.content.data);
        const entry = waitlistEntryFromPush(request.content.data);
        const gift = bonusesFromPush(request.content.data);
        const search = searchAlertFromPush(request.content.data);
        const consent = invibConsentFromPush(request.content.data);
        if (entry) showOffer(entry);
        else if (consent) showConsent(consent);
        else if (search) showSearch(search);
        else if (gift !== null) showBonuses(gift);
        else if (voucherFromPush(request.content.data)) showVouchers();
        else if (appointment) openVisit(appointment);
      }
      subscription = notifications.addNotificationResponseReceivedListener(tapped);
      tapped(notifications.getLastNotificationResponse());

      const copy = labels();
      const permission = await notifications.getPermissionsAsync();
      if (!permission.granted) {
        const key = 'beauty.client.push.prompted';
        if (
          !permission.canAskAgain ||
          prompted.current ||
          (await SecureStore.getItemAsync(key)) ||
          !active
        )
          return;
        const accepted = new Promise<boolean>((resolve) =>
          Alert.alert(copy.pushTitle, copy.pushMessage, [
            { text: copy.pushLater, style: 'cancel', onPress: () => resolve(false) },
            { text: copy.pushAllow, onPress: () => resolve(true) },
          ]),
        );
        // Remember the displayed prompt even if the session changes during the write.
        prompted.current = true;
        void SecureStore.setItemAsync(key, '1').catch(() => undefined);
        if (!(await accepted) || !active) return;
      }
      if (!active) return;
      if (Platform.OS === 'android') {
        await notifications.setNotificationChannelAsync('default', {
          name: copy.pushTitle,
          importance: notifications.AndroidImportance.DEFAULT,
        });
      }
      if (
        !active ||
        (!permission.granted && !(await notifications.requestPermissionsAsync()).granted)
      )
        return;
      if (!active) return;
      const { data: token } = await notifications.getExpoPushTokenAsync({
        projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID,
      });
      if (active && typeof token === 'string' && token.trim()) setDevice({ personId: id, token });
    }
    void start(personId).catch(() => undefined);
    return () => {
      active = false;
      subscription?.remove();
      stopPresentation?.();
      setDevice(null);
    };
  }, [personId]);

  useEffect(() => {
    const platform = Platform.OS;
    if (!device || device.personId !== personId || (platform !== 'ios' && platform !== 'android'))
      return;
    let active = true;
    writes.current = writes.current
      .then(async () => {
        if (active && api.signedIn) await api.registerPushDevice(device.token, platform, locale);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, device, locale, personId]);
}
