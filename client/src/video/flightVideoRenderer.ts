import { geoGraticule10, geoInterpolate, geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldAtlas from 'world-atlas/countries-110m.json';
import { formatDuration, getAirline, getAirport } from '@shared/airports';
import { computePassportStats } from '@shared/stats';
import type { Airport, FlightRecord, PassportStats, VideoConfig } from '@shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WORLD_COUNTRIES = feature(worldAtlas as any, (worldAtlas as any).objects.countries) as any;
const GRATICULE = geoGraticule10();

const INTRO_SECONDS = 1.8;
const OUTRO_SECONDS = 3.2;

interface ThemePalette {
  bg: string;
  bgGlow: string;
  land: string;
  landStroke: string;
  graticule: string;
  completedArc: string;
  activeArc: string;
  activeHead: string;
  planeFill: string;
  airportDot: string;
  airportStroke: string;
  hudBg: string;
  hudBorder: string;
  hudInnerBorder: string;
  text: string;
  muted: string;
  accent: string;
  secondary: string;
  isDark: boolean;
  isBlacklight: boolean;
}

const THEMES: Record<VideoConfig['theme'], ThemePalette> = {
  midnight: {
    bg: '#05080F',
    bgGlow: 'rgba(26, 54, 104, 0.34)',
    land: '#111A2B',
    landStroke: 'rgba(148, 163, 184, 0.20)',
    graticule: 'rgba(56, 189, 248, 0.065)',
    completedArc: '#F5B041',
    activeArc: '#38BDF8',
    activeHead: '#FFFFFF',
    planeFill: '#F4F7FB',
    airportDot: '#F5B041',
    airportStroke: '#05080F',
    hudBg: 'rgba(11, 16, 27, 0.88)',
    hudBorder: 'rgba(255, 255, 255, 0.14)',
    hudInnerBorder: 'rgba(255, 255, 255, 0.07)',
    text: '#F4F7FB',
    muted: '#94A3B8',
    accent: '#F5B041',
    secondary: '#38BDF8',
    isDark: true,
    isBlacklight: false,
  },
  blacklight: {
    bg: '#04030D',
    bgGlow: 'rgba(88, 28, 135, 0.38)',
    land: '#100B2A',
    landStroke: 'rgba(129, 140, 248, 0.32)',
    graticule: 'rgba(34, 211, 238, 0.09)',
    completedArc: '#E879F9',
    activeArc: '#22D3EE',
    activeHead: '#FFFFFF',
    planeFill: '#22D3EE',
    airportDot: '#22D3EE',
    airportStroke: '#04030D',
    hudBg: 'rgba(10, 8, 26, 0.90)',
    hudBorder: 'rgba(129, 140, 248, 0.36)',
    hudInnerBorder: 'rgba(34, 211, 238, 0.16)',
    text: '#F4F7FB',
    muted: '#A5B4FC',
    accent: '#22D3EE',
    secondary: '#E879F9',
    isDark: true,
    isBlacklight: true,
  },
  paper: {
    bg: '#F6F1E7',
    bgGlow: 'rgba(217, 72, 59, 0.06)',
    land: '#E5DCCB',
    landStroke: 'rgba(24, 34, 48, 0.18)',
    graticule: 'rgba(24, 34, 48, 0.07)',
    completedArc: 'rgba(24, 34, 48, 0.48)',
    activeArc: '#D9483B',
    activeHead: '#182230',
    planeFill: '#D9483B',
    airportDot: '#182230',
    airportStroke: '#F6F1E7',
    hudBg: 'rgba(255, 252, 246, 0.92)',
    hudBorder: 'rgba(24, 34, 48, 0.15)',
    hudInnerBorder: 'rgba(24, 34, 48, 0.06)',
    text: '#182230',
    muted: '#5A6577',
    accent: '#D9483B',
    secondary: '#182230',
    isDark: false,
    isBlacklight: false,
  },
};

export function getTotalDurationSeconds(config: VideoConfig, flightCount: number): number {
  return INTRO_SECONDS + Math.max(0, flightCount) * config.secondsPerFlight + OUTRO_SECONDS;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function formatMonthYear(dateStr: string): string {
  const [y, m] = dateStr.split('-').map(Number);
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  if (!y || !m || m < 1 || m > 12) return dateStr;
  return `${months[m - 1]} ${y}`;
}

function formatNum(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawDoubleBezelCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  palette: ThemePalette
): void {
  // Outer bezel
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = palette.isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(24, 34, 48, 0.04)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = palette.hudBorder;
  ctx.stroke();

  // Inner core
  const pad = 6;
  drawRoundedRect(ctx, x + pad, y + pad, w - pad * 2, h - pad * 2, Math.max(8, r - pad));
  ctx.fillStyle = palette.hudBg;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.hudInnerBorder;
  ctx.stroke();
  ctx.restore();
}

function buildPartialGeodesic(
  from: [number, number],
  to: [number, number],
  progress: number
): { line: GeoJSON.LineString; head: [number, number]; angleRad: number } {
  const interp = geoInterpolate(from, to);
  const p = clamp(progress, 0.001, 1);
  const steps = Math.max(8, Math.round(48 * p));
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    coords.push(interp((i / steps) * p));
  }
  const head = interp(p);
  const tail = interp(Math.max(0, p - 0.025));
  return {
    line: { type: 'LineString', coordinates: coords },
    head,
    angleRad: Math.atan2(head[1] - tail[1], head[0] - tail[0]),
  };
}

function drawAirplaneGlyph(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  size: number,
  fill: string,
  glowColor?: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  if (glowColor) {
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 16;
  }
  ctx.fillStyle = fill;
  ctx.beginPath();
  // Sleek delta jet pointing +X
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

interface CameraState {
  lon: number;
  lat: number;
  scale: number;
}

function getLegCamera(
  orig: Airport,
  dest: Airport,
  distKm: number,
  width: number,
  height: number,
  isPortrait: boolean
): CameraState {
  const midLon = (orig.lon + dest.lon) / 2;
  const midLat = (orig.lat + dest.lat) / 2;
  const baseDim = isPortrait ? width : height;
  // Tighter zoom for domestic hops, wider for long-haul
  const clampedDist = clamp(distKm, 350, 12000);
  const factor = 1 - (Math.log(clampedDist) - Math.log(350)) / (Math.log(12000) - Math.log(350));
  const minScale = isPortrait ? baseDim * 0.34 : baseDim * 0.40;
  const maxScale = isPortrait ? baseDim * 0.92 : baseDim * 1.05;
  return {
    lon: midLon,
    lat: midLat,
    scale: lerp(minScale, maxScale, clamp(factor, 0, 1)),
  };
}

function getNetworkCamera(
  flights: FlightRecord[],
  width: number,
  height: number,
  isPortrait: boolean
): CameraState {
  if (flights.length === 0) {
    return { lon: 25, lat: 22, scale: (isPortrait ? width : height) * 0.32 };
  }
  const lons: number[] = [];
  const lats: number[] = [];
  for (const f of flights) {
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
    return { lon: 25, lat: 22, scale: (isPortrait ? width : height) * 0.32 };
  }
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const spanLon = Math.max(18, maxLon - minLon);
  const spanLat = Math.max(12, maxLat - minLat);

  const safeW = width * 0.78;
  const safeH = isPortrait ? height * 0.44 : height * 0.56;
  // Approximate NaturalEarth1 radian scaling
  const scaleLon = (safeW * 180) / (Math.PI * spanLon * 0.92);
  const scaleLat = (safeH * 180) / (Math.PI * spanLat * 1.05);
  const scale = clamp(Math.min(scaleLon, scaleLat), (isPortrait ? width : height) * 0.24, (isPortrait ? width : height) * 0.85);

  return {
    lon: (minLon + maxLon) / 2,
    lat: (minLat + maxLat) / 2,
    scale,
  };
}

function makeProjection(camera: CameraState, centerX: number, centerY: number) {
  const proj = geoNaturalEarth1().scale(camera.scale).translate([0, 0]);
  const pt = proj([camera.lon, camera.lat]) ?? [0, 0];
  proj.translate([centerX - pt[0], centerY - pt[1]]);
  return proj;
}

export function renderVideoFrame(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  elapsedSeconds: number,
  config: VideoConfig,
  rawFlights: FlightRecord[],
  fullStats: PassportStats
): void {
  const palette = THEMES[config.theme] ?? THEMES.midnight;
  const isPortrait = config.aspectRatio === '9:16' || canvasHeight > canvasWidth;
  // Always lay out in canonical full-res coordinates so preview & MP4 export are 100% pixel-identical
  const width = isPortrait ? 1080 : 1920;
  const height = isPortrait ? 1920 : 1080;
  const scaleX = canvasWidth / width;
  const scaleY = canvasHeight / height;

  ctx.save();
  ctx.scale(scaleX, scaleY);

  const flights = [...rawFlights]
    .filter((f) => f.status !== 'cancelled')
    .sort((a, b) => a.date.localeCompare(b.date));

  const stats = fullStats.timeline.length === flights.length
    ? fullStats
    : computePassportStats(flights, config.yearFilter);

  const totalDur = getTotalDurationSeconds(config, flights.length);
  const tSec = clamp(elapsedSeconds, 0, totalDur);
  const flightWindow = flights.length * config.secondsPerFlight;

  const isIntro = tSec < INTRO_SECONDS;
  const isOutro = tSec >= INTRO_SECONDS + flightWindow;

  // Map center sits inside the breathing zone between top header and bottom HUD
  const mapCenterX = width / 2;
  const mapCenterY = isPortrait ? height * 0.48 : height * 0.47;

  // 1. Background & atmosphere glow
  ctx.save();
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  const radGrad = ctx.createRadialGradient(
    mapCenterX,
    mapCenterY,
    width * 0.05,
    mapCenterX,
    mapCenterY,
    Math.max(width, height) * 0.68
  );
  radGrad.addColorStop(0, palette.bgGlow);
  radGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = radGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle UV grid watermarks in blacklight theme
  if (palette.isBlacklight) {
    ctx.strokeStyle = 'rgba(129, 140, 248, 0.06)';
    ctx.lineWidth = 1;
    const step = isPortrait ? 90 : 110;
    for (let x = step; x < width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = step; y < height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  }

  // 2. Compute camera & active flight state
  const networkCam = getNetworkCamera(flights, width, height, isPortrait);
  let activeIdx = -1;
  let legProgress = 0;
  let camera = networkCam;

  if (flights.length > 0) {
    const firstOrig = getAirport(flights[0].origin);
    const firstDest = getAirport(flights[0].destination);
    const firstCam =
      firstOrig && firstDest
        ? getLegCamera(firstOrig, firstDest, flights[0].distanceKm, width, height, isPortrait)
        : networkCam;

    if (isIntro) {
      const p = easeInOutCubic(tSec / INTRO_SECONDS);
      camera = {
        lon: lerp(networkCam.lon, firstCam.lon, p),
        lat: lerp(networkCam.lat, firstCam.lat, p),
        scale: lerp(networkCam.scale * 0.86, firstCam.scale, p),
      };
    } else if (!isOutro) {
      const flightElapsed = tSec - INTRO_SECONDS;
      activeIdx = clamp(Math.floor(flightElapsed / config.secondsPerFlight), 0, flights.length - 1);
      legProgress = clamp(
        (flightElapsed - activeIdx * config.secondsPerFlight) / config.secondsPerFlight,
        0,
        1
      );

      const currFlight = flights[activeIdx];
      const currOrig = getAirport(currFlight.origin);
      const currDest = getAirport(currFlight.destination);
      const currCam =
        currOrig && currDest
          ? getLegCamera(currOrig, currDest, currFlight.distanceKm, width, height, isPortrait)
          : networkCam;

      let prevCam = currCam;
      if (activeIdx > 0) {
        const prevFlight = flights[activeIdx - 1];
        const pOrig = getAirport(prevFlight.origin);
        const pDest = getAirport(prevFlight.destination);
        if (pOrig && pDest) {
          prevCam = getLegCamera(pOrig, pDest, prevFlight.distanceKm, width, height, isPortrait);
        }
      }

      const camBlend = easeInOutCubic(clamp(legProgress / 0.48, 0, 1));
      camera = {
        lon: lerp(prevCam.lon, currCam.lon, camBlend),
        lat: lerp(prevCam.lat, currCam.lat, camBlend),
        scale: lerp(prevCam.scale, currCam.scale, camBlend),
      };
    } else {
      const outroElapsed = tSec - (INTRO_SECONDS + flightWindow);
      const pullBack = easeInOutCubic(clamp(outroElapsed / 1.15, 0, 1));
      const lastFlight = flights[flights.length - 1];
      const lOrig = getAirport(lastFlight.origin);
      const lDest = getAirport(lastFlight.destination);
      const lastCam =
        lOrig && lDest
          ? getLegCamera(lOrig, lDest, lastFlight.distanceKm, width, height, isPortrait)
          : networkCam;

      camera = {
        lon: lerp(lastCam.lon, networkCam.lon, pullBack),
        lat: lerp(lastCam.lat, networkCam.lat, pullBack),
        scale: lerp(lastCam.scale, networkCam.scale, pullBack),
      };
    }
  }

  // 3. Draw world map
  const projection = makeProjection(camera, mapCenterX, mapCenterY);
  const pathGen = geoPath(projection, ctx);

  ctx.beginPath();
  pathGen(GRATICULE);
  ctx.strokeStyle = palette.graticule;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  pathGen(WORLD_COUNTRIES);
  ctx.fillStyle = palette.land;
  ctx.fill();
  ctx.strokeStyle = palette.landStroke;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // 4. Draw completed & active flight arcs
  const completedEndIdx = isIntro ? -1 : isOutro ? flights.length - 1 : activeIdx - 1;
  const visitedAirportCodes = new Set<string>();

  for (let i = 0; i <= completedEndIdx; i++) {
    const f = flights[i];
    const orig = getAirport(f.origin);
    const dest = getAirport(f.destination);
    if (!orig || !dest) continue;
    visitedAirportCodes.add(orig.iata);
    visitedAirportCodes.add(dest.iata);

    ctx.save();
    ctx.beginPath();
    pathGen({
      type: 'LineString',
      coordinates: [
        [orig.lon, orig.lat],
        [dest.lon, dest.lat],
      ],
    });
    ctx.strokeStyle = palette.completedArc;
    ctx.globalAlpha = isOutro ? 0.72 : 0.42;
    ctx.lineWidth = isOutro ? 2.8 : 2.2;
    if (palette.isBlacklight || isOutro) {
      ctx.shadowColor = palette.completedArc;
      ctx.shadowBlur = isOutro ? 10 : 6;
    }
    ctx.stroke();
    ctx.restore();
  }

  // Visited airport dots
  for (const code of visitedAirportCodes) {
    const ap = getAirport(code);
    if (!ap) continue;
    const pt = projection([ap.lon, ap.lat]);
    if (!pt) continue;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pt[0], pt[1], isOutro ? 5 : 4, 0, Math.PI * 2);
    ctx.fillStyle = palette.airportDot;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = palette.airportStroke;
    ctx.stroke();
    ctx.restore();
  }

  // Active animated leg
  let activeFlight: FlightRecord | undefined;
  if (activeIdx >= 0 && activeIdx < flights.length && !isIntro && !isOutro) {
    activeFlight = flights[activeIdx];
    const orig = getAirport(activeFlight.origin);
    const dest = getAirport(activeFlight.destination);
    if (orig && dest) {
      const easedArc = easeInOutCubic(legProgress);
      const { line, head } = buildPartialGeodesic(
        [orig.lon, orig.lat],
        [dest.lon, dest.lat],
        easedArc
      );

      // Subtle dashed full route preview
      ctx.save();
      ctx.setLineDash([6, 8]);
      ctx.beginPath();
      pathGen({
        type: 'LineString',
        coordinates: [
          [orig.lon, orig.lat],
          [dest.lon, dest.lat],
        ],
      });
      ctx.strokeStyle = palette.activeArc;
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // Active contrail glow
      ctx.save();
      ctx.beginPath();
      pathGen(line);
      ctx.strokeStyle = palette.activeArc;
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.shadowColor = palette.activeArc;
      ctx.shadowBlur = 18;
      ctx.stroke();
      ctx.restore();

      // Origin & destination pulsing rings
      const pOrig = projection([orig.lon, orig.lat]);
      const pDest = projection([dest.lon, dest.lat]);
      const pHead = projection(head);
      const pTail = projection(
        geoInterpolate([orig.lon, orig.lat], [dest.lon, dest.lat])(Math.max(0, easedArc - 0.03))
      );

      for (const [pt, code, isDest] of [
        [pOrig, orig.iata, false],
        [pDest, dest.iata, true],
      ] as const) {
        if (!pt) continue;
        const pulseRadius = 10 + ((legProgress * 18) % 14);
        ctx.save();
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], pulseRadius, 0, Math.PI * 2);
        ctx.strokeStyle = isDest ? palette.activeArc : palette.accent;
        ctx.globalAlpha = 0.45 * (1 - ((legProgress * 18) % 14) / 14);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], 6, 0, Math.PI * 2);
        ctx.fillStyle = isDest ? palette.activeArc : palette.accent;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = palette.airportStroke;
        ctx.stroke();
        ctx.restore();

        if (config.showLabels) {
          ctx.save();
          ctx.font = `600 ${isPortrait ? 24 : 20}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.fillStyle = palette.text;
          ctx.shadowColor = palette.isDark ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.9)';
          ctx.shadowBlur = 8;
          ctx.fillText(code, pt[0], pt[1] - 16);
          ctx.restore();
        }
      }

      if (pHead && pTail) {
        const screenAngle = Math.atan2(pHead[1] - pTail[1], pHead[0] - pTail[0]);
        drawAirplaneGlyph(
          ctx,
          pHead[0],
          pHead[1],
          screenAngle,
          isPortrait ? 15 : 13,
          palette.planeFill,
          palette.activeArc
        );
      }
    }
  }

  // 5. Top Header Overlay
  const margin = isPortrait ? 56 : 64;
  const headerY = isPortrait ? 72 : 48;

  ctx.save();
  if (isIntro) {
    ctx.globalAlpha = easeOutCubic(clamp(tSec / 0.7, 0, 1));
  }
  ctx.font = `600 ${isPortrait ? 22 : 18}px "JetBrains Mono", monospace`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  const headerX = isPortrait ? width / 2 : margin;
  ctx.fillText('FLIGHTPASSPORT • RECAP', headerX, headerY);

  ctx.font = `800 ${isPortrait ? 56 : 44}px "Syne", sans-serif`;
  ctx.fillStyle = palette.text;
  const maxHeaderW = isPortrait ? width - margin * 2 : width - margin * 2 - 580;
  ctx.fillText(
    config.title || 'FLIGHT PASSPORT',
    headerX,
    headerY + (isPortrait ? 62 : 50),
    maxHeaderW
  );

  ctx.font = `500 ${isPortrait ? 24 : 20}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillStyle = palette.muted;
  ctx.fillText(
    config.subtitle || 'PERSONAL JOURNEY',
    headerX,
    headerY + (isPortrait ? 98 : 80),
    maxHeaderW
  );
  ctx.restore();

  // 6. Cumulative telemetry interpolation
  const emptyCounts = {
    km: 0,
    miles: 0,
    duration: 0,
    flights: 0,
    trips: 0,
    airports: 0,
    countries: 0,
  };

  let displayCounts = emptyCounts;
  if (isOutro) {
    displayCounts = {
      km: stats.totalKm,
      miles: stats.totalMiles,
      duration: stats.totalDurationMinutes,
      flights: stats.totalFlights,
      trips: stats.totalTrips,
      airports: stats.uniqueAirports,
      countries: stats.uniqueCountries,
    };
  } else if (!isIntro && activeIdx >= 0 && stats.timeline.length > activeIdx) {
    const prevPt = activeIdx > 0 ? stats.timeline[activeIdx - 1] : undefined;
    const currPt = stats.timeline[activeIdx];
    const smoothU = easeOutCubic(legProgress);
    displayCounts = {
      km: lerp(prevPt?.cumulativeKm ?? 0, currPt.cumulativeKm, smoothU),
      miles: lerp(prevPt?.cumulativeMiles ?? 0, currPt.cumulativeMiles, smoothU),
      duration: lerp(prevPt?.cumulativeDurationMinutes ?? 0, currPt.cumulativeDurationMinutes, smoothU),
      flights: Math.round(lerp(prevPt?.cumulativeFlights ?? 0, currPt.cumulativeFlights, Math.min(1, smoothU * 1.4))),
      trips: Math.round(lerp(prevPt?.cumulativeTrips ?? 0, currPt.cumulativeTrips, Math.min(1, smoothU * 1.4))),
      airports: Math.round(lerp(prevPt?.cumulativeAirports ?? 0, currPt.cumulativeAirports, Math.min(1, smoothU * 1.3))),
      countries: Math.round(lerp(prevPt?.cumulativeCountries ?? 0, currPt.cumulativeCountries, Math.min(1, smoothU * 1.3))),
    };
  }

  // 7. Active Flight Card (Act 2)
  if (activeFlight && !isIntro && !isOutro) {
    const orig = getAirport(activeFlight.origin);
    const dest = getAirport(activeFlight.destination);
    const airline = activeFlight.airlineCode ? getAirline(activeFlight.airlineCode) : undefined;
    const airlineLabel = [
      activeFlight.airlineName || airline?.name || activeFlight.airlineCode || '',
      activeFlight.flightNumber || '',
    ]
      .filter(Boolean)
      .join(' ');

    const cardW = isPortrait ? width - margin * 2 : 520;
    const cardH = isPortrait ? 148 : 132;
    const cardX = isPortrait ? margin : width - margin - cardW;
    const cardY = isPortrait ? height - 470 : 48;

    drawDoubleBezelCard(ctx, cardX, cardY, cardW, cardH, 26, palette);

    const innerX = cardX + 28;
    const innerRight = cardX + cardW - 28;

    ctx.save();
    ctx.font = `600 ${isPortrait ? 20 : 17}px "JetBrains Mono", monospace`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.fillText(formatMonthYear(activeFlight.date), innerX, cardY + 42);

    ctx.textAlign = 'right';
    ctx.fillStyle = palette.muted;
    const distLabel =
      config.unitMode === 'miles'
        ? `${formatNum(activeFlight.distanceMiles)} MI`
        : `${formatNum(activeFlight.distanceKm)} KM`;
    ctx.fillText(distLabel, innerRight, cardY + 42);

    ctx.textAlign = 'left';
    ctx.font = `700 ${isPortrait ? 38 : 32}px "Syne", sans-serif`;
    ctx.fillStyle = palette.text;
    ctx.fillText(`${activeFlight.origin}  →  ${activeFlight.destination}`, innerX, cardY + 88);

    ctx.font = `500 ${isPortrait ? 20 : 17}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = palette.muted;
    const cityLine = `${orig?.city ?? activeFlight.origin} to ${dest?.city ?? activeFlight.destination}`;
    const bottomText = config.showAirlines && airlineLabel ? `${cityLine}  •  ${airlineLabel}` : cityLine;
    ctx.fillText(bottomText, innerX, cardY + 122, cardW - 56);
    ctx.restore();
  }

  // 8. Bottom Telemetry Odometer HUD (Acts 1-3)
  if (!isOutro) {
    const hudW = width - margin * 2;
    const hudH = isPortrait ? 236 : 148;
    const hudX = margin;
    const hudY = height - margin - hudH;

    drawDoubleBezelCard(ctx, hudX, hudY, hudW, hudH, 30, palette);

    const metrics: Array<{ label: string; value: string; accent?: boolean }> = [];
    if (config.unitMode === 'both') {
      metrics.push({ label: 'KILOMETERS', value: formatNum(displayCounts.km), accent: true });
      metrics.push({ label: 'MILES', value: formatNum(displayCounts.miles) });
    } else if (config.unitMode === 'km') {
      metrics.push({ label: 'KILOMETERS', value: formatNum(displayCounts.km), accent: true });
    } else {
      metrics.push({ label: 'MILES', value: formatNum(displayCounts.miles), accent: true });
    }
    metrics.push({ label: 'AIR TIME', value: formatDuration(Math.round(displayCounts.duration)) });
    metrics.push({ label: 'FLIGHTS', value: String(displayCounts.flights) });
    metrics.push({ label: 'TRIPS', value: String(displayCounts.trips) });
    metrics.push({ label: 'AIRPORTS', value: String(displayCounts.airports) });
    metrics.push({ label: 'COUNTRIES', value: String(displayCounts.countries) });

    if (isPortrait) {
      const cols = 3;
      const colW = (hudW - 48) / cols;
      const rowH = 92;
      metrics.slice(0, 6).forEach((m, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const mx = hudX + 32 + col * colW;
        const my = hudY + 52 + row * rowH;
        ctx.save();
        ctx.textAlign = 'left';
        ctx.font = '600 17px "JetBrains Mono", monospace';
        ctx.fillStyle = palette.muted;
        ctx.fillText(m.label, mx, my);
        ctx.font = '600 34px "JetBrains Mono", monospace';
        ctx.fillStyle = m.accent ? palette.accent : palette.text;
        ctx.fillText(m.value, mx, my + 40, colW - 18);
        ctx.restore();
      });
    } else {
      const count = metrics.length;
      const colW = (hudW - 56) / count;
      metrics.forEach((m, idx) => {
        const mx = hudX + 36 + idx * colW;
        const my = hudY + 56;
        ctx.save();
        ctx.textAlign = 'left';
        ctx.font = '600 15px "JetBrains Mono", monospace';
        ctx.fillStyle = palette.muted;
        ctx.fillText(m.label, mx, my, colW - 20);
        ctx.font = '600 32px "JetBrains Mono", monospace';
        ctx.fillStyle = m.accent ? palette.accent : palette.text;
        ctx.fillText(m.value, mx, my + 44, colW - 20);
        ctx.restore();
      });
    }
  } else {
    // Act 3: Lifetime Summary Overlay Card
    const outroElapsed = tSec - (INTRO_SECONDS + flightWindow);
    const fade = easeOutCubic(clamp(outroElapsed / 0.75, 0, 1));

    ctx.save();
    ctx.globalAlpha = fade;
    const cardW = isPortrait ? width - margin * 2 : width - margin * 2;
    const cardH = isPortrait ? 430 : 210;
    const cardX = margin;
    const cardY = height - margin - cardH;

    drawDoubleBezelCard(ctx, cardX, cardY, cardW, cardH, 32, palette);

    ctx.textAlign = 'left';
    ctx.font = `600 ${isPortrait ? 20 : 17}px "JetBrains Mono", monospace`;
    ctx.fillStyle = palette.secondary;
    ctx.fillText('LIFETIME PASSPORT SUMMARY', cardX + 36, cardY + 50);

    const earthLaps = stats.earthCircumnavigations.toFixed(2);
    const moonPct = stats.percentToMoon.toFixed(1);
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.accent;
    ctx.fillText(`${earthLaps}× EARTH  •  ${moonPct}% TO MOON`, cardX + cardW - 36, cardY + 50);

    const summaryItems = [
      config.unitMode === 'miles'
        ? { label: 'MILES FLOWN', value: formatNum(stats.totalMiles), accent: true }
        : { label: 'KILOMETERS', value: formatNum(stats.totalKm), accent: true },
      config.unitMode === 'both'
        ? { label: 'MILES FLOWN', value: formatNum(stats.totalMiles) }
        : { label: 'FLIGHT TIME', value: formatDuration(stats.totalDurationMinutes) },
      config.unitMode === 'both'
        ? { label: 'FLIGHT TIME', value: formatDuration(stats.totalDurationMinutes) }
        : { label: 'TRIPS', value: String(stats.totalTrips) },
      { label: 'FLIGHTS', value: String(stats.totalFlights) },
      { label: 'AIRPORTS', value: String(stats.uniqueAirports) },
      { label: 'COUNTRIES', value: String(stats.uniqueCountries) },
    ];

    if (isPortrait) {
      const cols = 2;
      const colW = (cardW - 72) / cols;
      summaryItems.forEach((item, idx) => {
        const c = idx % cols;
        const r = Math.floor(idx / cols);
        const ix = cardX + 36 + c * colW;
        const iy = cardY + 110 + r * 105;
        ctx.textAlign = 'left';
        ctx.font = '600 18px "JetBrains Mono", monospace';
        ctx.fillStyle = palette.muted;
        ctx.fillText(item.label, ix, iy);
        ctx.font = '600 42px "JetBrains Mono", monospace';
        ctx.fillStyle = item.accent ? palette.accent : palette.text;
        ctx.fillText(item.value, ix, iy + 46);
      });
    } else {
      const colW = (cardW - 72) / summaryItems.length;
      summaryItems.forEach((item, idx) => {
        const ix = cardX + 36 + idx * colW;
        const iy = cardY + 108;
        ctx.textAlign = 'left';
        ctx.font = '600 15px "JetBrains Mono", monospace';
        ctx.fillStyle = palette.muted;
        ctx.fillText(item.label, ix, iy);
        ctx.font = '600 36px "JetBrains Mono", monospace';
        ctx.fillStyle = item.accent ? palette.accent : palette.text;
        ctx.fillText(item.value, ix, iy + 48);
      });
    }
    ctx.restore();
  }

  // Subtle top progress hairline
  const totalPct = totalDur > 0 ? clamp(tSec / totalDur, 0, 1) : 1;
  ctx.fillStyle = palette.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(24,34,48,0.08)';
  ctx.fillRect(0, 0, width, 4);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, width * totalPct, 4);

  ctx.restore();
  ctx.restore(); // undo canonical scale transform
}

export async function recordVideoBlob(
  config: VideoConfig,
  flights: FlightRecord[],
  stats: PassportStats,
  onProgress: (progress: number) => void
): Promise<{ blob: Blob; mimeType: string; extension: string }> {
  const width = config.aspectRatio === '9:16' ? 1080 : 1920;
  const height = config.aspectRatio === '9:16' ? 1920 : 1080;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for video export.');
  }

  const totalDuration = getTotalDurationSeconds(config, flights.length);
  const mimeCandidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType =
    typeof MediaRecorder !== 'undefined'
      ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm'
      : 'video/webm';

  // Render initial frame before starting captureStream
  renderVideoFrame(ctx, width, height, 0, config, flights, stats);

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 8_000_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  return new Promise((resolve, reject) => {
    let finished = false;
    let intervalId: number | undefined;
    let rafId: number | undefined;

    const cleanup = () => {
      if (intervalId !== undefined) window.clearInterval(intervalId);
      if (rafId !== undefined) window.cancelAnimationFrame(rafId);
      stream.getTracks().forEach((track) => track.stop());
    };

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error('MediaRecorder encountered an encoding error.'));
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cleanup();
      onProgress(1);
      const blob = new Blob(chunks, { type: mimeType });
      resolve({ blob, mimeType, extension: 'webm' });
    };

    recorder.start(250);
    const startMs = performance.now();

    const step = () => {
      if (finished) return;
      const elapsedSec = (performance.now() - startMs) / 1000;
      const clamped = Math.min(elapsedSec, totalDuration);
      renderVideoFrame(ctx, width, height, clamped, config, flights, stats);
      onProgress(totalDuration > 0 ? clamp(clamped / totalDuration, 0, 0.99) : 0.99);

      if (elapsedSec >= totalDuration) {
        if (recorder.state === 'recording') {
          recorder.stop();
        }
        return;
      }
      rafId = window.requestAnimationFrame(step);
    };

    // Backup interval keeps rendering smoothly even if tab loses focus
    intervalId = window.setInterval(() => {
      if (finished) return;
      const elapsedSec = (performance.now() - startMs) / 1000;
      if (document.hidden || elapsedSec >= totalDuration) {
        const clamped = Math.min(elapsedSec, totalDuration);
        renderVideoFrame(ctx, width, height, clamped, config, flights, stats);
        onProgress(totalDuration > 0 ? clamp(clamped / totalDuration, 0, 0.99) : 0.99);
        if (elapsedSec >= totalDuration && recorder.state === 'recording') {
          recorder.stop();
        }
      }
    }, 50);

    rafId = window.requestAnimationFrame(step);
  });
}
