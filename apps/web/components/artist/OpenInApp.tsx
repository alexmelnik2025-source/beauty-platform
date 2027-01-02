'use client';

import { useI18n } from '@/lib/i18n';
import {
  androidIntentLink,
  appDeepLink,
  type BookingPlace,
  type StoreLinks,
} from '@/lib/install-banner';

/**
 * "Otwórz w aplikacji VIBNI": the installed client app opens at this specialist; without it, the
 * store page. Shown only once the app is in a store (before that the link would do nothing).
 */
export function OpenInApp({ place, stores }: { place: BookingPlace; stores: StoreLinks }) {
  const { t } = useI18n();
  const store = (stores.appStoreUrl ?? stores.playStoreUrl)!;
  return (
    <p style={{ margin: 0, textAlign: 'center' }}>
      <a
        className="link-btn"
        style={{ display: 'inline-block', padding: '12px 8px', fontWeight: 600 }}
        href={store}
        rel="noopener"
        onClick={(event) => {
          const android = /Android/i.test(navigator.userAgent);
          const ios =
            /iPhone|iPad|iPod/.test(navigator.userAgent) ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
          const intent = android ? androidIntentLink(place, stores) : null;
          if (intent) {
            // Android goes to Google Play by itself when the app is not installed.
            event.currentTarget.href = intent;
            return;
          }
          // A computer has no app: the store page tells where to get it.
          if (!ios || !stores.appStoreUrl) return;
          event.preventDefault();
          window.location.href = appDeepLink(place);
          // Still here after a moment: the app is not on this phone.
          window.setTimeout(() => {
            if (!document.hidden) window.location.href = stores.appStoreUrl!;
          }, 1500);
        }}
      >
        {t.artist.openApp} <span aria-hidden="true">›</span>
      </a>
    </p>
  );
}
