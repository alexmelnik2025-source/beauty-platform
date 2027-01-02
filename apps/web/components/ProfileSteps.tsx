'use client';
import { useEffect, useState } from 'react';
import styles from './ProfileSteps.module.css';
import { useSession } from '@/components/Session';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

const pages = {
  cover: 'settings?s=salon#salon-photos',
  salon: 'settings?s=salon#salon-photos',
  description: 'settings?s=salon#salon-description',
  address: 'settings?s=salon#salon-address',
  hours: 'team?profile=hours',
  services: 'services?profile=services',
  portraits: 'team?profile=portraits',
  images: 'services?profile=images',
  portfolio: 'team?profile=portfolio',
} as const;
type Step = keyof typeof pages;
export function ProfileSteps({
  base,
  home = false,
  version,
}: {
  base: string;
  home?: boolean;
  version?: number;
}) {
  const { t, locale } = useI18n();
  const { country } = useSession().location;
  const [steps, setSteps] = useState<Record<Step, boolean> | null>(null);
  useEffect(() => {
    let latest = 0;
    const refresh = () => {
      const request = ++latest;
      api<Record<Step, boolean>>(`${base}/photos/profile`)
        .then((next) => {
          if (request === latest) setSteps(next);
        })
        .catch(() => {
          if (request === latest) setSteps(null);
        });
    };
    refresh();
    window.addEventListener('salon-photos-changed', refresh);
    return () => {
      latest++;
      window.removeEventListener('salon-photos-changed', refresh);
    };
  }, [base, version]);
  if (!steps) return null;
  const keys = Object.keys(pages) as Step[];
  const pending = keys.filter((key) => !steps[key]);
  if (!pending.length) return null;
  const completed = keys.filter((key) => steps[key]);
  const percent = Math.round((100 * completed.length) / keys.length);
  const labels = t.salonProfile;
  const heading = `${labels.profileLabel}: ${percent}${country === 'US' ? '%' : ' %'}`;
  const progress = <progress aria-label={labels.profileLabel} value={percent} max={100} />;
  const list = (
    <>
      <ul>
        {pending.map((key) => (
          <li key={key}>
            <a className={styles.row} href={`/${locale}/app/${pages[key]}`}>
              <span className={styles.circle} aria-hidden="true" />
              <span>{labels[key]}</span>
              <span className={styles.action}>
                {labels.addStep} <span aria-hidden="true">›</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {completed.length > 0 && (
        <details className={styles.completed}>
          <summary>
            {labels.completed}: {completed.length} <span aria-hidden="true">▸</span>
          </summary>
          <ul>
            {completed.map((key) => (
              <li key={key}>
                <span className={styles.check} aria-hidden="true">
                  ✓
                </span>
                {labels[key]}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
  return (
    <section
      className={home ? `${styles.card} ${styles.calendar}` : styles.card}
      aria-label={labels.title}
    >
      {home ? (
        <details>
          <summary className={styles.calendarSummary}>
            <span className={styles.heading}>{heading}</span>
            {progress}
          </summary>
          {list}
        </details>
      ) : (
        <>
          <h2 className={styles.heading}>{heading}</h2>
          {progress}
          {list}
        </>
      )}
    </section>
  );
}
