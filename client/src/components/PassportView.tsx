import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldAtlas from 'world-atlas/countries-110m.json';
import { DownloadSimple } from '@phosphor-icons/react';
import { formatDuration, getAirport } from '@shared/airports';
import type { AppSettings, FlightRecord, PassportStats } from '@shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WORLD_COUNTRIES = feature(worldAtlas as any, (worldAtlas as any).objects.countries) as any;

interface PassportViewProps {
  flights: FlightRecord[];
  settings: AppSettings;
  stats: PassportStats;
  allYears: number[];
  yearFilter: number | 'all';
  onYearFilterChange: (yr: number | 'all') => void;
  darkMode: boolean;
}

const STAMP_INKS_LIGHT = ['#23395B', '#8A2E2B', '#1F6040', '#2E2D2A'];
const STAMP_INKS_DARK = ['#9FB4D6', '#E07A6A', '#75C99A', '#D9D5CC'];

function formatMonthYear(dateStr: string): string {
  const [y, m] = dateStr.split('-').map(Number);
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  if (!y || !m || m < 1 || m > 12) return dateStr;
  return `${months[m - 1]} ${y}`;
}

export function PassportView({
  flights,
  settings,
  stats,
  allYears,
  yearFilter,
  onYearFilterChange,
  darkMode,
}: PassportViewProps) {
  const passenger = settings.passengerNames[0] || 'Traveler';
  const confirmedFlights = flights.filter((f) => f.status !== 'cancelled');
  const daysInAir = (stats.totalDurationMinutes / 1440).toFixed(1);
  const domPct =
    stats.totalFlights > 0
      ? Math.round((stats.domesticFlights / stats.totalFlights) * 100)
      : 0;
  const maxAirlineKm = Math.max(1, ...stats.airlinesRanked.map((a) => a.km));

  function handleExportPng() {
    const W = 1080;
    const H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bg = '#F4F0E6';
    const cardBg = '#FFFFFF';
    const border = '#D9D3C7';
    const ink = '#161614';
    const muted = '#66625A';
    const accent = '#C83E2B';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle double frame rule
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, W - 96, H - 96);

    ctx.fillStyle = accent;
    ctx.font = '600 18px "IBM Plex Mono", monospace';
    ctx.fillText('FLIGHTPASSPORT RECORD', 90, 122);

    ctx.fillStyle = ink;
    ctx.font = '400 76px "Instrument Serif", Georgia, serif';
    ctx.fillText(passenger, 90, 206, W - 180);

    ctx.fillStyle = muted;
    ctx.font = '400 24px "DM Sans", sans-serif';
    const spanLabel =
      yearFilter === 'all'
        ? confirmedFlights.length > 0
          ? `${formatMonthYear(confirmedFlights[0].date)} – ${formatMonthYear(
              confirmedFlights[confirmedFlights.length - 1].date
            )}`
          : 'Lifetime Summary'
        : `Year ${yearFilter}`;
    ctx.fillText(spanLabel, 90, 248);

    // Mini Atlas map
    ctx.fillStyle = '#EAE5D9';
    ctx.fillRect(90, 290, W - 180, 420);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(90, 290, W - 180, 420);

    ctx.save();
    ctx.beginPath();
    ctx.rect(90, 290, W - 180, 420);
    ctx.clip();

    const lons: number[] = [];
    const lats: number[] = [];
    for (const f of confirmedFlights) {
      const a = getAirport(f.origin);
      const b = getAirport(f.destination);
      if (a) {
        lons.push(a.lon);
        lats.push(a.lat);
      }
      if (b) {
        lons.push(b.lon);
        lats.push(b.lat);
      }
    }
    const proj = geoNaturalEarth1();
    if (lons.length > 0) {
      const minLon = Math.min(...lons) - 10;
      const maxLon = Math.max(...lons) + 10;
      const minLat = Math.min(...lats) - 8;
      const maxLat = Math.max(...lats) + 8;
      proj.fitExtent(
        [
          [110, 310],
          [W - 110, 690],
        ],
        {
          type: 'MultiPoint',
          coordinates: [
            [minLon, minLat],
            [maxLon, maxLat],
          ],
        }
      );
    } else {
      proj.fitExtent(
        [
          [110, 310],
          [W - 110, 690],
        ],
        WORLD_COUNTRIES
      );
    }

    const path = geoPath(proj, ctx);
    ctx.beginPath();
    path(WORLD_COUNTRIES);
    ctx.fillStyle = '#FAF8F4';
    ctx.fill();
    ctx.strokeStyle = '#CFC9BD';
    ctx.lineWidth = 1;
    ctx.stroke();

    for (const f of confirmedFlights) {
      const a = getAirport(f.origin);
      const b = getAirport(f.destination);
      if (!a || !b) continue;
      ctx.beginPath();
      path({
        type: 'LineString',
        coordinates: [
          [a.lon, a.lat],
          [b.lon, b.lat],
        ],
      });
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // Stats grid
    ctx.fillStyle = cardBg;
    ctx.fillRect(90, 748, W - 180, 360);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(90, 748, W - 180, 360);

    const kpis = [
      { label: 'KILOMETERS FLOWN', value: stats.totalKm.toLocaleString(), accent: true },
      { label: 'MILES FLOWN', value: stats.totalMiles.toLocaleString() },
      { label: 'TIME IN AIR', value: formatDuration(stats.totalDurationMinutes) },
      { label: 'FLIGHTS / TRIPS', value: `${stats.totalFlights} / ${stats.totalTrips}` },
      { label: 'AIRPORTS', value: String(stats.uniqueAirports) },
      { label: 'COUNTRIES', value: String(stats.uniqueCountries) },
    ];

    kpis.forEach((k, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 136 + col * 440;
      const y = 816 + row * 110;
      ctx.fillStyle = muted;
      ctx.font = '500 16px "IBM Plex Mono", monospace';
      ctx.fillText(k.label, x, y);
      ctx.fillStyle = k.accent ? accent : ink;
      ctx.font = '600 44px "IBM Plex Mono", monospace';
      ctx.fillText(k.value, x, y + 50);
    });

    ctx.fillStyle = muted;
    ctx.font = '500 18px "IBM Plex Mono", monospace';
    ctx.fillText(
      `${stats.earthCircumnavigations.toFixed(2)}x around Earth  ·  ${stats.percentToMoon.toFixed(1)}% to the Moon`,
      90,
      1168
    );

    ctx.fillStyle = ink;
    ctx.font = '400 22px "Instrument Serif", Georgia, serif';
    ctx.fillText('FlightPassport', 90, 1252);

    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `flight-passport-${yearFilter}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    }, 'image/png');
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      {/* Editorial Header */}
      <div className="flex flex-col justify-between gap-5 border-b border-[var(--border)] pb-6 md:flex-row md:items-end">
        <div>
          <div className="font-mono-data text-[12px] font-medium uppercase tracking-[0.12em] text-[var(--ink-muted)]">
            Personal Flight Record
          </div>
          <h1 className="mt-1 font-display text-[3rem] leading-[1.02] text-[var(--ink)] sm:text-[3.75rem]">
            {passenger}
          </h1>
          <p className="mt-1.5 text-[15px] text-[var(--ink-secondary)]">
            Home hub{' '}
            <span className="font-mono-data font-medium text-[var(--ink)]">
              {settings.homeAirport || 'DEL'}
            </span>{' '}
            · Tracking since{' '}
            <span className="whitespace-nowrap font-mono-data text-[var(--ink)]">
              {settings.startDate}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] p-1">
            <button
              type="button"
              onClick={() => onYearFilterChange('all')}
              className={`rounded px-3 py-1 text-[13px] font-medium ${
                yearFilter === 'all'
                  ? 'bg-[var(--ink)] text-[var(--bg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
              }`}
            >
              All
            </button>
            {allYears.map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => onYearFilterChange(yr)}
                className={`rounded px-2.5 py-1 font-mono-data text-[13px] font-medium ${
                  yearFilter === yr
                    ? 'bg-[var(--ink)] text-[var(--bg)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                }`}
              >
                {yr}
              </button>
            ))}
          </div>

          <button type="button" onClick={handleExportPng} className="btn-primary">
            <DownloadSimple size={16} />
            Export PNG Card
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <div className="editorial-card p-6 md:col-span-6">
          <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
            Total Distance Flown
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-4">
            <span className="font-mono-data text-[2.6rem] font-semibold leading-none text-[var(--accent)]">
              {stats.totalKm.toLocaleString()}
              <span className="ml-1.5 text-[1rem] font-normal text-[var(--ink-secondary)]">km</span>
            </span>
            <span className="font-mono-data text-[1.45rem] font-medium text-[var(--ink)]">
              {stats.totalMiles.toLocaleString()}
              <span className="ml-1 text-[0.95rem] font-normal text-[var(--ink-muted)]">mi</span>
            </span>
          </div>

          <div className="mt-6 space-y-3.5">
            <div>
              <div className="mb-1 flex justify-between text-[13px] text-[var(--ink-secondary)]">
                <span>Circumference of Earth</span>
                <span className="font-mono-data font-medium text-[var(--ink)]">
                  {stats.earthCircumnavigations.toFixed(2)}×
                </span>
              </div>
              <div className="h-1.5 w-full rounded-sm bg-[var(--surface-2)]">
                <div
                  className="h-full rounded-sm bg-[var(--accent)]"
                  style={{ width: `${Math.min(100, stats.earthCircumnavigations * 50)}%` }}
                />
              </div>
            </div>
            <div>
              <div className="mb-1 flex justify-between text-[13px] text-[var(--ink-secondary)]">
                <span>Distance to the Moon</span>
                <span className="font-mono-data font-medium text-[var(--ink)]">
                  {stats.percentToMoon.toFixed(1)}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-sm bg-[var(--surface-2)]">
                <div
                  className="h-full rounded-sm bg-[var(--ink)]"
                  style={{ width: `${Math.min(100, stats.percentToMoon * 2.5)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="editorial-card flex flex-col justify-between p-6 md:col-span-3">
          <div>
            <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
              Time in the Air
            </div>
            <div className="mt-2 font-mono-data text-[2.2rem] font-semibold leading-none text-[var(--ink)]">
              {formatDuration(stats.totalDurationMinutes)}
            </div>
          </div>
          <p className="mt-6 text-[14px] text-[var(--ink-secondary)]">
            {daysInAir} full days aloft across{' '}
            <strong className="font-medium text-[var(--ink)]">{stats.totalFlights}</strong> flights
            and <strong className="font-medium text-[var(--ink)]">{stats.totalTrips}</strong> trips.
          </p>
        </div>

        <div className="editorial-card flex flex-col justify-between p-6 md:col-span-3">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                Airports
              </div>
              <div className="mt-1 font-mono-data text-[1.9rem] font-semibold leading-none text-[var(--ink)]">
                {stats.uniqueAirports}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                Countries
              </div>
              <div className="mt-1 font-mono-data text-[1.9rem] font-semibold leading-none text-[var(--ink)]">
                {stats.uniqueCountries}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                Cities
              </div>
              <div className="mt-1 font-mono-data text-[1.6rem] font-semibold leading-none text-[var(--ink)]">
                {stats.uniqueCities}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                Airlines
              </div>
              <div className="mt-1 font-mono-data text-[1.6rem] font-semibold leading-none text-[var(--ink)]">
                {stats.uniqueAirlines}
              </div>
            </div>
          </div>

          <div className="mt-5">
            <div className="mb-1 flex justify-between text-[12px] text-[var(--ink-secondary)]">
              <span>Domestic {domPct}%</span>
              <span>International {100 - domPct}%</span>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-sm bg-[var(--surface-2)]">
              <div className="h-full bg-[var(--ink)]" style={{ width: `${domPct}%` }} />
              <div className="h-full bg-[var(--accent)]" style={{ width: `${100 - domPct}%` }} />
            </div>
          </div>
        </div>
      </div>

      {/* Superlatives Row */}
      <div className="editorial-card grid grid-cols-1 divide-y divide-[var(--border)] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
        <div className="p-5">
          <div className="text-[12px] font-medium uppercase tracking-[0.06em] text-[var(--ink-muted)]">
            Longest Flight
          </div>
          {stats.longestFlight ? (
            <>
              <div className="mt-1.5 font-mono-data text-[1.25rem] font-semibold text-[var(--ink)]">
                {stats.longestFlight.origin} → {stats.longestFlight.destination}
              </div>
              <div className="mt-0.5 text-[13px] text-[var(--ink-secondary)]">
                {stats.longestFlight.distanceKm.toLocaleString()} km ·{' '}
                {formatDuration(stats.longestFlight.durationMinutes)}
              </div>
            </>
          ) : (
            <div className="mt-1.5 text-[14px] text-[var(--ink-muted)]">—</div>
          )}
        </div>
        <div className="p-5">
          <div className="text-[12px] font-medium uppercase tracking-[0.06em] text-[var(--ink-muted)]">
            Shortest Flight
          </div>
          {stats.shortestFlight ? (
            <>
              <div className="mt-1.5 font-mono-data text-[1.25rem] font-semibold text-[var(--ink)]">
                {stats.shortestFlight.origin} → {stats.shortestFlight.destination}
              </div>
              <div className="mt-0.5 text-[13px] text-[var(--ink-secondary)]">
                {stats.shortestFlight.distanceKm.toLocaleString()} km ·{' '}
                {formatDuration(stats.shortestFlight.durationMinutes)}
              </div>
            </>
          ) : (
            <div className="mt-1.5 text-[14px] text-[var(--ink-muted)]">—</div>
          )}
        </div>
        <div className="p-5">
          <div className="text-[12px] font-medium uppercase tracking-[0.06em] text-[var(--ink-muted)]">
            Most Flown Route
          </div>
          {stats.mostFlownRoute ? (
            <>
              <div className="mt-1.5 font-mono-data text-[1.25rem] font-semibold text-[var(--ink)]">
                {stats.mostFlownRoute.origin} — {stats.mostFlownRoute.destination}
              </div>
              <div className="mt-0.5 text-[13px] text-[var(--ink-secondary)]">
                Flown {stats.mostFlownRoute.count} times
              </div>
            </>
          ) : (
            <div className="mt-1.5 text-[14px] text-[var(--ink-muted)]">—</div>
          )}
        </div>
        <div className="p-5">
          <div className="text-[12px] font-medium uppercase tracking-[0.06em] text-[var(--ink-muted)]">
            Top Airport
          </div>
          {stats.mostVisitedAirport ? (
            <>
              <div className="mt-1.5 font-mono-data text-[1.25rem] font-semibold text-[var(--ink)]">
                {stats.mostVisitedAirport.airport.iata} · {stats.mostVisitedAirport.airport.city}
              </div>
              <div className="mt-0.5 text-[13px] text-[var(--ink-secondary)]">
                {stats.mostVisitedAirport.visits} departures &amp; arrivals
              </div>
            </>
          ) : (
            <div className="mt-1.5 text-[14px] text-[var(--ink-muted)]">—</div>
          )}
        </div>
      </div>

      {/* Rubber-Ink Airport Passport Stamps */}
      <section>
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="font-display text-[2rem] leading-none text-[var(--ink)]">
            Passport Stamps
          </h2>
          <span className="font-mono-data text-[13px] text-[var(--ink-muted)]">
            {stats.airportsRanked.length} airports · {stats.uniqueCountries} countries
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {stats.airportsRanked.map((entry, idx) => {
            const palette = darkMode ? STAMP_INKS_DARK : STAMP_INKS_LIGHT;
            const inkColor = palette[idx % palette.length];
            const rot = ((idx * 7) % 7) - 3; // subtle natural hand-stamped tilt
            const isRound = idx % 2 === 0;
            return (
              <div
                key={entry.airport.iata}
                className="editorial-card flex flex-col items-center justify-center p-4"
                style={{
                  backgroundColor: darkMode ? '#1A1A18' : '#FAF8F3',
                }}
              >
                <div
                  className="flex h-[112px] w-full flex-col items-center justify-center px-2 text-center"
                  style={{
                    color: inkColor,
                    border: `2px ${idx % 3 === 0 ? 'solid' : 'dashed'} ${inkColor}`,
                    borderRadius: isRound ? '14px' : '4px',
                    transform: `rotate(${rot}deg)`,
                    opacity: 0.92,
                  }}
                >
                  <div className="font-mono-data text-[10px] font-semibold tracking-[0.14em]">
                    {entry.airport.countryCode} · ENTRY
                  </div>
                  <div className="my-0.5 font-mono-data text-[1.6rem] font-semibold leading-none tracking-tight">
                    {entry.airport.iata}
                  </div>
                  <div className="max-w-full truncate text-[12px] font-medium">
                    {entry.airport.city}
                  </div>
                  <div className="mt-1 font-mono-data text-[10px] opacity-80">
                    {formatMonthYear(entry.firstDate)} · ×{entry.visits}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Airlines & Top Routes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="editorial-card p-6 lg:col-span-6">
          <h2 className="font-display text-[1.75rem] leading-none text-[var(--ink)]">
            Airlines Flown
          </h2>
          <div className="mt-5 space-y-4">
            {stats.airlinesRanked.map((airline) => {
              const pct = Math.max(4, Math.round((airline.km / maxAirlineKm) * 100));
              return (
                <div key={airline.code}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[14px]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-data text-[12px] font-semibold text-[var(--ink-muted)]">
                        {airline.code}
                      </span>
                      <span className="font-medium text-[var(--ink)]">{airline.name}</span>
                    </div>
                    <span className="font-mono-data text-[13px] text-[var(--ink-secondary)]">
                      {airline.count} {airline.count === 1 ? 'flight' : 'flights'} ·{' '}
                      {airline.km.toLocaleString()} km
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-sm bg-[var(--surface-2)]">
                    <div
                      className="h-full rounded-sm"
                      style={{ width: `${pct}%`, backgroundColor: airline.color || 'var(--ink)' }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="editorial-card p-6 lg:col-span-6">
          <h2 className="font-display text-[1.75rem] leading-none text-[var(--ink)]">
            Frequent Routes
          </h2>
          <div className="mt-4 divide-y divide-[var(--border)]">
            {stats.routesRanked.slice(0, 8).map((r) => {
              const a = getAirport(r.origin);
              const b = getAirport(r.destination);
              return (
                <div
                  key={`${r.origin}-${r.destination}`}
                  className="flex items-center justify-between py-3 text-[14px]"
                >
                  <div>
                    <div className="font-mono-data font-semibold text-[var(--ink)]">
                      {r.origin} <span className="text-[var(--accent)]">↔</span> {r.destination}
                    </div>
                    <div className="text-[13px] text-[var(--ink-secondary)]">
                      {a?.city || r.origin} and {b?.city || r.destination}
                    </div>
                  </div>
                  <div className="text-right font-mono-data">
                    <div className="font-semibold text-[var(--ink)]">×{r.count}</div>
                    <div className="text-[12px] text-[var(--ink-muted)]">
                      {r.distanceKm.toLocaleString()} km
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
