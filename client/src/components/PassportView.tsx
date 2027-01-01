import { useMemo, useState } from 'react';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldAtlas from 'world-atlas/countries-110m.json';
import {
  AirplaneTilt,
  CalendarBlank,
  Clock,
  DownloadSimple,
  Flashlight,
  Globe,
  MapPin,
  Stamp,
  Trophy,
} from '@phosphor-icons/react';
import { formatDuration, getAirport } from '@shared/airports';
import { computePassportStats } from '@shared/stats';
import type { AppSettings, FlightRecord, RankedAirport } from '@shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WORLD_COUNTRIES = feature(worldAtlas as any, (worldAtlas as any).objects.countries) as any;

interface PassportViewProps {
  flights: FlightRecord[];
  settings: AppSettings;
  allYears: number[];
  yearFilter: number | 'all';
  onYearFilterChange: (year: number | 'all') => void;
  blacklight: boolean;
  onToggleBlacklight: () => void;
}

function formatMonthYear(dateStr: string): string {
  const [y, m] = dateStr.split('-').map(Number);
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  if (!y || !m || m < 1 || m > 12) return dateStr;
  return `${months[m - 1]} ${y}`;
}

function hashCode(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

const STAMP_INKS_NORMAL = ['#F5B041', '#38BDF8', '#34D399', '#FB7185', '#A78BFA'];
const STAMP_INKS_UV = ['#22D3EE', '#E879F9', '#818CF8', '#38BDF8', '#F472B6'];

function AirportStamp({
  ranked,
  index,
  blacklight,
}: {
  ranked: RankedAirport;
  index: number;
  blacklight: boolean;
}) {
  const h = hashCode(ranked.airport.iata + ranked.airport.countryCode);
  const shapeIdx = (h + index) % 4;
  const rotation = ((h % 13) - 6) * 0.9; // -5.4deg to +5.4deg
  const ink = blacklight
    ? STAMP_INKS_UV[h % STAMP_INKS_UV.length]
    : STAMP_INKS_NORMAL[h % STAMP_INKS_NORMAL.length];

  return (
    <div
      style={{ transform: `rotate(${rotation.toFixed(1)}deg)` }}
      className="uv-stamp-glow group relative flex flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3 transition duration-300 hover:scale-[1.04] hover:border-white/20"
    >
      <svg
        viewBox="0 0 132 132"
        className="h-28 w-28 overflow-visible"
        aria-label={`${ranked.airport.iata} passport stamp`}
      >
        {/* Outer security border variants */}
        {shapeIdx === 0 && (
          <>
            <circle cx="66" cy="66" r="58" fill="none" stroke={ink} strokeWidth="2.2" strokeDasharray="4 2.5" opacity="0.85" />
            <circle cx="66" cy="66" r="51" fill="none" stroke={ink} strokeWidth="1" opacity="0.45" />
          </>
        )}
        {shapeIdx === 1 && (
          <>
            <rect x="10" y="18" width="112" height="96" rx="18" fill="none" stroke={ink} strokeWidth="2.2" opacity="0.85" />
            <rect x="16" y="24" width="100" height="84" rx="13" fill="none" stroke={ink} strokeWidth="1" strokeDasharray="3 3" opacity="0.5" />
          </>
        )}
        {shapeIdx === 2 && (
          <>
            <ellipse cx="66" cy="66" rx="60" ry="48" fill="none" stroke={ink} strokeWidth="2.2" opacity="0.85" />
            <ellipse cx="66" cy="66" rx="53" ry="41" fill="none" stroke={ink} strokeWidth="1" strokeDasharray="5 2" opacity="0.5" />
          </>
        )}
        {shapeIdx === 3 && (
          <>
            <polygon
              points="42,10 90,10 122,42 122,90 90,122 42,122 10,90 10,42"
              fill="none"
              stroke={ink}
              strokeWidth="2.1"
              opacity="0.85"
            />
            <polygon
              points="45,17 87,17 115,45 115,87 87,115 45,115 17,87 17,45"
              fill="none"
              stroke={ink}
              strokeWidth="0.9"
              strokeDasharray="2 3"
              opacity="0.5"
            />
          </>
        )}

        {/* Hidden UV guilloche ring */}
        {blacklight && (
          <circle
            cx="66"
            cy="66"
            r="38"
            fill="none"
            stroke="#E879F9"
            strokeWidth="0.8"
            strokeDasharray="1.5 3.5"
            opacity="0.7"
          />
        )}

        {/* Country code & visit count */}
        <text
          x="66"
          y="36"
          textAnchor="middle"
          fill={ink}
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="600"
          letterSpacing="2"
          opacity="0.9"
        >
          {ranked.airport.countryCode} • ×{ranked.visits}
        </text>

        {/* Big IATA code */}
        <text
          x="66"
          y="72"
          textAnchor="middle"
          fill={ink}
          fontSize="26"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
          letterSpacing="1.5"
        >
          {ranked.airport.iata}
        </text>

        {/* City name */}
        <text
          x="66"
          y="90"
          textAnchor="middle"
          fill={ink}
          fontSize="8.5"
          fontFamily="Plus Jakarta Sans, sans-serif"
          fontWeight="600"
          opacity="0.9"
        >
          {ranked.airport.city.toUpperCase().slice(0, 14)}
        </text>

        {/* First visit date */}
        <text
          x="66"
          y="105"
          textAnchor="middle"
          fill={ink}
          fontSize="7.5"
          fontFamily="JetBrains Mono, monospace"
          opacity="0.72"
        >
          {formatMonthYear(ranked.firstDate)}
        </text>

        {/* UV coordinate watermark */}
        {blacklight && (
          <text
            x="66"
            y="120"
            textAnchor="middle"
            fill="#22D3EE"
            fontSize="6.5"
            fontFamily="JetBrains Mono, monospace"
            opacity="0.85"
          >
            {ranked.airport.lat.toFixed(1)}°N {ranked.airport.lon.toFixed(1)}°E
          </text>
        )}
      </svg>
    </div>
  );
}

export function PassportView({
  flights,
  settings,
  allYears,
  yearFilter,
  onYearFilterChange,
  blacklight,
  onToggleBlacklight,
}: PassportViewProps) {
  const [exportingCard, setExportingCard] = useState(false);

  const stats = useMemo(
    () => computePassportStats(flights, yearFilter),
    [flights, yearFilter]
  );

  const passengerName = settings.passengerNames[0] || 'Traveler';
  const confirmedFlights = useMemo(
    () => flights.filter((f) => f.status !== 'cancelled'),
    [flights]
  );

  const totalTotal = stats.domesticFlights + stats.internationalFlights;
  const domesticPct = totalTotal > 0 ? Math.round((stats.domesticFlights / totalTotal) * 100) : 0;
  const intlPct = totalTotal > 0 ? 100 - domesticPct : 0;

  async function handleDownloadPassportCard() {
    setExportingCard(true);
    try {
      const W = 1080;
      const H = 1350;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const bg = blacklight ? '#05040E' : '#06090F';
      const panel = blacklight ? '#0A081A' : '#0B101B';
      const accent = blacklight ? '#22D3EE' : '#F5B041';
      const secondary = blacklight ? '#E879F9' : '#38BDF8';

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const glow = ctx.createRadialGradient(540, 420, 40, 540, 420, 720);
      glow.addColorStop(0, blacklight ? 'rgba(129,140,248,0.22)' : 'rgba(56,189,248,0.12)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      // Header
      ctx.fillStyle = accent;
      ctx.font = '600 22px "JetBrains Mono", monospace';
      ctx.fillText(
        `FLIGHTPASSPORT  •  ${yearFilter === 'all' ? 'ALL TIME' : yearFilter}`,
        64,
        82
      );

      ctx.fillStyle = '#F4F7FB';
      ctx.font = '800 56px "Syne", sans-serif';
      ctx.fillText(passengerName.toUpperCase(), 64, 148);

      // Mini Geodesic Route Map
      const mapX = 64;
      const mapY = 190;
      const mapW = W - 128;
      const mapH = 440;
      ctx.fillStyle = panel;
      ctx.strokeStyle = blacklight ? 'rgba(129,140,248,0.3)' : 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(mapX, mapY, mapW, mapH, 28);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(mapX, mapY, mapW, mapH, 28);
      ctx.clip();

      const proj = geoNaturalEarth1().fitExtent(
        [
          [mapX + 24, mapY + 24],
          [mapX + mapW - 24, mapY + mapH - 24],
        ],
        WORLD_COUNTRIES
      );
      const pathGen = geoPath(proj, ctx);
      ctx.beginPath();
      pathGen(WORLD_COUNTRIES);
      ctx.fillStyle = blacklight ? '#120D32' : '#111A2B';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();

      for (const f of confirmedFlights) {
        const a = getAirport(f.origin);
        const b = getAirport(f.destination);
        if (!a || !b) continue;
        ctx.beginPath();
        pathGen({
          type: 'LineString',
          coordinates: [
            [a.lon, a.lat],
            [b.lon, b.lat],
          ],
        });
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // KPI grid
      const kpis = [
        { label: 'KILOMETERS', val: stats.totalKm.toLocaleString(), hi: true },
        { label: 'MILES', val: stats.totalMiles.toLocaleString() },
        { label: 'TIME IN AIR', val: formatDuration(stats.totalDurationMinutes) },
        { label: 'FLIGHTS', val: String(stats.totalFlights) },
        { label: 'AIRPORTS', val: String(stats.uniqueAirports) },
        { label: 'COUNTRIES', val: String(stats.uniqueCountries) },
      ];

      const colW = (W - 128 - 32) / 2;
      kpis.forEach((k, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const bx = 64 + col * (colW + 32);
        const by = 668 + row * 145;
        ctx.fillStyle = panel;
        ctx.strokeStyle = 'rgba(255,255,255,0.1)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(bx, by, colW, 122, 22);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#94A3B8';
        ctx.font = '600 17px "JetBrains Mono", monospace';
        ctx.fillText(k.label, bx + 28, by + 42);

        ctx.fillStyle = k.hi ? accent : '#F4F7FB';
        ctx.font = '700 44px "JetBrains Mono", monospace';
        ctx.fillText(k.val, bx + 28, by + 96);
      });

      // Top Airports + Countries Footer
      ctx.fillStyle = panel;
      ctx.beginPath();
      ctx.roundRect(64, 1110, W - 128, 170, 24);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = secondary;
      ctx.font = '600 18px "JetBrains Mono", monospace';
      ctx.fillText(
        `${stats.earthCircumnavigations.toFixed(2)}× AROUND EARTH  •  ${stats.percentToMoon.toFixed(1)}% TO THE MOON`,
        92,
        1158
      );

      const topApts = stats.airportsRanked
        .slice(0, 5)
        .map((a) => `${a.airport.iata} (×${a.visits})`)
        .join('   ');
      ctx.fillStyle = '#F4F7FB';
      ctx.font = '500 22px "JetBrains Mono", monospace';
      ctx.fillText(`TOP AIRPORTS:  ${topApts || '—'}`, 92, 1206);

      const topCountries = stats.countriesRanked
        .slice(0, 5)
        .map((c) => c.country)
        .join('  •  ');
      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(topCountries || 'Start adding flights to collect stamps', 92, 1248);

      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `flight-passport-${passengerName.toLowerCase().replace(/\s+/g, '-')}-${yearFilter}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportingCard(false);
    }
  }

  return (
    <div className="relative mx-auto max-w-7xl px-4 pb-16 pt-4 sm:px-6">
      {/* Hidden UV Blacklight Background Compass Watermark */}
      <div className="uv-reveal pointer-events-none fixed inset-0 z-0 flex items-center justify-center overflow-hidden">
        <svg
          viewBox="0 0 600 600"
          className="h-[720px] w-[720px] opacity-[0.07]"
          aria-hidden="true"
        >
          <circle cx="300" cy="300" r="260" fill="none" stroke="#22D3EE" strokeWidth="1.5" strokeDasharray="6 6" />
          <circle cx="300" cy="300" r="200" fill="none" stroke="#E879F9" strokeWidth="1" />
          <circle cx="300" cy="300" r="130" fill="none" stroke="#818CF8" strokeWidth="1" strokeDasharray="3 5" />
          <line x1="300" y1="20" x2="300" y2="580" stroke="#22D3EE" strokeWidth="0.8" />
          <line x1="20" y1="300" x2="580" y2="300" stroke="#22D3EE" strokeWidth="0.8" />
          <text x="300" y="34" textAnchor="middle" fill="#22D3EE" fontSize="14" fontFamily="JetBrains Mono">
            N 000°
          </text>
          <text x="300" y="578" textAnchor="middle" fill="#22D3EE" fontSize="14" fontFamily="JetBrains Mono">
            S 180°
          </text>
        </svg>
      </div>

      {/* Passport Cover Header */}
      <div className="bezel-outer relative z-10 mb-6">
        <div className="bezel-inner flex flex-col justify-between gap-6 p-6 md:flex-row md:items-center md:p-8">
          <div className="flex items-start gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/15 bg-white/[0.04] text-[#F5B041] shadow-inner">
              <Stamp size={30} weight="light" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono-telemetry text-[11px] font-semibold uppercase tracking-[0.22em] text-[#F5B041]">
                  Digital Aviation Passport
                </span>
                {blacklight && (
                  <span className="rounded-full border border-cyan-400/40 bg-cyan-400/10 px-2.5 py-0.5 font-mono-telemetry text-[10px] font-semibold text-cyan-300">
                    UV SECURITY LAYER ACTIVE
                  </span>
                )}
              </div>
              <h1 className="mt-1 font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                {passengerName}
              </h1>
              <p className="mt-1 text-sm text-slate-400">
                Home Hub:{' '}
                <span className="font-mono-telemetry text-slate-200">{settings.homeAirport}</span> ·{' '}
                {stats.totalFlights} flights logged across {stats.uniqueCountries} countries
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Year Filter Pills */}
            <div className="flex flex-wrap items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] p-1">
              <button
                type="button"
                onClick={() => onYearFilterChange('all')}
                className={`rounded-full px-3 py-1 font-mono-telemetry text-xs transition ${
                  yearFilter === 'all'
                    ? 'bg-[#F5B041] font-semibold text-[#06090F]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                All Time
              </button>
              {allYears.map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => onYearFilterChange(yr)}
                  className={`rounded-full px-2.5 py-1 font-mono-telemetry text-xs transition ${
                    yearFilter === yr
                      ? 'bg-[#F5B041] font-semibold text-[#06090F]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {yr}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onToggleBlacklight}
              className={`flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition ${
                blacklight
                  ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200 shadow-[0_0_24px_rgba(34,211,238,0.28)]'
                  : 'border-white/12 bg-white/[0.04] text-slate-200 hover:bg-white/[0.08]'
              }`}
            >
              <Flashlight size={15} weight="light" />
              UV Blacklight
            </button>

            <button
              type="button"
              onClick={handleDownloadPassportCard}
              disabled={exportingCard}
              className="flex items-center gap-1.5 rounded-full bg-[#F5B041] px-4 py-2 text-xs font-bold text-[#06090F] shadow-lg transition hover:brightness-110 disabled:opacity-50"
            >
              <DownloadSimple size={15} weight="bold" />
              {exportingCard ? 'Rendering...' : 'Download Passport Card (PNG)'}
            </button>
          </div>
        </div>
      </div>

      {/* Asymmetrical Bento KPI Grid */}
      <div className="relative z-10 mb-8 grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Hero Distance Card */}
        <div className="bezel-outer lg:col-span-6">
          <div className="bezel-inner flex h-full flex-col justify-between p-6">
            <div>
              <div className="flex items-center justify-between">
                <span className="font-mono-telemetry text-xs uppercase tracking-[0.18em] text-slate-400">
                  Total Distance Flown
                </span>
                <AirplaneTilt size={20} weight="light" className="text-[#F5B041]" />
              </div>
              <div className="mt-3 flex flex-wrap items-baseline gap-3">
                <span className="font-mono-telemetry text-4xl font-semibold tracking-tight text-[#F5B041] sm:text-5xl">
                  {stats.totalKm.toLocaleString()}
                </span>
                <span className="font-mono-telemetry text-lg text-slate-400">km</span>
                <span className="font-mono-telemetry text-lg text-slate-300">
                  / {stats.totalMiles.toLocaleString()} mi
                </span>
              </div>
            </div>

            <div className="mt-6 space-y-3.5">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Earth Circumnavigations</span>
                  <span className="font-mono-telemetry font-semibold text-[#38BDF8]">
                    {stats.earthCircumnavigations.toFixed(2)}× Earth
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#F5B041] to-[#38BDF8] transition-all duration-700"
                    style={{ width: `${Math.min(100, stats.earthCircumnavigations * 40)}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Distance to the Moon (384,400 km)</span>
                  <span className="font-mono-telemetry font-semibold text-[#F5B041]">
                    {stats.percentToMoon.toFixed(1)}%
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#38BDF8] to-indigo-400 transition-all duration-700"
                    style={{ width: `${Math.min(100, stats.percentToMoon)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Time in Air + Flights & Split */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-6">
          <div className="bezel-outer">
            <div className="bezel-inner flex h-full flex-col justify-between p-5">
              <div className="flex items-center justify-between">
                <span className="font-mono-telemetry text-[11px] uppercase tracking-[0.16em] text-slate-400">
                  Time in the Sky
                </span>
                <Clock size={18} weight="light" className="text-[#38BDF8]" />
              </div>
              <div className="my-3">
                <div className="font-mono-telemetry text-3xl font-semibold text-white">
                  {formatDuration(stats.totalDurationMinutes)}
                </div>
                <div className="mt-1 font-mono-telemetry text-xs text-slate-400">
                  {(stats.totalDurationMinutes / 60 / 24).toFixed(2)} continuous days aloft
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 font-mono-telemetry text-[11px] text-slate-300">
                Avg leg:{' '}
                {stats.totalFlights > 0
                  ? formatDuration(Math.round(stats.totalDurationMinutes / stats.totalFlights))
                  : '0m'}
              </div>
            </div>
          </div>

          <div className="bezel-outer">
            <div className="bezel-inner flex h-full flex-col justify-between p-5">
              <div className="flex items-center justify-between">
                <span className="font-mono-telemetry text-[11px] uppercase tracking-[0.16em] text-slate-400">
                  Flights &amp; Trips
                </span>
                <CalendarBlank size={18} weight="light" className="text-[#F5B041]" />
              </div>
              <div className="my-3 flex items-baseline gap-4">
                <div>
                  <div className="font-mono-telemetry text-3xl font-semibold text-white">
                    {stats.totalFlights}
                  </div>
                  <div className="text-[11px] text-slate-400">Flights</div>
                </div>
                <div className="h-8 w-[1px] bg-white/10" />
                <div>
                  <div className="font-mono-telemetry text-3xl font-semibold text-[#38BDF8]">
                    {stats.totalTrips}
                  </div>
                  <div className="text-[11px] text-slate-400">Trips</div>
                </div>
              </div>
              <div>
                <div className="mb-1 flex justify-between font-mono-telemetry text-[10px] text-slate-400">
                  <span>Domestic {domesticPct}%</span>
                  <span>International {intlPct}%</span>
                </div>
                <div className="flex h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="bg-[#F5B041]" style={{ width: `${domesticPct}%` }} />
                  <div className="bg-[#38BDF8]" style={{ width: `${intlPct}%` }} />
                </div>
              </div>
            </div>
          </div>

          {/* 4-counter Network Strip */}
          <div className="bezel-outer sm:col-span-2">
            <div className="bezel-inner grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">Airports</div>
                <div className="mt-1 font-mono-telemetry text-2xl font-semibold text-white">
                  {stats.uniqueAirports}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">Cities</div>
                <div className="mt-1 font-mono-telemetry text-2xl font-semibold text-white">
                  {stats.uniqueCities}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">Countries</div>
                <div className="mt-1 font-mono-telemetry text-2xl font-semibold text-[#F5B041]">
                  {stats.uniqueCountries}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">Airlines</div>
                <div className="mt-1 font-mono-telemetry text-2xl font-semibold text-[#38BDF8]">
                  {stats.uniqueAirlines}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Digital Passport Stamp Pages */}
      <div className="bezel-outer relative z-10 mb-8">
        <div className="bezel-inner p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Globe size={18} weight="light" className="text-[#38BDF8]" />
                <h2 className="font-display text-xl font-bold text-white">
                  Passport Entry &amp; Transit Stamps
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-slate-400">
                {stats.airportsRanked.length} airport stamps collected across {stats.uniqueCountries}{' '}
                countries. Toggle UV Blacklight to inspect hidden security watermarks.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {stats.countriesRanked.map((c) => (
                <span
                  key={c.country}
                  className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 font-mono-telemetry text-[11px] text-slate-200"
                >
                  {c.countryCode} · {c.country} (×{c.visits})
                </span>
              ))}
            </div>
          </div>

          {stats.airportsRanked.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 py-12 text-center text-sm text-slate-400">
              No airport stamps in this timeframe yet.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {stats.airportsRanked.map((ap, i) => (
                <AirportStamp key={ap.airport.iata} ranked={ap} index={i} blacklight={blacklight} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Superlatives & Leaderboards */}
      <div className="relative z-10 grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Superlatives */}
        <div className="bezel-outer lg:col-span-4">
          <div className="bezel-inner h-full p-6">
            <div className="mb-4 flex items-center gap-2">
              <Trophy size={18} weight="light" className="text-[#F5B041]" />
              <h2 className="font-display text-lg font-bold text-white">Superlatives</h2>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Longest Flight
                </div>
                {stats.longestFlight ? (
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="font-mono-telemetry text-base font-semibold text-white">
                      {stats.longestFlight.origin} → {stats.longestFlight.destination}
                    </span>
                    <span className="font-mono-telemetry text-sm text-[#F5B041]">
                      {stats.longestFlight.distanceKm.toLocaleString()} km
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-slate-500">—</div>
                )}
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Shortest Flight
                </div>
                {stats.shortestFlight ? (
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="font-mono-telemetry text-base font-semibold text-white">
                      {stats.shortestFlight.origin} → {stats.shortestFlight.destination}
                    </span>
                    <span className="font-mono-telemetry text-sm text-[#38BDF8]">
                      {stats.shortestFlight.distanceKm.toLocaleString()} km
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-slate-500">—</div>
                )}
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Most Flown Route
                </div>
                {stats.mostFlownRoute ? (
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="font-mono-telemetry text-base font-semibold text-white">
                      {stats.mostFlownRoute.origin} ⇄ {stats.mostFlownRoute.destination}
                    </span>
                    <span className="font-mono-telemetry text-sm text-[#F5B041]">
                      ×{stats.mostFlownRoute.count}
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-slate-500">—</div>
                )}
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Most Visited Airport
                </div>
                {stats.mostVisitedAirport ? (
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="font-mono-telemetry text-base font-semibold text-white">
                      {stats.mostVisitedAirport.airport.iata} · {stats.mostVisitedAirport.airport.city}
                    </span>
                    <span className="font-mono-telemetry text-sm text-[#38BDF8]">
                      ×{stats.mostVisitedAirport.visits}
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-slate-500">—</div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Busiest Year
                  </div>
                  <div className="mt-1 font-mono-telemetry text-sm font-semibold text-white">
                    {stats.busiestYear ? `${stats.busiestYear.year} (${stats.busiestYear.flights})` : '—'}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Busiest Month
                  </div>
                  <div className="mt-1 font-mono-telemetry text-sm font-semibold text-white">
                    {stats.busiestMonth
                      ? `${stats.busiestMonth.month} (${stats.busiestMonth.flights})`
                      : '—'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Airlines Bar Chart */}
        <div className="bezel-outer lg:col-span-4">
          <div className="bezel-inner h-full p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-white">Airlines Flown</h2>
              <span className="font-mono-telemetry text-xs text-slate-400">
                {stats.airlinesRanked.length} carriers
              </span>
            </div>

            <div className="space-y-3.5">
              {stats.airlinesRanked.slice(0, 8).map((airline) => {
                const maxCount = stats.airlinesRanked[0]?.count || 1;
                const pct = Math.max(8, Math.round((airline.count / maxCount) * 100));
                return (
                  <div key={airline.code}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-slate-200">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: airline.color || '#38BDF8' }}
                        />
                        <span className="font-medium">{airline.name}</span>
                        <span className="font-mono-telemetry text-[11px] text-slate-400">
                          {airline.code}
                        </span>
                      </span>
                      <span className="font-mono-telemetry text-slate-300">
                        {airline.count} · {airline.km.toLocaleString()} km
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: airline.color || '#38BDF8',
                        }}
                      />
                    </div>
                  </div>
                );
              })}
              {stats.airlinesRanked.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500">No airline data</div>
              )}
            </div>
          </div>
        </div>

        {/* Top Routes & Airports */}
        <div className="bezel-outer lg:col-span-4">
          <div className="bezel-inner h-full p-6">
            <div className="mb-4 flex items-center gap-2">
              <MapPin size={18} weight="light" className="text-[#38BDF8]" />
              <h2 className="font-display text-lg font-bold text-white">Top Routes &amp; Hubs</h2>
            </div>

            <div className="space-y-2.5">
              {stats.routesRanked.slice(0, 6).map((r) => {
                const orig = getAirport(r.origin);
                const dest = getAirport(r.destination);
                return (
                  <div
                    key={`${r.origin}-${r.destination}`}
                    className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="font-mono-telemetry text-sm font-semibold text-white">
                        {r.origin} ⇄ {r.destination}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {orig?.city ?? r.origin} ↔ {dest?.city ?? r.destination}
                      </div>
                    </div>
                    <div className="ml-3 text-right font-mono-telemetry">
                      <div className="text-xs font-semibold text-[#F5B041]">×{r.count}</div>
                      <div className="text-[10px] text-slate-400">
                        {r.distanceKm.toLocaleString()} km
                      </div>
                    </div>
                  </div>
                );
              })}
              {stats.routesRanked.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500">No routes yet</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
