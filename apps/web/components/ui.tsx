'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { DASHBOARD_LOCALES, LOCALES, useI18n } from '@/lib/i18n';

export function Wordmark({ href }: { href?: string }) {
  const { locale } = useI18n();
  return (
    <Link href={href ?? `/${locale}`} className="wordmark" aria-label="GESTALT">
      GESTALT
    </Link>
  );
}

/**
 * Owner 26.11.2026: on every page the language is one compact "PL ▾" that opens the list of the
 * other languages (the public pages offer all of them, the salon dashboard only its fully
 * translated ones); `query` (e.g. "?embed=1") is kept. Ukrainian is "UA".
 */
export function LanguageSwitch({
  query = '',
  onLanguage,
}: {
  query?: string;
  /**
   * Called just before the language changes without reloading the page, so that a form can hand
   * what was typed over to its new copy. Without it the links reload the page.
   */
  onLanguage?: () => void;
}) {
  const { locale, t } = useI18n();
  const pathname = usePathname() ?? `/${locale}`;
  const rest = pathname.replace(/^\/[a-z]{2}(?=\/|$)/, '');
  const dashboard =
    /^\/(app|login|register|verify-email|forgot-password|reset-password|invite)(\/|$)/.test(rest);
  const code = (l: string) => (l === 'uk' ? 'UA' : l.toUpperCase());
  return (
    <details className="lang-menu lang-menu--start">
      <summary aria-label={`${t.common.language}: ${code(locale)}`}>
        {code(locale)} <span aria-hidden="true">▾</span>
      </summary>
      <nav
        className={dashboard ? 'lang-menu__list' : 'lang-menu__list lang-menu__list--all'}
        aria-label={t.common.language}
      >
        {(dashboard ? DASHBOARD_LOCALES : LOCALES).map((l) => {
          const link = {
            href: `/${l}${rest}${query}`,
            'aria-current': l === locale,
            lang: l,
            children: code(l),
          };
          return onLanguage ? (
            <Link
              key={l}
              {...link}
              prefetch={false}
              onNavigate={l === locale ? undefined : onLanguage}
            />
          ) : (
            <a key={l} {...link} />
          );
        })}
      </nav>
    </details>
  );
}

/**
 * Task Q6: the cabinet's language as one compact choice in its header — "PL ▾" opens the list of
 * the dashboard's languages (Ukrainian is "UA"). The same links as `LanguageSwitch`, folded.
 */
export function LanguageMenu() {
  const { locale, t } = useI18n();
  const pathname = usePathname() ?? `/${locale}`;
  const rest = pathname.replace(/^\/[a-z]{2}(?=\/|$)/, '');
  const code = (l: string) => (l === 'uk' ? 'UA' : l.toUpperCase());
  return (
    <details className="lang-menu">
      <summary aria-label={`${t.common.language}: ${code(locale)}`}>
        {code(locale)} <span aria-hidden="true">▾</span>
      </summary>
      <nav className="lang-menu__list" aria-label={t.common.language}>
        {DASHBOARD_LOCALES.map((l) => (
          <a key={l} href={`/${l}${rest}`} aria-current={l === locale} lang={l}>
            {code(l)}
          </a>
        ))}
      </nav>
    </details>
  );
}

export function Spinner({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="center" role="status">
      <div className="spinner" />
      <span className="visually-hidden">{label ?? t.common.loading}</span>
    </div>
  );
}

/** Task Q5/Q6/Q7: an error next to its own field — a red frame, "!" and a short line under it. */
export function FieldError({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <small id={id} className="field-error" role="alert">
      {text}
    </small>
  );
}

export function ErrorBox({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="alert" role="alert">
      {children}
    </div>
  );
}

/** What could not be loaded, with "Spróbuj ponownie" — no connection is not "not found". */
export function RetryBox({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  const { t } = useI18n();
  if (!children) return null;
  return (
    <>
      <ErrorBox>{children}</ErrorBox>
      <button type="button" className="btn btn--quiet" onClick={onRetry}>
        {t.common.retry}
      </button>
    </>
  );
}

/** What Tab can reach inside a sheet. */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Side panel on a computer, bottom sheet on a phone. Escape and the backdrop close it;
 * focus moves into the panel when it opens, Tab stays inside, and closing returns the focus.
 */

export function Sheet({
  title,
  onClose,
  children,
  footer,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // The latest onClose, so a parent re-render does not move the focus back to the sheet.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    // Task 230: keyboard — focus goes into the sheet, Tab stays inside it, Escape closes it,
    // and the focus returns to what opened it (e.g. the visit in the calendar).
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const sheet = ref.current;
    sheet?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close.current();
        return;
      }
      if (e.key !== 'Tab' || !sheet) return;
      const active = document.activeElement;
      // Another sheet on top of this one keeps its own focus.
      if (active && active !== document.body && !sheet.contains(active)) return;
      const items = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.getClientRects().length > 0,
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      // A disabled submit button can still be active until the browser blurs it to body.
      if (active === document.body || active?.matches(':disabled')) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === sheet)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={ref}
      >
        <div className="sheet-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t.common.close}>
            ✕
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div className="sheet-foot">{footer}</div> : null}
      </div>
    </>
  );
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}
