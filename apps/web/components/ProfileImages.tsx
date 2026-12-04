'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { PHOTO_ACCEPT, shrinkPhoto } from '@/lib/photos';
import type { Service } from '@/lib/types';
import { ErrorBox } from './ui';

export function ServiceImage({ base, service }: { base: string; service: Service }) {
  const { t } = useI18n();
  const [url, setUrl] = useState(service.photoUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(file?: File) {
    setBusy(true);
    setError('');
    try {
      const path = `${base}/photos/services/${service.id}`;
      if (file) {
        await api(path, { method: 'PUT', file: await shrinkPhoto(file, 1000) });
        setUrl((await api<Service>(`${base}/services/${service.id}`)).photoUrl);
      } else {
        await api(path, { method: 'DELETE' });
        setUrl(null);
      }
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="field">
      {url && <img width="80" height="80" src={url} alt={service.name} />}
      <label className="btn btn--quiet">
        {url ? t.photos.change : t.photos.staffAdd}
        <input
          className="visually-hidden"
          type="file"
          accept={PHOTO_ACCEPT}
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void change(file);
          }}
        />
      </label>
      {url && (
        <button className="link-btn" type="button" disabled={busy} onClick={() => void change()}>
          {t.photos.remove}
        </button>
      )}
      <ErrorBox>{error}</ErrorBox>
    </div>
  );
}

interface Work {
  id: string;
  url: string;
  caption: string;
  serviceName: string;
}
export function PortfolioEditor({
  base,
  staffId,
  services,
}: {
  base: string;
  staffId: string;
  services: { id: string; name: string }[];
}) {
  const { t } = useI18n();
  const path = `${base}/photos/portfolio/${staffId}`;
  const [works, setWorks] = useState<Work[]>([]);
  const [caption, setCaption] = useState('');
  const [service, setService] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<Work[]>(path)
      .then((rows) => {
        if (active) setWorks(rows);
      })
      .catch((err) => {
        if (active) setError(errorText(t, err));
      });
    return () => {
      active = false;
    };
  }, [path, t]);
  const selected = service || services[0]?.id || '';
  async function edit(action: File | string) {
    setError('');
    setBusy(true);
    try {
      if (typeof action === 'string') {
        await api(`${path}/${action}`, { method: 'DELETE' });
        setWorks((rows) => rows.filter((r) => r.id !== action));
      } else {
        await api(`${path}?${new URLSearchParams({ serviceId: selected, caption })}`, {
          method: 'POST',
          file: await shrinkPhoto(action, 1600),
        });
        setCaption('');
        setWorks(await api<Work[]>(path));
      }
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="section">
      <h3 id="profile-portfolio">{t.salonProfile.portfolio}</h3>
      <span>{works.length} / 20</span>
      {works.map((w) => (
        <figure key={w.id}>
          <img loading="lazy" width="72" src={w.url} alt={w.caption} />
          <figcaption>
            {w.caption} · {w.serviceName}
          </figcaption>
          <button
            type="button"
            className="link-btn"
            disabled={busy}
            onClick={() => void edit(w.id)}
          >
            {t.photos.remove}
          </button>
        </figure>
      ))}
      {works.length < 20 && (
        <>
          <label className="field">
            {t.salonProfile.service}
            <select disabled={busy} value={selected} onChange={(e) => setService(e.target.value)}>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t.salonProfile.caption}
            <input
              maxLength={200}
              disabled={busy}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
          </label>
          <label className="btn btn--quiet">
            {t.salonProfile.addWork}
            <input
              className="visually-hidden"
              type="file"
              accept={PHOTO_ACCEPT}
              disabled={busy || !selected || !caption.trim()}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void edit(file);
              }}
            />
          </label>
        </>
      )}
      <ErrorBox>{error}</ErrorBox>
    </section>
  );
}
