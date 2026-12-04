'use client';

import { useId, useRef } from 'react';
import { appDeepLink, type StoreLinks } from '@/lib/install-banner';
import { useI18n } from '@/lib/i18n';

export function ProductAppChoice({ stores, slug }: { stores: StoreLinks; slug: string }) {
  const { t } = useI18n();
  const labels = t.salonProducts;
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  return (
    <>
      <button
        type="button"
        className="btn"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        {labels.chooseApp}
      </button>
      <dialog ref={dialog} aria-labelledby={title}>
        <div className="stack">
          <h3 id={title}>{labels.chooseApp}</h3>
          <p>{labels.appLead}</p>
          <a className="btn" href={appDeepLink({ slug, salonName: '' })}>
            {labels.openApp}
          </a>
          {stores.appStoreUrl && (
            <a className="btn btn--quiet" href={stores.appStoreUrl}>
              App Store
            </a>
          )}
          {stores.playStoreUrl && (
            <a className="btn btn--quiet" href={stores.playStoreUrl}>
              Google Play
            </a>
          )}
          <button type="button" className="link-btn" onClick={() => dialog.current?.close()}>
            {t.installBanner.close}
          </button>
        </div>
      </dialog>
    </>
  );
}
