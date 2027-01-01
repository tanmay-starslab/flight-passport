import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { geoGraticule10, geoInterpolate, geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldAtlas from 'world-atlas/countries-110m.json';
import {
  ArrowsOutSimple,
  GlobeHemisphereEast,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Pause,
  Play,
  ArrowCounterClockwise,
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
  onYearFilterChange: (year: number | 'all') => void;
  blacklight: boolean;
}

interface HoveredAirport {
  airport: Airport;
  visits: number;
  firstDate: string;
  screenX: number;
  screenY: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatMonthYear(dateStr: string): string {
  const [y, m] = dateStr.split('-').map(Number);
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  if (!y || !m || m < 1 || m > 12) return dateStr;
  return `${months[m - 1]} ${y}`;
}

function drawJet(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  size: number,
  fill: string,
  glow: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  ctx.shadowColor = glow;
  ctx.shadowBlur = 14;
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
  blacklight,
}: MapTimelineViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 1200, height: 740 });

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

  // Scrubber progress: float in [0, confirmedFlights.length], defaults to full network (100%)
  const [progress, setProgress] = useState<number>(confirmedFlights.length);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(1);
  const [hovered, setHovered] = useState<HoveredAirport | null>(null);

  // Camera transform in pan/zoom coordinates
  const [camera, setCamera] = useState<{ lon: number; lat: number; zoom: number }>({
    lon: 28,
    lat: 24,
    zoom: 1,
  });

  const dragRef = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    startLon: number;
    startLat: number;
  }>({ dragging: false, startX: 0, startY: 0, startLon: 28, startLat: 24 });

  // Reset scrubber to full completion whenever the filtered flight list changes
  useEffect(() => {
    setPlaying(false);
    setProgress(confirmedFlights.length);
  }, [confirmedFlights.length, yearFilter]);

  // Fit network camera helper
  const fitNetwork = useCallback(() => {
    if (confirmedFlights.length === 0) {
      setCamera({ lon: 20, lat: 20, zoom: 1 });
      return;
    }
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
      setCamera({ lon: 20, lat: 20, zoom: 1 });
      return;
    }
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const spanLon = Math.max(16, maxLon - minLon);
    const spanLat = Math.max(12, maxLat - minLat);

    const zoomLon = 240 / spanLon;
    const zoomLat = 125 / spanLat;
    const zoom = clamp(Math.min(zoomLon, zoomLat), 1.0, 4.2);

    setCamera({
      lon: (minLon + maxLon) / 2,
      lat: clamp((minLat + maxLat) / 2, -55, 65),
      zoom,
    });
  }, [confirmedFlights]);

  useEffect(() => {
    fitNetwork();
  }, [fitNetwork]);

  // ResizeObserver for crisp high-DPI canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.round(entry.contentRect.width));
        const h = Math.max(460, Math.round(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Playback RAF loop
  useEffect(() => {
    if (!playing || confirmedFlights.length === 0) return;
    let last = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      // Base rate: ~0.95 flights per second at 1x
      const step = dt * 0.95 * speed;
      setProgress((prev) => {
        const next = prev + step;
        if (next >= confirmedFlights.length) {
          setPlaying(false);
          return confirmedFlights.length;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, speed, confirmedFlights.length]);

  const airportStatsMap = useMemo(() => {
    const map = new Map<string, { airport: Airport; visits: number; firstDate: string }>();
    const limitIdx = Math.ceil(progress);
    const slice = confirmedFlights.slice(0, clamp(limitIdx, 0, confirmedFlights.length));
    for (const f of slice) {
      for (const code of [f.origin, f.destination]) {
        const ap = getAirport(code);
        if (!ap) continue;
        const existing = map.get(code);
        if (!existing) {
          map.set(code, { airport: ap, visits: 1, firstDate: f.date });
        } else {
          existing.visits += 1;
        }
      }
    }
    return map;
  }, [confirmedFlights, progress]);

  // Build active projection
  const projection = useMemo(() => {
    const baseScale = Math.min(size.width / 5.2, size.height / 2.7) * camera.zoom;
    const proj = geoNaturalEarth1().scale(baseScale).translate([0, 0]);
    const center = proj([camera.lon, camera.lat]) ?? [0, 0];
    proj.translate([size.width / 2 - center[0], size.height * 0.51 - center[1]]);
    return proj;
  }, [size.width, size.height, camera]);

  // Draw Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = size.width;
    const h = size.height;

    const colors = blacklight
      ? {
          bg: '#05040E',
          glow: 'rgba(129, 140, 248, 0.24)',
          land: '#100B2A',
          border: 'rgba(129, 140, 248, 0.30)',
          grat: 'rgba(34, 211, 238, 0.08)',
          arcDone: '#E879F9',
          arcActive: '#22D3EE',
          dot: '#22D3EE',
          dotActive: '#E879F9',
          plane: '#FFFFFF',
        }
      : {
          bg: '#06090F',
          glow: 'rgba(56, 189, 248, 0.14)',
          land: '#0F1726',
          border: 'rgba(148, 163, 184, 0.18)',
          grat: 'rgba(56, 189, 248, 0.055)',
          arcDone: '#F5B041',
          arcActive: '#38BDF8',
          dot: '#F5B041',
          dotActive: '#38BDF8',
          plane: '#F4F7FB',
        };

    // Background + radial atmospheric glow
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, w, h);

    const grad = ctx.createRadialGradient(w * 0.5, h * 0.48, 20, w * 0.5, h * 0.48, Math.max(w, h) * 0.6);
    grad.addColorStop(0, colors.glow);
    grad.addColorStop(1, 'rgba(6, 9, 15, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const pathGen = geoPath(projection, ctx);

    // Graticule
    ctx.beginPath();
    pathGen(GRATICULE);
    ctx.strokeStyle = colors.grat;
    ctx.lineWidth = 0.85;
    ctx.stroke();

    // Countries
    ctx.beginPath();
    pathGen(WORLD_COUNTRIES);
    ctx.fillStyle = colors.land;
    ctx.fill();
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 0.9;
    ctx.stroke();

    if (confirmedFlights.length === 0) return;

    const isComplete = progress >= confirmedFlights.length;
    const activeIndex = isComplete ? -1 : clamp(Math.floor(progress), 0, confirmedFlights.length - 1);
    const legT = isComplete ? 1 : clamp(progress - activeIndex, 0, 1);
    const completedCount = isComplete ? confirmedFlights.length : activeIndex;

    // Route frequency map up to completedCount
    const routeCounts = new Map<string, number>();
    for (let i = 0; i < completedCount; i++) {
      const f = confirmedFlights[i];
      const key = [f.origin, f.destination].sort().join('-');
      routeCounts.set(key, (routeCounts.get(key) ?? 0) + 1);
    }

    // Completed geodesic arcs
    const drawnRoutes = new Set<string>();
    for (let i = 0; i < completedCount; i++) {
      const f = confirmedFlights[i];
      const key = [f.origin, f.destination].sort().join('-');
      if (drawnRoutes.has(key)) continue;
      drawnRoutes.add(key);

      const orig = getAirport(f.origin);
      const dest = getAirport(f.destination);
      if (!orig || !dest) continue;

      const freq = routeCounts.get(key) ?? 1;
      const widthScale = Math.min(3.4, 1.35 + (freq - 1) * 0.45);
      const alphaScale = Math.min(0.88, 0.36 + freq * 0.12);

      ctx.save();
      ctx.beginPath();
      pathGen({
        type: 'LineString',
        coordinates: [
          [orig.lon, orig.lat],
          [dest.lon, dest.lat],
        ],
      });
      ctx.strokeStyle = colors.arcDone;
      ctx.globalAlpha = alphaScale;
      ctx.lineWidth = widthScale;
      if (blacklight) {
        ctx.shadowColor = colors.arcDone;
        ctx.shadowBlur = 10;
      }
      ctx.stroke();
      ctx.restore();
    }

    // Active animated leg
    if (activeIndex >= 0) {
      const activeFlight = confirmedFlights[activeIndex];
      const orig = getAirport(activeFlight.origin);
      const dest = getAirport(activeFlight.destination);
      if (orig && dest) {
        const interp = geoInterpolate([orig.lon, orig.lat], [dest.lon, dest.lat]);
        const p = clamp(legT, 0.005, 1);
        const steps = Math.max(8, Math.round(44 * p));
        const coords: [number, number][] = [];
        for (let s = 0; s <= steps; s++) {
          coords.push(interp((s / steps) * p));
        }

        // Faint dashed full route
        ctx.save();
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        pathGen({
          type: 'LineString',
          coordinates: [
            [orig.lon, orig.lat],
            [dest.lon, dest.lat],
          ],
        });
        ctx.strokeStyle = colors.arcActive;
        ctx.globalAlpha = 0.25;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();

        // Bright contrail
        ctx.save();
        ctx.beginPath();
        pathGen({ type: 'LineString', coordinates: coords });
        ctx.strokeStyle = colors.arcActive;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.shadowColor = colors.arcActive;
        ctx.shadowBlur = 14;
        ctx.stroke();
        ctx.restore();

        // Pulse rings + plane
        const headGeo = interp(p);
        const tailGeo = interp(Math.max(0, p - 0.03));
        const pHead = projection(headGeo);
        const pTail = projection(tailGeo);

        for (const ap of [orig, dest]) {
          const pt = projection([ap.lon, ap.lat]);
          if (!pt) continue;
          const pulseR = 6 + ((legT * 18) % 12);
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], pulseR, 0, Math.PI * 2);
          ctx.strokeStyle = colors.dotActive;
          ctx.globalAlpha = 0.55 * (1 - ((legT * 18) % 12) / 12);
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }

        if (pHead && pTail) {
          const ang = Math.atan2(pHead[1] - pTail[1], pHead[0] - pTail[0]);
          drawJet(ctx, pHead[0], pHead[1], ang, 9.5, colors.plane, colors.arcActive);
        }
      }
    }

    // Airport dots scaled by visit count
    for (const [code, info] of airportStatsMap.entries()) {
      const pt = projection([info.airport.lon, info.airport.lat]);
      if (!pt) continue;
      const r = clamp(2.8 + Math.sqrt(info.visits) * 1.15, 3, 7.5);
      const isHovered = hovered?.airport.iata === code;

      ctx.save();
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], isHovered ? r + 2 : r, 0, Math.PI * 2);
      ctx.fillStyle = isHovered ? colors.arcActive : colors.dot;
      if (blacklight || isHovered) {
        ctx.shadowColor = isHovered ? colors.arcActive : colors.dot;
        ctx.shadowBlur = 12;
      }
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = colors.bg;
      ctx.stroke();
      ctx.restore();

      if (camera.zoom >= 2.0 || info.visits >= 4 || isHovered) {
        ctx.save();
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(244, 247, 251, 0.85)';
        ctx.textAlign = 'center';
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur = 4;
        ctx.fillText(code, pt[0], pt[1] - r - 5);
        ctx.restore();
      }
    }
  }, [size, projection, confirmedFlights, progress, airportStatsMap, hovered, camera.zoom, blacklight]);

  // Pointer drag + hover
  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      startLon: camera.lon,
      startLat: camera.lat,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (dragRef.current.dragging) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      const degPerPx = 62 / (Math.min(size.width, size.height) * camera.zoom);
      setCamera((prev) => ({
        ...prev,
        lon: clamp(dragRef.current.startLon - dx * degPerPx * 1.4, -175, 175),
        lat: clamp(dragRef.current.startLat + dy * degPerPx * 1.2, -72, 72),
      }));
      setHovered(null);
      return;
    }

    // Hover hit test
    let found: HoveredAirport | null = null;
    let bestDist = 16;
    for (const info of airportStatsMap.values()) {
      const pt = projection([info.airport.lon, info.airport.lat]);
      if (!pt) continue;
      const dist = Math.hypot(pt[0] - mx, pt[1] - my);
      if (dist < bestDist) {
        bestDist = dist;
        found = {
          airport: info.airport,
          visits: info.visits,
          firstDate: info.firstDate,
          screenX: pt[0],
          screenY: pt[1],
        };
      }
    }
    setHovered(found);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    if (dragRef.current.dragging) {
      dragRef.current.dragging = false;
      try {
        (e.currentTarget as HTMLCanvasElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  }

  function handleWheel(e: React.WheelEvent<HTMLCanvasElement>) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setCamera((prev) => ({
      ...prev,
      zoom: clamp(prev.zoom * factor, 0.9, 6.5),
    }));
  }

  // Synchronized live telemetry from stats.timeline
  const liveTelemetry = useMemo(() => {
    if (confirmedFlights.length === 0 || stats.timeline.length === 0) {
      return {
        km: 0,
        miles: 0,
        duration: 0,
        flights: 0,
        trips: 0,
        airports: 0,
        countries: 0,
        activeFlight: undefined as FlightRecord | undefined,
      };
    }

    if (progress >= confirmedFlights.length) {
      return {
        km: stats.totalKm,
        miles: stats.totalMiles,
        duration: stats.totalDurationMinutes,
        flights: stats.totalFlights,
        trips: stats.totalTrips,
        airports: stats.uniqueAirports,
        countries: stats.uniqueCountries,
        activeFlight: confirmedFlights[confirmedFlights.length - 1],
      };
    }

    const idx = clamp(Math.floor(progress), 0, confirmedFlights.length - 1);
    const t = clamp(progress - idx, 0, 1);
    const prev = idx > 0 ? stats.timeline[idx - 1] : undefined;
    const curr = stats.timeline[idx];

    return {
      km: Math.round((prev?.cumulativeKm ?? 0) + (curr.cumulativeKm - (prev?.cumulativeKm ?? 0)) * t),
      miles: Math.round(
        (prev?.cumulativeMiles ?? 0) + (curr.cumulativeMiles - (prev?.cumulativeMiles ?? 0)) * t
      ),
      duration: Math.round(
        (prev?.cumulativeDurationMinutes ?? 0) +
          (curr.cumulativeDurationMinutes - (prev?.cumulativeDurationMinutes ?? 0)) * t
      ),
      flights: t > 0.1 ? curr.cumulativeFlights : prev?.cumulativeFlights ?? 0,
      trips: t > 0.1 ? curr.cumulativeTrips : prev?.cumulativeTrips ?? 0,
      airports: t > 0.25 ? curr.cumulativeAirports : prev?.cumulativeAirports ?? 0,
      countries: t > 0.25 ? curr.cumulativeCountries : prev?.cumulativeCountries ?? 0,
      activeFlight: confirmedFlights[idx],
    };
  }, [confirmedFlights, stats, progress]);

  function handlePlayPause() {
    if (confirmedFlights.length === 0) return;
    if (playing) {
      setPlaying(false);
    } else {
      if (progress >= confirmedFlights.length - 0.05) {
        setProgress(0);
      }
      setPlaying(true);
    }
  }

  function handleRestart() {
    if (confirmedFlights.length === 0) return;
    setProgress(0);
    setPlaying(true);
  }

  const sliderPct =
    confirmedFlights.length > 0 ? (progress / confirmedFlights.length) * 100 : 100;

  const activeCallout = useMemo(() => {
    const f = liveTelemetry.activeFlight;
    if (!f) return null;
    const airline = f.airlineCode ? getAirline(f.airlineCode) : undefined;
    const carrier = [f.airlineName || airline?.name, f.flightNumber].filter(Boolean).join(' ');
    return {
      monthYear: formatMonthYear(f.date),
      route: `${f.origin} → ${f.destination}`,
      carrier,
      distance: `${f.distanceKm.toLocaleString()} km`,
    };
  }, [liveTelemetry.activeFlight]);

  return (
    <div className="relative mx-auto w-full max-w-[1600px] px-3 pb-6 pt-2 sm:px-6">
      <div
        ref={containerRef}
        className="relative h-[calc(100vh-8.25rem)] min-h-[540px] w-full overflow-hidden rounded-[2rem] border border-white/[0.08] bg-[#06090F] shadow-2xl"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            dragRef.current.dragging = false;
            setHovered(null);
          }}
          onWheel={handleWheel}
          className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
        />

        {/* UV Blacklight Hidden Coordinates Overlay */}
        <div className="uv-reveal pointer-events-none absolute inset-x-6 top-1/2 flex -translate-y-1/2 justify-between font-mono-telemetry text-[10px] tracking-[0.22em] text-cyan-300/40">
          <span>LAT {camera.lat.toFixed(2)}°</span>
          <span>LON {camera.lon.toFixed(2)}°</span>
        </div>

        {/* Hover Airport Tooltip */}
        {hovered && (
          <div
            style={{
              left: clamp(hovered.screenX + 14, 16, size.width - 230),
              top: clamp(hovered.screenY - 54, 16, size.height - 140),
            }}
            className="pointer-events-none absolute z-20 w-52 rounded-2xl border border-white/15 bg-[#0B101B]/95 p-3 shadow-2xl backdrop-blur-xl"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono-telemetry text-sm font-bold text-[#F5B041]">
                {hovered.airport.iata}
              </span>
              <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono-telemetry text-[10px] text-[#38BDF8]">
                ×{hovered.visits}
              </span>
            </div>
            <div className="mt-1 truncate text-xs font-semibold text-white">
              {hovered.airport.city}, {hovered.airport.country}
            </div>
            <div className="truncate text-[11px] text-slate-400">{hovered.airport.name}</div>
            <div className="mt-1.5 font-mono-telemetry text-[10px] text-slate-400">
              First: {formatMonthYear(hovered.firstDate)}
            </div>
          </div>
        )}

        {/* Top-Left Live Telemetry HUD (Double-Bezel) */}
        <div className="pointer-events-none absolute left-3 right-3 top-3 z-10 md:left-4 md:right-auto md:top-4 md:w-[360px]">
          <div className="bezel-outer pointer-events-auto backdrop-blur-xl">
            <div className="bezel-inner bg-[#0B101B]/88 px-4 py-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="font-mono-telemetry text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                  Live Flight Telemetry
                </span>
                <span className="flex items-center gap-1.5 font-mono-telemetry text-[10px] text-[#38BDF8]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]" />
                  {playing ? 'PLAYING' : progress >= confirmedFlights.length ? 'ALL LEGS' : 'PAUSED'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-x-3 gap-y-2.5 sm:grid-cols-2 md:grid-cols-2">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Distance</div>
                  <div className="font-mono-telemetry text-lg font-semibold text-[#F5B041]">
                    {liveTelemetry.km.toLocaleString()} <span className="text-xs font-normal text-slate-400">km</span>
                  </div>
                  <div className="font-mono-telemetry text-[11px] text-slate-400">
                    {liveTelemetry.miles.toLocaleString()} mi
                  </div>
                </div>

                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Time in Air</div>
                  <div className="font-mono-telemetry text-lg font-semibold text-white">
                    {formatDuration(liveTelemetry.duration)}
                  </div>
                  <div className="font-mono-telemetry text-[11px] text-slate-400">
                    {(liveTelemetry.duration / 60 / 24).toFixed(1)} days aloft
                  </div>
                </div>

                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Flights &amp; Trips
                  </div>
                  <div className="font-mono-telemetry text-sm font-semibold text-white">
                    {liveTelemetry.flights}{' '}
                    <span className="text-xs font-normal text-slate-400">
                      flights · {liveTelemetry.trips} trips
                    </span>
                  </div>
                </div>

                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Airports &amp; Nations
                  </div>
                  <div className="font-mono-telemetry text-sm font-semibold text-white">
                    {liveTelemetry.airports}{' '}
                    <span className="text-xs font-normal text-slate-400">
                      apt · {liveTelemetry.countries} countries
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Top-Right Year Filter Pills + Map Zoom Controls */}
        <div className="absolute right-3 top-[13.5rem] z-10 flex flex-col items-end gap-2.5 md:right-4 md:top-4">
          <div className="flex max-w-[calc(100vw-2.5rem)] flex-wrap justify-end gap-1 rounded-full border border-white/10 bg-[#0B101B]/85 p-1 backdrop-blur-xl">
            <button
              type="button"
              onClick={() => onYearFilterChange('all')}
              className={`rounded-full px-3 py-1 font-mono-telemetry text-xs font-medium transition ${
                yearFilter === 'all'
                  ? 'bg-[#F5B041] text-[#06090F]'
                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              All Time
            </button>
            {allYears.map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => onYearFilterChange(yr)}
                className={`rounded-full px-2.5 py-1 font-mono-telemetry text-xs font-medium transition ${
                  yearFilter === yr
                    ? 'bg-[#F5B041] text-[#06090F]'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {yr}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-full border border-white/10 bg-[#0B101B]/85 p-1 backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setCamera((c) => ({ ...c, zoom: clamp(c.zoom * 1.28, 0.9, 6.5) }))}
              className="rounded-full p-1.5 text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
              title="Zoom in"
            >
              <MagnifyingGlassPlus size={16} weight="light" />
            </button>
            <button
              type="button"
              onClick={() => setCamera((c) => ({ ...c, zoom: clamp(c.zoom / 1.28, 0.9, 6.5) }))}
              className="rounded-full p-1.5 text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
              title="Zoom out"
            >
              <MagnifyingGlassMinus size={16} weight="light" />
            </button>
            <button
              type="button"
              onClick={fitNetwork}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
              title="Fit route network"
            >
              <ArrowsOutSimple size={14} weight="light" />
              <span className="hidden sm:inline">Fit Route</span>
            </button>
            <button
              type="button"
              onClick={() => setCamera({ lon: 15, lat: 18, zoom: 1 })}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
              title="World view"
            >
              <GlobeHemisphereEast size={14} weight="light" />
              <span className="hidden sm:inline">World</span>
            </button>
          </div>
        </div>

        {/* Bottom Floating Playback & Scrubber Bar */}
        <div className="absolute bottom-3 left-3 right-3 z-10 md:bottom-4 md:left-4 md:right-4">
          <div className="bezel-outer backdrop-blur-2xl">
            <div className="bezel-inner flex flex-col gap-3 bg-[#0B101B]/90 px-4 py-3 md:flex-row md:items-center md:gap-4">
              {/* Controls */}
              <div className="flex items-center justify-between gap-2 md:justify-start">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handlePlayPause}
                    disabled={confirmedFlights.length === 0}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F5B041] text-[#06090F] shadow-md transition hover:brightness-110 disabled:opacity-40"
                    title={playing ? 'Pause timeline' : 'Play timeline'}
                  >
                    {playing ? (
                      <Pause size={16} weight="fill" />
                    ) : (
                      <Play size={16} weight="fill" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleRestart}
                    disabled={confirmedFlights.length === 0}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-300 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
                    title="Restart from first flight"
                  >
                    <ArrowCounterClockwise size={16} weight="light" />
                  </button>
                </div>

                {/* Speed Pills */}
                <div className="flex items-center rounded-full border border-white/10 bg-white/[0.03] p-0.5">
                  {[0.5, 1, 2, 4].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSpeed(s)}
                      className={`rounded-full px-2 py-1 font-mono-telemetry text-[11px] transition ${
                        speed === s
                          ? 'bg-[#38BDF8] font-semibold text-[#06090F]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Scrubber Slider with Tick Marks */}
              <div className="relative flex-1">
                <div className="pointer-events-none absolute inset-x-2 top-1/2 flex -translate-y-1/2 justify-between">
                  {confirmedFlights.slice(0, 48).map((f) => (
                    <span
                      key={f.id}
                      className="h-2 w-[1px] bg-white/15"
                    />
                  ))}
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, confirmedFlights.length)}
                  step={0.02}
                  value={progress}
                  style={
                    {
                      '--slider-pct': `${sliderPct}%`,
                    } as React.CSSProperties
                  }
                  onChange={(e) => {
                    setPlaying(false);
                    setProgress(Number(e.target.value));
                  }}
                  className="aviation-slider relative z-10 w-full"
                  aria-label="Flight timeline scrubber"
                />
              </div>

              {/* Live Flight Callout Badge */}
              {activeCallout ? (
                <div className="flex shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 font-mono-telemetry text-xs">
                  <span className="font-semibold text-[#F5B041]">{activeCallout.monthYear}</span>
                  <span className="text-slate-600">•</span>
                  <span className="font-semibold text-white">{activeCallout.route}</span>
                  {activeCallout.carrier && (
                    <>
                      <span className="hidden text-slate-600 sm:inline">•</span>
                      <span className="hidden text-slate-300 sm:inline">{activeCallout.carrier}</span>
                    </>
                  )}
                  <span className="text-slate-600">•</span>
                  <span className="text-[#38BDF8]">{activeCallout.distance}</span>
                </div>
              ) : (
                <div className="font-mono-telemetry text-xs text-slate-400">No flights in range</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
