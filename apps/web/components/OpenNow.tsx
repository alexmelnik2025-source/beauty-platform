'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { openStatus, openStatusText, salonNow } from '@/lib/open-status';
import type { PublicLocation, PublicSalonDirectory } from '@/lib/types';
import { salonTag } from '@/lib/us';

/**
 * Tasks 363–364: "Otwarte · do 20:00" / "Zamknięte · otwarcie o 10:00" / "Zamknięte" on a salon
 * card (catalogue, home page) — today's real hours of the salon, in its time zone. Render it only
 * in the browser (cards are loaded there), so the time is the reader's "now".
 */
export function OpenNow({
  salon,
}: {
  salon: Pick<PublicSalonDirectory['items'][number], 'slug' | 'timezone' | 'todayHours'>;
}) {
  const { t, locale } = useI18n();
  const { slug, timezone, todayHours } = salon;
  const [snapshot, setSnapshot] = useState<{
    now: ReturnType<typeof salonNow>;
    intervals: typeof todayHours;
  } | null>(() => ({
    now: salonNow(timezone),
    intervals: todayHours,
  }));
  useEffect(() => {
    let active = true;
    let timer: number;
    let hours = { date: salonNow(timezone).date, intervals: todayHours };
    // Directory results are refreshed by their parent. Other cards can
    // outlive the local date of the undated intervals they received.
    async function update() {
      const now = salonNow(timezone);
      if (hours.date !== now.date) {
        try {
          const location = await api<PublicLocation>(`/v1/public/locations/${slug}`, {
            auth: false,
          });
          if (!active) return;
          hours = location.todayHours;
        } catch {
          // Retry next minute without reusing yesterday's schedule.
        }
      }
      if (!active) return;
      setSnapshot(hours.date === now.date ? { now, intervals: hours.intervals } : null);
      timer = window.setTimeout(update, 60000);
    }
    void update();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [slug, timezone, todayHours]);
  if (!snapshot) return null;
  const { now, intervals } = snapshot;
  const status = openStatus({ date: now.date, intervals }, [], now);
  return (
    <span className="open-status small" data-open={status.kind === 'open' ? 'true' : 'false'}>
      {openStatusText(status, t.profile, () => '', salonTag(locale, timezone))}
    </span>
  );
}
