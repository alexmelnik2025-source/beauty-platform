'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { LanguageBadges } from '@/components/Languages';
import { ClientNav } from '@/components/client/ClientNav';
import { OpenNow } from '@/components/OpenNow';
import { RetryBox, LanguageSwitch, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { rememberedLanguages, rememberLanguages } from '@/lib/catalogue-languages';
import { distanceText, formatRating, locate, type Place } from '@/lib/location';
import { formatPrice } from '@/lib/time';
import { addressText, salonTag } from '@/lib/us';
import {
  SPECIALTIES,
  SPOKEN,
  type PublicSalon,
  type PublicSalonDirectory,
  type Specialty,
  type Spoken,
} from '@/lib/types';

const PAGE_SIZE = 12;
const MAP_WIDTH = 640;
const MAP_HEIGHT = 400;
const TILE_SIZE = 256;
/** Keeps markers away from the edges of the map. */
const MAP_MARGIN = 48;

type Located = PublicSalon & { latitude: number; longitude: number };

const located = (salon: PublicSalon): salon is Located =>
  salon.latitude !== null && salon.longitude !== null;

/** The middle of Poland, shown when no salon of the page has marked its place yet. */
const FALLBACK_CENTER = { latitude: 52.07, longitude: 19.48 } as Located;
const FALLBACK_ZOOM = 6;

/** Web Mercator, the projection of OpenStreetMap tiles, in pixels at `zoom`. */
function project(salon: Located, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** zoom;
  const lat = (Math.max(-85.0511, Math.min(85.0511, salon.latitude)) * Math.PI) / 180;
  return {
    x: ((salon.longitude + 180) / 360) * scale,
    y: ((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * scale,
  };
}

/** The closest zoom (at most street level) that shows every salon of the page, and its tiles. */
function mapLayout(salons: PublicSalon[]) {
  const onMap = salons.filter(located);
  // Task 191: without a single salon on the map, the map still shows the country (Poland), not nothing.
  const points: Located[] = onMap.length > 0 ? onMap : [FALLBACK_CENTER];
  let zoom = onMap.length > 0 ? 0 : FALLBACK_ZOOM;
  for (let candidate = 16; onMap.length > 0 && candidate >= 0; candidate -= 1) {
    const projected = points.map((salon) => project(salon, candidate));
    const xs = projected.map((p) => p.x);
    const ys = projected.map((p) => p.y);
    if (
      Math.max(...xs) - Math.min(...xs) <= MAP_WIDTH - 2 * MAP_MARGIN &&
      Math.max(...ys) - Math.min(...ys) <= MAP_HEIGHT - 2 * MAP_MARGIN
    ) {
      zoom = candidate;
      break;
    }
  }
  const projected = points.map((salon) => ({ salon, ...project(salon, zoom) }));
  const xs = projected.map((p) => p.x);
  const ys = projected.map((p) => p.y);
  const left = (Math.min(...xs) + Math.max(...xs)) / 2 - MAP_WIDTH / 2;
  const top = (Math.min(...ys) + Math.max(...ys)) / 2 - MAP_HEIGHT / 2;
  const world = 2 ** zoom;
  const tiles: { key: string; x: number; y: number; url: string }[] = [];
  for (let x = Math.floor(left / TILE_SIZE); x <= Math.floor((left + MAP_WIDTH) / TILE_SIZE); x++) {
    for (
      let y = Math.floor(top / TILE_SIZE);
      y <= Math.floor((top + MAP_HEIGHT) / TILE_SIZE);
      y++
    ) {
      if (y < 0 || y >= world) continue;
      const wrapped = ((x % world) + world) % world;
      tiles.push({
        key: `${zoom}/${x}/${y}`,
        x: x * TILE_SIZE - left,
        y: y * TILE_SIZE - top,
        url: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${y}.png`,
      });
    }
  }
  return {
    tiles,
    markers:
      onMap.length > 0
        ? projected.map(({ salon, x, y }) => ({ salon, x: x - left, y: y - top }))
        : [],
  };
}

/** Public catalogue: salons open for online booking, filter by spoken language, map. */
export function PublicDirectory() {
  const { t, locale } = useI18n();
  // Task 192: several languages at once - salons speaking any of them; null until the saved choice is read.
  const [languages, setLanguages] = useState<Spoken[] | null>(null);
  const [page, setPage] = useState(1);
  /** Task 160c: the kind of place (what its specialists do), as in the client app. */
  const [specialty, setSpecialty] = useState<Specialty | null>(null);
  // The last numbers stay on the chips while the next page loads.
  const [kindCounts, setKindCounts] = useState<Partial<Record<Specialty, number>>>({});
  const [result, setResult] = useState<PublicSalonDirectory | null>(null);
  const [error, setError] = useState('');
  /** "Spróbuj ponownie": the same question again, without waiting for the minute to pass. */
  const [attempt, setAttempt] = useState(0);
  const mapRef = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);

  // Task 180b: the words searched for; `query` follows the typing after a short pause.
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  // Task 180b: "W pobliżu" - asked only when the client taps it; the nearest salons first.
  const [near, setNear] = useState<Place | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationFailed, setLocationFailed] = useState(false);
  // Task 365: "Otwarte teraz" - only salons open right now (today's real hours).
  const [openNow, setOpenNow] = useState(false);
  // Task 378: "Najlepiej oceniane" - the salons with the best stars first.
  const [bestRated, setBestRated] = useState(false);
  // Task Q5: which folded filter ("Język obsługi ▾" or "Kategoria ▾") is open - one at a time.
  const [dropOpen, setDropOpen] = useState<'language' | 'kind' | null>(null);
  const fold = (which: 'language' | 'kind') =>
    setDropOpen((current) => (current === which ? null : which));

  const restoreScroll = useRef<number | null>(null);
  // Keep the search on this history entry only. Never persist coordinates.
  function rememberDirectory() {
    window.history.replaceState(
      {
        ...window.history.state,
        directory: {
          typed,
          specialty,
          page: typed.trim() === query ? page : 1,
          openNow,
          bestRated,
          near: Boolean(near),
          scrollY: window.scrollY,
        },
      },
      '',
    );
  }

  useEffect(() => {
    const saved = window.history.state?.directory;
    if (saved) {
      setTyped(saved.typed);
      setQuery(saved.typed.trim());
      setPage(saved.page);
      setSpecialty(saved.specialty);
      setOpenNow(saved.openNow);
      setBestRated(saved.bestRated);
      setLanguages(rememberedLanguages());
      restoreScroll.current = saved.scrollY;
      if (saved.near) void findNear(saved.page);
      return;
    }
    // The home page's search and kinds of place come in the address (?q=…&specialty=…).
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q')?.trim() ?? '';
    setTyped(q);
    setQuery(q);
    const kind = SPECIALTIES.find((k) => k === params.get('specialty'));
    if (kind) setSpecialty(kind);
    setLanguages(rememberedLanguages());
    // Task 205: "W pobliżu" on the home page - ask for the location straight away.
    if (params.get('near') === '1') void findNear();
    // Task 369: "Otwarte teraz (n)" on the home page - the catalogue opens with the filter on.
    if (params.get('openNow') === '1') setOpenNow(true);
    if (params.get('sort') === 'rating') setBestRated(true);
  }, []);

  useEffect(() => {
    if (result && !locating && restoreScroll.current !== null) {
      window.scrollTo(0, restoreScroll.current);
      restoreScroll.current = null;
    }
  }, [result, locating]);

  // Task Q5: a tap anywhere outside the open list folds it back.
  useEffect(() => {
    if (dropOpen === null) return;
    const away = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.filter-drop')) {
        setDropOpen(null);
      }
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [dropOpen]);

  useEffect(() => {
    const next = typed.trim();
    if (next === query) return;
    const timer = setTimeout(() => {
      setQuery(next);
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [typed, query]);

  useEffect(() => {
    if (languages === null) return;
    let active = true;
    setResult(null);
    setError('');
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (languages.length > 0) params.set('language', languages.join(','));
    if (specialty) params.set('specialty', specialty);
    if (query) params.set('q', query);
    if (openNow) params.set('openNow', 'true');
    if (bestRated) params.set('sort', 'rating');
    if (near) params.set('near', `${near.latitude.toFixed(4)},${near.longitude.toFixed(4)}`);
    // Refresh in place: the open filter and its count are computed by the server.
    let timer: number;
    const refresh = () => {
      if (document.hidden) {
        document.addEventListener('visibilitychange', refresh, { once: true });
      } else {
        void load();
      }
    };
    const load = () =>
      api<PublicSalonDirectory>(`/v1/public/locations?${params.toString()}`)
        .then((value) => {
          if (!active) return;
          if (page > Math.max(1, value.pageCount)) {
            setPage(Math.max(1, value.pageCount));
            return;
          }
          setError('');
          setResult(value);
          setKindCounts(value.specialtyCounts);
          setSelected((current) => (value.items.some((s) => s.slug === current) ? current : null));
        })
        .catch((err) => {
          if (active) setError(errorText(t, err));
        })
        .finally(() => {
          if (active) timer = window.setTimeout(refresh, 60_000);
        });
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [languages, specialty, query, near, openNow, bestRated, page, attempt, t]);

  const toggleNear = async () => {
    if (near) {
      setLocationFailed(false);
      setNear(null);
      setPage(1);
      return;
    }
    await findNear();
  };

  async function findNear(targetPage = 1) {
    setLocationFailed(false);
    setLocating(true);
    const place = await locate();
    setLocating(false);
    if (place) {
      setNear(place);
      setPage(targetPage);
    } else setLocationFailed(true);
  }

  const choose = (next: Spoken[]) => {
    setLanguages(next);
    rememberLanguages(next);
    setPage(1);
  };
  const chosen = languages ?? [];
  const chooseKind = (next: Specialty | null) => {
    setSpecialty(next);
    setPage(1);
    // One kind at a time: the list folds back once chosen.
    setDropOpen(null);
  };
  const kinds = SPECIALTIES.filter((kind) => (kindCounts[kind] ?? 0) > 0 || kind === specialty);
  const toggle = (code: Spoken) =>
    choose(chosen.includes(code) ? chosen.filter((c) => c !== code) : [...chosen, code]);
  const map = result ? mapLayout(result.items) : null;
  const pages = Math.max(1, result?.pageCount ?? 1);

  return (
    <div className="booking directory">
      <ClientNav current="salons" />
      <header className="salon-head">
        <div className="salon-head-inner directory-inner">
          {/* Task Q5: the title and the site's language on one line, one short hint under it. */}
          <div className="top directory-top">
            <h1 className="salon-name">{t.directory.title}</h1>
            <LanguageSwitch />
          </div>
          <p className="small muted">{t.clientNav.directoryHint}</p>
          <input
            type="search"
            className="directory-search"
            aria-label={t.directory.search}
            placeholder={t.directory.search}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          {/* Task Q5: every filter in one row - "Język obsługi ▾", "Kategoria ▾", "Otwarte teraz",
              "W pobliżu"; the long lists of languages and kinds of place open under the row. */}
          <div className="chips directory-filters" data-testid="directory-filters">
            <details
              className="filter-drop"
              data-testid="filter-language"
              open={dropOpen === 'language'}
            >
              <summary
                data-active={chosen.length > 0 || undefined}
                onClick={(e) => {
                  e.preventDefault();
                  fold('language');
                }}
              >
                {t.directory.languageMenu}
                {chosen.length > 0 ? ` · ${chosen.length}` : ''} ▾
              </summary>
              <div
                className="filter-panel chips"
                role="group"
                aria-label={t.directory.filterLanguage}
              >
                <button type="button" aria-pressed={chosen.length === 0} onClick={() => choose([])}>
                  {t.directory.allLanguages}
                </button>
                {/* Only languages somebody speaks; a chosen one stays, so it can be taken off. */}
                {SPOKEN.filter(
                  (code) => chosen.includes(code) || (result?.languageCounts[code] ?? 0) > 0,
                ).map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={chosen.includes(code)}
                    onClick={() => toggle(code)}
                  >
                    {t.languages.names[code]}
                    {result ? ` (${result.languageCounts[code] ?? 0})` : ''}
                  </button>
                ))}
                {chosen.length > 0 ? (
                  <button className="btn--quiet" type="button" onClick={() => choose([])}>
                    {t.directory.clearLanguages}
                  </button>
                ) : null}
              </div>
            </details>
            {kinds.length > 0 ? (
              <details className="filter-drop" data-testid="filter-kind" open={dropOpen === 'kind'}>
                <summary
                  data-active={specialty !== null || undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    fold('kind');
                  }}
                >
                  {specialty ? t.specialties.names[specialty] : t.directory.kindMenu} ▾
                </summary>
                <div
                  className="filter-panel chips"
                  role="group"
                  aria-label={t.directory.filterKind}
                >
                  <button
                    type="button"
                    aria-pressed={specialty === null}
                    onClick={() => chooseKind(null)}
                  >
                    {t.directory.allKinds}
                  </button>
                  {kinds.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={specialty === kind}
                      onClick={() => chooseKind(kind)}
                    >
                      {t.specialties.names[kind]} ({kindCounts[kind] ?? 0})
                    </button>
                  ))}
                </div>
              </details>
            ) : null}
            <button
              type="button"
              aria-pressed={near !== null}
              disabled={locating}
              onClick={() => void toggleNear()}
            >
              {locating ? t.directory.locating : `⌖ ${t.directory.near}`}
            </button>
            <button
              type="button"
              aria-pressed={openNow}
              onClick={() => {
                setOpenNow(!openNow);
                setPage(1);
              }}
            >
              {t.directory.openNow}
              {result ? ` (${result.openNowCount})` : ''}
            </button>
            <button
              type="button"
              aria-pressed={bestRated}
              onClick={() => {
                setBestRated(!bestRated);
                setPage(1);
              }}
            >
              {t.directory.bestRated}
            </button>
          </div>
          {locationFailed ? <p className="small muted">{t.directory.locationFailed}</p> : null}
        </div>
      </header>

      <main className="directory-inner stack">
        <RetryBox onRetry={() => setAttempt((n) => n + 1)}>{error}</RetryBox>
        {!result && !error ? <Spinner /> : null}
        {result ? (
          <>
            <p className="small muted" aria-live="polite">
              {fill(t.directory.found, { n: String(result.total) })}
            </p>
            <div className="directory-grid">
              <ul className="list directory-list">
                {/* A search that found nothing: "0" above says it; the words here are about languages. */}
                {result.items.length === 0 && !query ? (
                  <li className="muted">
                    {openNow ? t.directory.openNowEmpty : t.directory.empty}
                  </li>
                ) : null}
                {result.items.map((salon) => (
                  <li key={salon.slug} data-selected={salon.slug === selected || undefined}>
                    <article className="stack directory-salon" aria-label={salon.name}>
                      <h2>
                        <Link onClick={rememberDirectory} href={`/${locale}/b/${salon.slug}`}>
                          {salon.name}
                        </Link>
                      </h2>
                      <span className="muted small">{addressText(salon)}</span>
                      <OpenNow salon={salon} />
                      {salon.distanceKm !== null ? (
                        <span className="small muted">
                          {distanceText(
                            t.directory.distance,
                            salon.distanceKm,
                            salonTag(locale, salon.timezone),
                            salon.timezone,
                          )}
                        </span>
                      ) : null}
                      {formatRating(salon, salonTag(locale, salon.timezone)) ? (
                        <span className="small directory-rating">
                          {fill(t.directory.rating, {
                            rating: formatRating(salon, salonTag(locale, salon.timezone))!,
                            n: String(salon.reviewCount),
                          })}
                        </span>
                      ) : null}
                      {salon.priceFromGrosze !== null ? (
                        <span className="small directory-price">
                          {fill(t.directory.priceFrom, {
                            price: formatPrice(
                              salon.priceFromGrosze,
                              salon.currency,
                              salonTag(locale, salon.timezone),
                            ),
                          })}
                        </span>
                      ) : null}
                      <LanguageBadges codes={salon.languages} label={t.languages.speaks} />
                      <div className="row">
                        <Link
                          onClick={rememberDirectory}
                          className="btn"
                          href={`/${locale}/b/${salon.slug}`}
                        >
                          {t.directory.book}
                        </Link>
                        {located(salon) ? (
                          <button
                            className="btn btn--quiet"
                            type="button"
                            aria-pressed={salon.slug === selected}
                            onClick={() => {
                              setSelected(salon.slug);
                              // On a phone the map is under the whole list: go to it.
                              mapRef.current?.scrollIntoView({ block: 'nearest' });
                            }}
                          >
                            {t.directory.showMap}
                          </button>
                        ) : (
                          <span className="small muted">{t.directory.noCoordinates}</span>
                        )}
                      </div>
                    </article>
                  </li>
                ))}
              </ul>
              {map ? (
                <figure className="directory-map" ref={mapRef}>
                  <svg
                    role="img"
                    aria-label={t.directory.mapTitle}
                    viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
                  >
                    <rect width={MAP_WIDTH} height={MAP_HEIGHT} fill="#e8e4dc" />
                    {map.tiles.map((tile) => (
                      <image
                        key={tile.key}
                        href={tile.url}
                        x={tile.x}
                        y={tile.y}
                        width={TILE_SIZE}
                        height={TILE_SIZE}
                        onError={() => setTilesFailed(true)}
                      />
                    ))}
                    {map.markers.map(({ salon, x, y }) => {
                      const on = salon.slug === selected;
                      return (
                        <a
                          onClick={rememberDirectory}
                          key={salon.slug}
                          href={`/${locale}/b/${salon.slug}`}
                        >
                          <title>{salon.name}</title>
                          <circle
                            className="directory-marker"
                            cx={x}
                            cy={y}
                            r={on ? 11 : 8}
                            fill={on ? '#111' : '#c72d43'}
                            stroke="#fff"
                            strokeWidth="3"
                          />
                        </a>
                      );
                    })}
                  </svg>
                  <figcaption className="small muted">
                    {tilesFailed ? <span role="alert">{t.directory.mapOffline} </span> : null}
                    {map.markers.length === 0 ? <span>{t.directory.mapEmpty} </span> : null}
                    <a
                      href="https://www.openstreetmap.org/copyright"
                      target="_blank"
                      rel="noreferrer"
                    >
                      © OpenStreetMap
                    </a>
                  </figcaption>
                </figure>
              ) : null}
            </div>
            {pages > 1 ? (
              <nav className="row directory-pages" aria-label={t.directory.title}>
                <button
                  className="btn btn--quiet"
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t.directory.previous}
                </button>
                <span className="small muted">
                  {fill(t.directory.page, { page: String(page), pages: String(pages) })}
                </span>
                <button
                  className="btn btn--quiet"
                  type="button"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  {t.directory.next}
                </button>
              </nav>
            ) : null}
          </>
        ) : null}
      </main>
    </div>
  );
}
