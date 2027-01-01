import { useEffect, useMemo, useRef, useState } from 'react';
import { geoGraticule10, geoInterpolate, geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldAtlas from 'world-atlas/countries-110m.json';
import {
  ArrowCounterClockwise,
  ArrowsOutSimple,
  Globe,
  Minus,
  Pause,
  Play,
  Plus,
} from '@phosphor-icons/react';
import { formatDuration, getAirline, getAirport } from '@shared/airports';
import { computePassportStats } from '@shared/stats';
import type { Airport, FlightRecord } from '@shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WORLD_COUNTRIES = feature(worldAtlas as any, (worldAtlas as any).objects.countries) as any;
const GRATICULE = geoGraticule10();

interface MapTimelineViewProps {
  flights: FlightRecord[];
  allYears: number[];
  yearFilter: number | 'all';
  onYearFilterChange: (yr: number | 'all') => void;
  darkMode: boolean;
}

function formatMonthYear(dateStr: string): string {
  const [y, m] = dateStr.split('-').map(Number);
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  if (!y || !m || m < 1 || m > 12) return dateStr;
  return `${months[m - 1]} ${y}`;
}

function drawJetIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
  fill: string
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(size * 1.15, 0);
  ctx.lineTo(size * 0.25, -size * 0.26);
  ctx.lineTo(-size * 0.25, -size * 1.05);
  ctx.lineTo(-size * 0.55, -size * 1.05);
  ctx.lineTo(-size * 0.28, -size * 0.24);
  ctx.lineTo(-size * 0.78, -size * 0.18);
  ctx.lineTo(-size * 1.05, -size * 0.48);
  ctx.lineTo(-size * 1.2, -size * 0.48);
  ctx.lineTo(-size * 1.0, 0);
  ctx.lineTo(-size * 1.2, size * 0.48);
  ctx.lineTo(-size * 1.05, size * 0.48);
  ctx.lineTo(-size * 0.78, size * 0.18);
  ctx.lineTo(-size * 0.28, size * 0.24);
  ctx.lineTo(-size * 0.55, size * 1.05);
  ctx.lineTo(-size * 0.25, size * 1.05);
  ctx.lineTo(size * 0.25, size * 0.26);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function MapTimelineView({
  flights,
  allYears,
  yearFilter,
  onYearFilterChange,
  darkMode,
}: MapTimelineViewProps) {
  const confirmedFlights = useMemo(
    () =>
      [...flights]
        .filter((f) => f.status !== 'cancelled')
        .sort((a, b) => a.date.localeCompare(b.date)),
    [flights]
  );

  const stats = useMemo(
    () => computePassportStats(confirmedFlights, yearFilter),
    [confirmedFlights, yearFilter]
  );

  const [cursor, setCursor] = useState<number>(confirmedFlights.length);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [hovered, setHovered] = useState<{
    airport: Airport;
    visits: number;
    firstDate: string;
    x: number;
    y: number;
  } | null>(null);

  const [view, setView] = useState<{ lon: number; lat: number; zoom: number }>({
    lon: 55,
    lat: 26,
    zoom: 1.5,
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 1200, h: 520 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startLon: number;
    startLat: number;
  }>({ active: false, startX: 0, startY: 0, startLon: 0, startLat: 0 });
  const screenNodesRef = useRef<
    Array<{ airport: Airport; visits: number; firstDate: string; x: number; y: number }>
  >([]);

  const fitRoutes = () => {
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
    if (lons.length === 0) {
      setView({ lon: 20, lat: 22, zoom: 1 });
      return;
    }
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const spanLon = Math.max(24, maxLon - minLon);
    const spanLat = Math.max(16, maxLat - minLat);
    const zoom = Math.max(1, Math.min(4.2, Math.min(280 / spanLon, 120 / spanLat)));
    setView({
      lon: (minLon + maxLon) / 2,
      lat: (minLat + maxLat) / 2,
      zoom,
    });
  };

  useEffect(() => {
    setCursor(confirmedFlights.length);
    setPlaying(false);
    fitRoutes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmedFlights.length, yearFilter]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ w: rect.width, h: rect.height });
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setCursor((prev) => {
        const next = prev + dt * 0.85 * speed;
        if (next >= confirmedFlights.length) {
          setPlaying(false);
          return confirmedFlights.length;
        }
        return next;
      });
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [playing, speed, confirmedFlights.length]);

  const activeLegIndex = Math.min(
    confirmedFlights.length - 1,
    Math.max(0, Math.floor(cursor === confirmedFlights.length ? cursor - 1 : cursor))
  );
  const activeFlight = confirmedFlights.length > 0 ? confirmedFlights[activeLegIndex] : undefined;

  const displayStats = useMemo(() => {
    if (confirmedFlights.length === 0 || cursor <= 0) {
      return { km: 0, miles: 0, dur: 0, flights: 0, trips: 0, airports: 0, countries: 0 };
    }
    if (cursor >= confirmedFlights.length) {
      return {
        km: stats.totalKm,
        miles: stats.totalMiles,
        dur: stats.totalDurationMinutes,
        flights: stats.totalFlights,
        trips: stats.totalTrips,
        airports: stats.uniqueAirports,
        countries: stats.uniqueCountries,
      };
    }
    const i = Math.floor(cursor);
    const frac = cursor - i;
    const prev = i > 0 ? stats.timeline[i - 1] : undefined;
    const curr = stats.timeline[i];
    if (!curr) {
      return { km: 0, miles: 0, dur: 0, flights: 0, trips: 0, airports: 0, countries: 0 };
    }
    return {
      km: Math.round((prev?.cumulativeKm ?? 0) + (curr.cumulativeKm - (prev?.cumulativeKm ?? 0)) * frac),
      miles: Math.round(
        (prev?.cumulativeMiles ?? 0) + (curr.cumulativeMiles - (prev?.cumulativeMiles ?? 0)) * frac
      ),
      dur: Math.round(
        (prev?.cumulativeDurationMinutes ?? 0) +
          (curr.cumulativeDurationMinutes - (prev?.cumulativeDurationMinutes ?? 0)) * frac
      ),
      flights: curr.cumulativeFlights,
      trips: curr.cumulativeTrips,
      airports: curr.cumulativeAirports,
      countries: curr.cumulativeCountries,
    };
  }, [confirmedFlights.length, cursor, stats]);

  // Draw crisp printed-atlas canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const ocean = darkMode ? '#181816' : '#EAE6DC';
    const land = darkMode ? '#242421' : '#FAF8F4';
    const border = darkMode ? '#3A3A35' : '#CFC9BD';
    const grat = darkMode ? 'rgba(255,255,255,0.045)' : 'rgba(22,22,20,0.055)';
    const routeInk = darkMode ? 'rgba(242,239,233,0.38)' : 'rgba(22,22,20,0.32)';
    const vermilion = darkMode ? '#E0523E' : '#C83E2B';
    const dotInk = darkMode ? '#F2EFE9' : '#161614';
    const labelInk = darkMode ? '#F2EFE9' : '#161614';

    ctx.fillStyle = ocean;
    ctx.fillRect(0, 0, size.w, size.h);

    const baseScale = Math.min(size.w / 5.4, size.h / 2.65);
    const proj = geoNaturalEarth1().scale(baseScale * view.zoom).translate([0, 0]);
    const centerPt = proj([view.lon, view.lat]) ?? [0, 0];
    proj.translate([size.w / 2 - centerPt[0], size.h / 2 - centerPt[1]]);
    const path = geoPath(proj, ctx);

    ctx.beginPath();
    path(GRATICULE);
    ctx.strokeStyle = grat;
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.beginPath();
    path(WORLD_COUNTRIES);
    ctx.fillStyle = land;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 0.9;
    ctx.stroke();

    const routeCounts = new Map<string, number>();
    const completeCount = Math.min(confirmedFlights.length, Math.floor(cursor));
    const visits = new Map<string, { airport: Airport; visits: number; firstDate: string }>();

    const touchAirport = (code: string, date: string) => {
      const ap = getAirport(code);
      if (!ap) return;
      const existing = visits.get(code);
      if (existing) existing.visits += 1;
      else visits.set(code, { airport: ap, visits: 1, firstDate: date });
    };

    for (let i = 0; i < completeCount; i++) {
      const f = confirmedFlights[i];
      const a = getAirport(f.origin);
      const b = getAirport(f.destination);
      if (!a || !b) continue;
      touchAirport(a.iata, f.date);
      touchAirport(b.iata, f.date);
      const key = [a.iata, b.iata].sort().join('-');
      const count = (routeCounts.get(key) ?? 0) + 1;
      routeCounts.set(key, count);

      ctx.beginPath();
      path({
        type: 'LineString',
        coordinates: [
          [a.lon, a.lat],
          [b.lon, b.lat],
        ],
      });
      ctx.strokeStyle = routeInk;
      ctx.lineWidth = Math.min(3.5, 1.35 + (count - 1) * 0.55);
      ctx.stroke();
    }

    // Active flight leg
    if (cursor < confirmedFlights.length && cursor > 0) {
      const idx = Math.floor(cursor);
      const frac = Math.max(0.01, cursor - idx);
      const f = confirmedFlights[idx];
      const a = getAirport(f.origin);
      const b = getAirport(f.destination);
      if (a && b) {
        touchAirport(a.iata, f.date);
        touchAirport(b.iata, f.date);
        const interp = geoInterpolate([a.lon, a.lat], [b.lon, b.lat]);
        const steps = Math.max(8, Math.round(48 * frac));
        const coords: [number, number][] = [];
        for (let s = 0; s <= steps; s++) coords.push(interp((s / steps) * frac));

        // Dashed preview of remaining leg
        ctx.save();
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        path({
          type: 'LineString',
          coordinates: [
            [a.lon, a.lat],
            [b.lon, b.lat],
          ],
        });
        ctx.strokeStyle = darkMode ? 'rgba(224,82,62,0.3)' : 'rgba(200,62,43,0.28)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();

        // Drawn portion in crisp vermilion
        ctx.beginPath();
        path({ type: 'LineString', coordinates: coords });
        ctx.strokeStyle = vermilion;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.stroke();

        const pHead = proj(interp(frac));
        const pTail = proj(interp(Math.max(0, frac - 0.03)));
        if (pHead && pTail) {
          drawJetIcon(
            ctx,
            pHead[0],
            pHead[1],
            Math.atan2(pHead[1] - pTail[1], pHead[0] - pTail[0]),
            9,
            vermilion
          );
        }
      }
    } else if (confirmedFlights.length > 0 && cursor >= confirmedFlights.length) {
      // Highlight most recent flight route softly on resting view
      const last = confirmedFlights[confirmedFlights.length - 1];
      const a = getAirport(last.origin);
      const b = getAirport(last.destination);
      if (a && b) {
        ctx.beginPath();
        path({
          type: 'LineString',
          coordinates: [
            [a.lon, a.lat],
            [b.lon, b.lat],
          ],
        });
        ctx.strokeStyle = vermilion;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
    }

    // Airport nodes & crisp mono labels
    const nodes: Array<{ airport: Airport; visits: number; firstDate: string; x: number; y: number }> = [];
    for (const entry of visits.values()) {
      const pt = proj([entry.airport.lon, entry.airport.lat]);
      if (!pt) continue;
      const isEndpoint =
        activeFlight &&
        (entry.airport.iata === activeFlight.origin ||
          entry.airport.iata === activeFlight.destination);
      const r = Math.min(7, 3.2 + Math.sqrt(entry.visits) * 0.9);
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], r, 0, Math.PI * 2);
      ctx.fillStyle = isEndpoint ? vermilion : dotInk;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = land;
      ctx.stroke();

      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = isEndpoint ? vermilion : labelInk;
      ctx.fillText(entry.airport.iata, pt[0], pt[1] - r - 5);

      nodes.push({ ...entry, x: pt[0], y: pt[1] });
    }
    screenNodesRef.current = nodes;
  }, [size, view, confirmedFlights, cursor, activeFlight, darkMode]);

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startLon: view.lon,
      startLat: view.lat,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      const degPerPx = 0.28 / view.zoom;
      setView((v) => ({
        ...v,
        lon: Math.max(-165, Math.min(165, dragRef.current.startLon - dx * degPerPx)),
        lat: Math.max(-65, Math.min(75, dragRef.current.startLat + dy * degPerPx)),
      }));
      setHovered(null);
      return;
    }

    let nearest = null as (typeof screenNodesRef.current)[number] | null;
    let bestD = 18;
    for (const node of screenNodesRef.current) {
      const d = Math.hypot(node.x - mx, node.y - my);
      if (d < bestD) {
        bestD = d;
        nearest = node;
      }
    }
    setHovered(nearest);
  }

  function handlePointerUp() {
    dragRef.current.active = false;
  }

  function handleWheel(e: React.WheelEvent<HTMLCanvasElement>) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    setView((v) => ({ ...v, zoom: Math.max(0.9, Math.min(6, v.zoom * factor)) }));
  }

  const activeAirline = activeFlight?.airlineCode ? getAirline(activeFlight.airlineCode) : undefined;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Header Row */}
      <div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-[2.4rem] leading-[1.05] text-[var(--ink)] sm:text-[3rem]">
            Flight Atlas
          </h1>
          <p className="mt-1 text-[15px] text-[var(--ink-secondary)]">
            {confirmedFlights.length > 0
              ? `Every route flown since ${formatMonthYear(confirmedFlights[0].date)}. Drag to pan, scroll to zoom, or press play.`
              : 'No flights logged yet. Connect an inbox, calendar link, or upload a ticket.'}
          </p>
        </div>

        {/* Crisp rectangular year filter bar */}
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] p-1">
          <button
            type="button"
            onClick={() => onYearFilterChange('all')}
            className={`rounded px-3 py-1 text-[13px] font-medium transition-colors ${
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
              className={`rounded px-2.5 py-1 font-mono-data text-[13px] font-medium transition-colors ${
                yearFilter === yr
                  ? 'bg-[var(--ink)] text-[var(--bg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
              }`}
            >
              {yr}
            </button>
          ))}
        </div>
      </div>

      {/* Telemetry Summary Bar — flat hairline grid */}
      <div className="editorial-card mb-4 grid grid-cols-2 divide-x divide-y divide-[var(--border)] sm:grid-cols-4 sm:divide-y-0 lg:grid-cols-7">
        {[
          { label: 'Kilometers', value: displayStats.km.toLocaleString(), accent: true },
          { label: 'Miles', value: displayStats.miles.toLocaleString() },
          { label: 'Air Time', value: formatDuration(displayStats.dur) },
          { label: 'Flights', value: String(displayStats.flights) },
          { label: 'Trips', value: String(displayStats.trips) },
          { label: 'Airports', value: String(displayStats.airports) },
          { label: 'Countries', value: String(displayStats.countries) },
        ].map((item) => (
          <div key={item.label} className="px-4 py-3.5">
            <div className="text-[12px] font-medium uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              {item.label}
            </div>
            <div
              className={`mt-1 font-mono-data text-[1.35rem] font-semibold leading-none ${
                item.accent ? 'text-[var(--accent)]' : 'text-[var(--ink)]'
              }`}
            >
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {/* Printed-Atlas Interactive Map */}
      <div className="editorial-card relative overflow-hidden">
        <div
          ref={containerRef}
          className="relative h-[430px] w-full select-none sm:h-[520px] lg:h-[560px]"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              dragRef.current.active = false;
              setHovered(null);
            }}
            onWheel={handleWheel}
            className="h-full w-full cursor-grab active:cursor-grabbing"
          />

          {/* Compact Zoom Controls */}
          <div className="absolute right-3 top-3 flex flex-col overflow-hidden rounded-md border border-[var(--border-strong)] bg-[var(--surface)]">
            <button
              type="button"
              onClick={() => setView((v) => ({ ...v, zoom: Math.min(6, v.zoom * 1.25) }))}
              className="border-b border-[var(--border)] p-2 text-[var(--ink)] hover:bg-[var(--surface-2)]"
              title="Zoom in"
            >
              <Plus size={15} />
            </button>
            <button
              type="button"
              onClick={() => setView((v) => ({ ...v, zoom: Math.max(0.9, v.zoom * 0.8) }))}
              className="border-b border-[var(--border)] p-2 text-[var(--ink)] hover:bg-[var(--surface-2)]"
              title="Zoom out"
            >
              <Minus size={15} />
            </button>
            <button
              type="button"
              onClick={fitRoutes}
              className="border-b border-[var(--border)] p-2 text-[var(--ink)] hover:bg-[var(--surface-2)]"
              title="Fit routes"
            >
              <ArrowsOutSimple size={15} />
            </button>
            <button
              type="button"
              onClick={() => setView({ lon: 20, lat: 22, zoom: 1 })}
              className="p-2 text-[var(--ink)] hover:bg-[var(--surface-2)]"
              title="World view"
            >
              <Globe size={15} />
            </button>
          </div>

          {/* Hover Tooltip */}
          {hovered && (
            <div
              className="pointer-events-none absolute z-20 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-[13px]"
              style={{
                left: Math.min(size.w - 190, Math.max(12, hovered.x + 12)),
                top: Math.max(12, hovered.y - 68),
              }}
            >
              <div className="font-mono-data font-semibold text-[var(--accent)]">
                {hovered.airport.iata} · {hovered.airport.city}
              </div>
              <div className="text-[12px] text-[var(--ink-secondary)]">
                {hovered.airport.country} · {hovered.visits} visit{hovered.visits > 1 ? 's' : ''}
              </div>
              <div className="font-mono-data text-[11px] text-[var(--ink-muted)]">
                First: {formatMonthYear(hovered.firstDate)}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Timeline Scrubber Strip */}
        <div className="flex flex-col gap-3 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4">
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (confirmedFlights.length === 0) return;
                if (cursor >= confirmedFlights.length) setCursor(0.01);
                setPlaying((p) => !p);
              }}
              className="btn-accent !px-3 !py-2"
              aria-label={playing ? 'Pause playback' : 'Play timeline'}
            >
              {playing ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
              <span className="text-[13px]">{playing ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCursor(confirmedFlights.length > 0 ? 0.01 : 0);
                setPlaying(true);
              }}
              className="btn-secondary !px-2.5 !py-2"
              title="Replay from first flight"
              aria-label="Replay"
            >
              <ArrowCounterClockwise size={16} />
            </button>
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(1, confirmedFlights.length)}
            step={0.05}
            value={Math.min(cursor, Math.max(1, confirmedFlights.length))}
            onChange={(e) => {
              setPlaying(false);
              setCursor(Number(e.target.value));
            }}
            className="atlas-slider min-w-0 flex-1"
            aria-label="Flight timeline scrubber"
          />

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 sm:justify-end">
            {activeFlight && (
              <div className="font-mono-data text-[13px] text-[var(--ink)]">
                <span className="text-[var(--ink-muted)]">{formatMonthYear(activeFlight.date)}</span>{' '}
                <strong className="font-semibold text-[var(--accent)]">{activeFlight.origin}</strong>{' '}
                → <strong className="font-semibold">{activeFlight.destination}</strong>{' '}
                <span className="text-[var(--ink-secondary)]">
                  {activeFlight.flightNumber || activeAirline?.name || ''} ·{' '}
                  {activeFlight.distanceKm.toLocaleString()} km
                </span>
              </div>
            )}

            <div className="flex items-center rounded border border-[var(--border)] p-0.5">
              {[0.5, 1, 2, 4].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  className={`rounded-sm px-2 py-0.5 font-mono-data text-[12px] ${
                    speed === s
                      ? 'bg-[var(--ink)] text-[var(--bg)]'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
