'use client';
import { useEffect, useState } from 'react';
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
  const percent = Math.round((100 * keys.filter((key) => steps[key]).length) / keys.length);
  if (home && percent === 100) return null;
  return (
    <details className="setup-steps" open={!home || undefined}>
      <summary>
        <strong>{t.salonProfile.title}</strong> · {percent}%
      </summary>
      <ul>
        {keys.map((key) => (
          <li key={key}>
            <a href={`/${locale}/app/${pages[key]}`}>
              <span aria-hidden="true">{steps[key] ? '✓' : '○'} </span>
              {t.salonProfile[key]}
              <span className="visually-hidden">
                {' '}
                — {steps[key] ? t.firstSteps.doneLabel : t.firstSteps.todoLabel}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
