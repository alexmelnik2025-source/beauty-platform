'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n';

export interface DraftDrink {
  key: string;
  id?: string;
  name: string;
  photoUrl: string | null;
  file?: File | null;
  error?: string;
}

function Thumbnail({ drink }: { drink: DraftDrink }) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!drink.file) return;
    const url = URL.createObjectURL(drink.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [drink.file]);
  const src = drink.file ? preview : drink.file === null ? null : drink.photoUrl;
  return src ? (
    <img src={src} width={44} height={44} style={{ objectFit: 'cover' }} alt="" />
  ) : (
    <span aria-hidden="true">☕</span>
  );
}

export function DrinkMenuEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: DraftDrink[];
  disabled: boolean;
  onChange: (rows: DraftDrink[]) => void;
}) {
  const { t } = useI18n();
  const update = (index: number, patch: Partial<DraftDrink>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, error: undefined, ...patch } : row)));
  const move = (index: number, step: number) => {
    const next = [...rows];
    next.splice(index + step, 0, ...next.splice(index, 1));
    onChange(next);
  };
  return (
    <fieldset className="field" disabled={disabled}>
      <legend>{t.wishes.drinksOffered}</legend>
      {rows.map((row, i) => (
        <div className="stack" key={row.key}>
          <label className="field">
            {t.services.name}
            <input
              aria-invalid={Boolean(row.error && !row.name.trim())}
              aria-describedby={row.error ? row.key + '-error' : undefined}
              required
              maxLength={30}
              value={row.name}
              onChange={(e) => update(i, { name: e.target.value })}
            />
          </label>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <Thumbnail drink={row} />
            <label>
              {row.photoUrl || row.file ? t.photos.change : t.photos.staffAdd}
              <input
                type="file"
                aria-invalid={Boolean(row.error && row.name.trim())}
                aria-describedby={row.error ? row.key + '-error' : undefined}
                accept="image/jpeg,image/webp"
                style={{ maxWidth: '100%' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (
                    !['image/jpeg', 'image/webp'].includes(file.type) ||
                    file.size > 2 * 1024 * 1024
                  )
                    update(i, { error: t.wishes.drinkPhotoLimit });
                  else update(i, { file });
                }}
              />
            </label>
            {(row.file || (row.photoUrl && row.file !== null)) && (
              <button type="button" onClick={() => update(i, { file: null })}>
                {t.photos.remove}
              </button>
            )}
            <button
              type="button"
              disabled={!i}
              aria-label={t.team.moveUp.replace('{name}', row.name)}
              onClick={() => move(i, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              disabled={i === rows.length - 1}
              aria-label={t.team.moveDown.replace('{name}', row.name)}
              onClick={() => move(i, 1)}
            >
              ↓
            </button>
            <button type="button" onClick={() => onChange(rows.filter((_, index) => index !== i))}>
              {t.actions.delete}
            </button>
          </div>
          {row.error && (
            <small className="field-error" id={row.key + '-error'} role="alert">
              {row.error}
            </small>
          )}
        </div>
      ))}
      <button
        className="btn btn--quiet"
        type="button"
        disabled={rows.length >= 12}
        onClick={() => onChange([...rows, { key: crypto.randomUUID(), name: '', photoUrl: null }])}
      >
        {t.actions.add}
      </button>
    </fieldset>
  );
}
