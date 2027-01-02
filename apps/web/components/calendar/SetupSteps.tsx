'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { fill, useI18n } from '@/lib/i18n';
import type { Location, Service, Staff, WorkingHours } from '@/lib/types';

const STEPS = ['services', 'team', 'hours', 'legal', 'online'] as const;
type Step = (typeof STEPS)[number];

/** Where each step is done in the cabinet. */
const PAGES: Record<Step, string> = {
  services: 'services',
  team: 'team',
  hours: 'team',
  legal: 'settings?s=legal',
  online: 'online-booking?s=booking',
};

// Only a completed checklist or an explicit dismissal ends setup, even on a busy day.
export function SetupSteps({ base, userId }: { base: string; userId: string }) {
  const hideKey = `bp.setupHidden.${userId}.${base}`;
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(hideKey) === '1';
    } catch {
      return false;
    }
  });
  function hide() {
    setHidden(true);
    try {
      localStorage.setItem(hideKey, '1');
    } catch {
      // Storage is optional. The card stays closed for this view.
    }
  }
  const { t, locale } = useI18n();
  const s = t.firstSteps;
  const [steps, setSteps] = useState<{ step: Step; label: string; done: boolean }[] | null>(null);

  useEffect(() => {
    if (hidden) return;
    let alive = true;
    (async () => {
      const [location, services, staff] = await Promise.all([
        api<Location>(base),
        api<Service[]>(`${base}/services`),
        api<Staff[]>(`${base}/staff`),
      ]);
      const active = new Set(services.filter((x) => x.active).map((x) => x.id));
      const bookable = staff.filter((p) => p.active && p.serviceIds.some((id) => active.has(id)));
      let hours = bookable.length > 0;
      for (const person of bookable) {
        if (!alive) return;
        const h = await api<WorkingHours>(`${base}/staff/${person.id}/working-hours`);
        if (!h.weekly.some((d) => d.intervals.length > 0)) {
          hours = false;
          break;
        }
      }
      const done: Record<Step, boolean> = {
        services: active.size > 0,
        team: bookable.length > 0,
        hours,
        legal: !!location.legalReady,
        online: location.onlineBookingEnabled,
      };
      // A Polish salon has the base texts; they only need the company details.
      const label = (step: Step) =>
        step === 'legal' && location.country === 'PL' ? s.steps.company : s.steps[step];
      const visible = STEPS.filter(
        (step) => !(step === 'legal' && location.country === 'PL' && done.legal),
      );
      if (alive) setSteps(visible.map((step) => ({ step, label: label(step), done: done[step] })));
    })().catch(() => {
      if (alive) setSteps(null);
    });
    return () => {
      alive = false;
    };
  }, [base, s, hidden]);

  if (hidden || !steps || steps.every((x) => x.done)) return null;
  const left = steps.filter((x) => !x.done).length;
  return (
    <section className="setup-steps" aria-labelledby="setup-steps-title" data-testid="setup-steps">
      <h2 id="setup-steps-title">{s.title}</h2>
      <p className="muted">{fill(s.lead, { n: String(left) })}</p>
      <ol>
        {steps.map(({ step, label, done }) => (
          <li key={step} className={done ? 'is-done' : undefined}>
            <span>
              {done ? '✓ ' : ''}
              {label}
              <span className="visually-hidden"> — {done ? s.doneLabel : s.todoLabel}</span>
            </span>
            {!done ? (
              <Link
                href={`/${locale}/app/${PAGES[step]}`}
                className="btn btn--quiet btn--small"
                aria-label={`${s.go}: ${label}`}
              >
                {s.go}
              </Link>
            ) : null}
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn--quiet btn--small" onClick={hide}>
        {s.hide}
      </button>
    </section>
  );
}
