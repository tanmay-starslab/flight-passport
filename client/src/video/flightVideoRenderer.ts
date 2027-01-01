import { geoGraticule10, geoInterpolate, geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldAtlas from 'world-atlas/countries-110m.json';
import { formatDuration, getAirline, getAirport } from '@shared/airports';
import { computePassportStats } from '@shared/stats';
import type { Airport, FlightRecord, PassportStats, VideoConfig } from '@shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WORLD_COUNTRIES = feature(worldAtlas as any, (worldAtlas as any).objects.countries) as any;
const GRATICULE = geoGraticule10();

const INTRO_SECONDS = 1.6;
const OUTRO_SECONDS = 3.0;

interface ThemePalette {
  bg: string;
  land: string;
  landStroke: string;
  graticule: string;
  completedArc: string;
  activeArc: string;
  planeFill: string;
  airportDot: string;
  airportStroke: string;
  cardBg: string;
  cardBorder: string;
  text: string;
  muted: string;
  accent: string;
}

const THEMES: Record<VideoConfig['theme'], ThemePalette> = {
  paper: {
    bg: '#EAE5D9',
    land: '#FAF8F4',
    landStroke: '#CFC9BD',
    graticule: 'rgba(22, 22, 20, 0.06)',
    completedArc: 'rgba(22, 22, 20, 0.42)',
    activeArc: '#C83E2B',
    planeFill: '#C83E2B',
    airportDot: '#161614',
    airportStroke: '#FAF8F4',
    cardBg: 'rgba(255, 255, 255, 0.94)',
    cardBorder: '#CFC9BD',
    text: '#161614',
    muted: '#66625A',
    accent: '#C83E2B',
  },
  charcoal: {
    bg: '#141413',
    land: '#222220',
    landStroke: '#383834',
    graticule: 'rgba(242, 239, 233, 0.05)',
    completedArc: 'rgba(242, 239, 233, 0.42)',
    activeArc: '#E0523E',
    planeFill: '#E0523E',
    airportDot: '#F2EFE9',
    airportStroke: '#141413',
    cardBg: 'rgba(28, 28, 26, 0.94)',
    cardBorder: '#3B3B36',
    text: '#F2EFE9',
    muted: '#9C988F',
    accent: '#E0523E',
  },
  atlas: {
    bg: '#DCE3DD',
    land: '#F7F8F5',
    landStroke: '#BDC7BE',
    graticule: 'rgba(30, 58, 47, 0.07)',
    completedArc: 'rgba(30, 58, 47, 0.46)',
    activeArc: '#C83E2B',
    planeFill: '#C83E2B',
    airportDot: '#1E3A2F',
    airportStroke: '#F7F8F5',
    cardBg: 'rgba(250, 251, 248, 0.94)',
    cardBorder: '#B9C4BA',
    text: '#1A2B24',
    muted: '#52635B',
    accent: '#C83E2B',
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

function drawRectCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  palette: ThemePalette
): void {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.cardBorder;
  ctx.stroke();
  ctx.restore();
}

function drawAirplaneGlyph(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  size: number,
  fill: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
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
  const clampedDist = clamp(distKm, 350, 12000);
  const factor = 1 - (Math.log(clampedDist) - Math.log(350)) / (Math.log(12000) - Math.log(350));
  const minScale = isPortrait ? baseDim * 0.34 : baseDim * 0.42;
  const maxScale = isPortrait ? baseDim * 0.92 : baseDim * 1.08;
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
  const scaleLon = (safeW * 180) / (Math.PI * spanLon * 0.92);
  const scaleLat = (safeH * 180) / (Math.PI * spanLat * 1.05);
  const scale = clamp(
    Math.min(scaleLon, scaleLat),
    (isPortrait ? width : height) * 0.24,
    (isPortrait ? width : height) * 0.85
  );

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
  const palette = THEMES[config.theme] ?? THEMES.paper;
  const isPortrait = config.aspectRatio === '9:16' || canvasHeight > canvasWidth;
  const width = isPortrait ? 1080 : 1920;
  const height = isPortrait ? 1920 : 1080;

  ctx.save();
  ctx.scale(canvasWidth / width, canvasHeight / height);

  const flights = [...rawFlights]
    .filter((f) => f.status !== 'cancelled')
    .sort((a, b) => a.date.localeCompare(b.date));

  const stats =
    fullStats.timeline.length === flights.length
      ? fullStats
      : computePassportStats(flights, config.yearFilter);

  const totalDur = getTotalDurationSeconds(config, flights.length);
  const tSec = clamp(elapsedSeconds, 0, totalDur);
  const flightWindow = flights.length * config.secondsPerFlight;

  const isIntro = tSec < INTRO_SECONDS;
  const isOutro = tSec >= INTRO_SECONDS + flightWindow;

  const mapCenterX = width / 2;
  const mapCenterY = isPortrait ? height * 0.48 : height * 0.47;

  // Flat clean atlas background — zero glow, zero blur
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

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
        scale: lerp(networkCam.scale * 0.88, firstCam.scale, p),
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
      const pullBack = easeInOutCubic(clamp(outroElapsed / 1.1, 0, 1));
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

  const projection = makeProjection(camera, mapCenterX, mapCenterY);
  const pathGen = geoPath(projection, ctx);

  // Graticule & landmasses
  ctx.beginPath();
  pathGen(GRATICULE);
  ctx.strokeStyle = palette.graticule;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.beginPath();
  pathGen(WORLD_COUNTRIES);
  ctx.fillStyle = palette.land;
  ctx.fill();
  ctx.strokeStyle = palette.landStroke;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const completedEndIdx = isIntro ? -1 : isOutro ? flights.length - 1 : activeIdx - 1;
  const visitedAirportCodes = new Set<string>();

  for (let i = 0; i <= completedEndIdx; i++) {
    const f = flights[i];
    const orig = getAirport(f.origin);
    const dest = getAirport(f.destination);
    if (!orig || !dest) continue;
    visitedAirportCodes.add(orig.iata);
    visitedAirportCodes.add(dest.iata);

    ctx.beginPath();
    pathGen({
      type: 'LineString',
      coordinates: [
        [orig.lon, orig.lat],
        [dest.lon, dest.lat],
      ],
    });
    ctx.strokeStyle = palette.completedArc;
    ctx.lineWidth = isOutro ? 3.2 : 2.5;
    ctx.stroke();
  }

  for (const code of visitedAirportCodes) {
    const ap = getAirport(code);
    if (!ap) continue;
    const pt = projection([ap.lon, ap.lat]);
    if (!pt) continue;
    ctx.beginPath();
    ctx.arc(pt[0], pt[1], isOutro ? 6 : 5, 0, Math.PI * 2);
    ctx.fillStyle = palette.airportDot;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.airportStroke;
    ctx.stroke();
  }

  let activeFlight: FlightRecord | undefined;
  if (activeIdx >= 0 && activeIdx < flights.length && !isIntro && !isOutro) {
    activeFlight = flights[activeIdx];
    const orig = getAirport(activeFlight.origin);
    const dest = getAirport(activeFlight.destination);
    if (orig && dest) {
      const easedArc = easeInOutCubic(legProgress);
      const interp = geoInterpolate([orig.lon, orig.lat], [dest.lon, dest.lat]);
      const steps = Math.max(10, Math.round(48 * easedArc));
      const coords: [number, number][] = [];
      for (let i = 0; i <= steps; i++) coords.push(interp((i / steps) * easedArc));

      // Dashed preview
      ctx.save();
      ctx.setLineDash([8, 10]);
      ctx.beginPath();
      pathGen({
        type: 'LineString',
        coordinates: [
          [orig.lon, orig.lat],
          [dest.lon, dest.lat],
        ],
      });
      ctx.strokeStyle = palette.activeArc;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();

      // Active arc
      ctx.beginPath();
      pathGen({ type: 'LineString', coordinates: coords });
      ctx.strokeStyle = palette.activeArc;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.stroke();

      const pOrig = projection([orig.lon, orig.lat]);
      const pDest = projection([dest.lon, dest.lat]);
      const pHead = projection(interp(easedArc));
      const pTail = projection(interp(Math.max(0, easedArc - 0.03)));

      for (const [pt, code, isDest] of [
        [pOrig, orig.iata, false],
        [pDest, dest.iata, true],
      ] as const) {
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], 7, 0, Math.PI * 2);
        ctx.fillStyle = isDest ? palette.activeArc : palette.airportDot;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = palette.airportStroke;
        ctx.stroke();

        if (config.showLabels) {
          ctx.font = `600 ${isPortrait ? 24 : 20}px "IBM Plex Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.fillStyle = isDest ? palette.activeArc : palette.text;
          ctx.fillText(code, pt[0], pt[1] - 18);
        }
      }

      if (pHead && pTail) {
        const angle = Math.atan2(pHead[1] - pTail[1], pHead[0] - pTail[0]);
        drawAirplaneGlyph(ctx, pHead[0], pHead[1], angle, isPortrait ? 16 : 14, palette.planeFill);
      }
    }
  }

  // Editorial Header
  const margin = isPortrait ? 60 : 68;
  const headerY = isPortrait ? 78 : 54;
  const headerX = isPortrait ? width / 2 : margin;
  const maxHeaderW = isPortrait ? width - margin * 2 : width - margin * 2 - 580;

  ctx.save();
  if (isIntro) ctx.globalAlpha = easeOutCubic(clamp(tSec / 0.65, 0, 1));
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.font = `600 ${isPortrait ? 20 : 17}px "IBM Plex Mono", monospace`;
  ctx.fillStyle = palette.accent;
  ctx.fillText('FLIGHT LOG', headerX, headerY);

  ctx.font = `400 ${isPortrait ? 82 : 68}px "Instrument Serif", Georgia, serif`;
  ctx.fillStyle = palette.text;
  ctx.fillText(config.title || 'Flight Passport', headerX, headerY + (isPortrait ? 78 : 64), maxHeaderW);

  ctx.font = `500 ${isPortrait ? 24 : 20}px "DM Sans", sans-serif`;
  ctx.fillStyle = palette.muted;
  ctx.fillText(config.subtitle || 'May 2022 – Present', headerX, headerY + (isPortrait ? 116 : 96), maxHeaderW);
  ctx.restore();

  // Counters
  let counts = { km: 0, miles: 0, duration: 0, flights: 0, trips: 0, airports: 0, countries: 0 };
  if (isOutro) {
    counts = {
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
    const u = easeOutCubic(legProgress);
    counts = {
      km: lerp(prevPt?.cumulativeKm ?? 0, currPt.cumulativeKm, u),
      miles: lerp(prevPt?.cumulativeMiles ?? 0, currPt.cumulativeMiles, u),
      duration: lerp(prevPt?.cumulativeDurationMinutes ?? 0, currPt.cumulativeDurationMinutes, u),
      flights: Math.round(lerp(prevPt?.cumulativeFlights ?? 0, currPt.cumulativeFlights, Math.min(1, u * 1.4))),
      trips: Math.round(lerp(prevPt?.cumulativeTrips ?? 0, currPt.cumulativeTrips, Math.min(1, u * 1.4))),
      airports: Math.round(lerp(prevPt?.cumulativeAirports ?? 0, currPt.cumulativeAirports, Math.min(1, u * 1.3))),
      countries: Math.round(lerp(prevPt?.cumulativeCountries ?? 0, currPt.cumulativeCountries, Math.min(1, u * 1.3))),
    };
  }

  // Active flight card (Act 2)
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
    const cardY = isPortrait ? height - 472 : 52;

    drawRectCard(ctx, cardX, cardY, cardW, cardH, 10, palette);

    const innerX = cardX + 28;
    const innerRight = cardX + cardW - 28;
    ctx.font = `600 ${isPortrait ? 19 : 16}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.fillText(formatMonthYear(activeFlight.date), innerX, cardY + 42);

    ctx.textAlign = 'right';
    ctx.fillStyle = palette.muted;
    ctx.fillText(
      config.unitMode === 'miles'
        ? `${formatNum(activeFlight.distanceMiles)} MI`
        : `${formatNum(activeFlight.distanceKm)} KM`,
      innerRight,
      cardY + 42
    );

    ctx.textAlign = 'left';
    ctx.font = `600 ${isPortrait ? 40 : 34}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = palette.text;
    ctx.fillText(`${activeFlight.origin} → ${activeFlight.destination}`, innerX, cardY + 88);

    ctx.font = `500 ${isPortrait ? 20 : 17}px "DM Sans", sans-serif`;
    ctx.fillStyle = palette.muted;
    const cityLine = `${orig?.city ?? activeFlight.origin} to ${dest?.city ?? activeFlight.destination}`;
    const line = config.showAirlines && airlineLabel ? `${cityLine} · ${airlineLabel}` : cityLine;
    ctx.fillText(line, innerX, cardY + 118, cardW - 56);
  }

  // Bottom HUD or Finale Summary
  if (!isOutro) {
    const hudW = width - margin * 2;
    const hudH = isPortrait ? 236 : 146;
    const hudX = margin;
    const hudY = height - margin - hudH;

    drawRectCard(ctx, hudX, hudY, hudW, hudH, 10, palette);

    const metrics: Array<{ label: string; value: string; accent?: boolean }> = [];
    if (config.unitMode === 'both') {
      metrics.push({ label: 'KILOMETERS', value: formatNum(counts.km), accent: true });
      metrics.push({ label: 'MILES', value: formatNum(counts.miles) });
    } else if (config.unitMode === 'km') {
      metrics.push({ label: 'KILOMETERS', value: formatNum(counts.km), accent: true });
    } else {
      metrics.push({ label: 'MILES', value: formatNum(counts.miles), accent: true });
    }
    metrics.push({ label: 'AIR TIME', value: formatDuration(Math.round(counts.duration)) });
    metrics.push({ label: 'FLIGHTS', value: String(counts.flights) });
    metrics.push({ label: 'TRIPS', value: String(counts.trips) });
    metrics.push({ label: 'AIRPORTS', value: String(counts.airports) });
    metrics.push({ label: 'COUNTRIES', value: String(counts.countries) });

    if (isPortrait) {
      const cols = 3;
      const colW = (hudW - 56) / cols;
      metrics.slice(0, 6).forEach((m, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const mx = hudX + 32 + col * colW;
        const my = hudY + 52 + row * 94;
        ctx.textAlign = 'left';
        ctx.font = '500 16px "IBM Plex Mono", monospace';
        ctx.fillStyle = palette.muted;
        ctx.fillText(m.label, mx, my, colW - 18);
        ctx.font = '600 34px "IBM Plex Mono", monospace';
        ctx.fillStyle = m.accent ? palette.accent : palette.text;
        ctx.fillText(m.value, mx, my + 42, colW - 18);
      });
    } else {
      const colW = (hudW - 64) / metrics.length;
      metrics.forEach((m, idx) => {
        const mx = hudX + 36 + idx * colW;
        const my = hudY + 56;
        ctx.textAlign = 'left';
        ctx.font = '500 14px "IBM Plex Mono", monospace';
        ctx.fillStyle = palette.muted;
        ctx.fillText(m.label, mx, my, colW - 18);
        ctx.font = '600 34px "IBM Plex Mono", monospace';
        ctx.fillStyle = m.accent ? palette.accent : palette.text;
        ctx.fillText(m.value, mx, my + 44, colW - 18);
      });
    }
  } else {
    const outroElapsed = tSec - (INTRO_SECONDS + flightWindow);
    const fade = easeOutCubic(clamp(outroElapsed / 0.7, 0, 1));
    ctx.save();
    ctx.globalAlpha = fade;
    const cardW = width - margin * 2;
    const cardH = isPortrait ? 420 : 210;
    const cardX = margin;
    const cardY = height - margin - cardH;

    drawRectCard(ctx, cardX, cardY, cardW, cardH, 10, palette);

    ctx.textAlign = 'left';
    ctx.font = `600 ${isPortrait ? 19 : 16}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = palette.muted;
    ctx.fillText('LIFETIME SUMMARY', cardX + 36, cardY + 50);

    ctx.textAlign = 'right';
    ctx.fillStyle = palette.accent;
    ctx.fillText(
      `${stats.earthCircumnavigations.toFixed(2)}× Earth  ·  ${stats.percentToMoon.toFixed(1)}% to Moon`,
      cardX + cardW - 36,
      cardY + 50
    );

    const summaryItems = [
      config.unitMode === 'miles'
        ? { label: 'MILES FLOWN', value: formatNum(stats.totalMiles), accent: true }
        : { label: 'KILOMETERS', value: formatNum(stats.totalKm), accent: true },
      config.unitMode === 'both'
        ? { label: 'MILES FLOWN', value: formatNum(stats.totalMiles) }
        : { label: 'AIR TIME', value: formatDuration(stats.totalDurationMinutes) },
      config.unitMode === 'both'
        ? { label: 'AIR TIME', value: formatDuration(stats.totalDurationMinutes) }
        : { label: 'TRIPS', value: String(stats.totalTrips) },
      { label: 'FLIGHTS', value: String(stats.totalFlights) },
      { label: 'AIRPORTS', value: String(stats.uniqueAirports) },
      { label: 'COUNTRIES', value: String(stats.uniqueCountries) },
    ];

    if (isPortrait) {
      const colW = (cardW - 72) / 2;
      summaryItems.forEach((item, idx) => {
        const ix = cardX + 36 + (idx % 2) * colW;
        const iy = cardY + 112 + Math.floor(idx / 2) * 102;
        ctx.textAlign = 'left';
        ctx.font = '500 17px "IBM Plex Mono", monospace';
        ctx.fillStyle = palette.muted;
        ctx.fillText(item.label, ix, iy);
        ctx.font = '600 42px "IBM Plex Mono", monospace';
        ctx.fillStyle = item.accent ? palette.accent : palette.text;
        ctx.fillText(item.value, ix, iy + 46, colW - 20);
      });
    } else {
      const colW = (cardW - 72) / summaryItems.length;
      summaryItems.forEach((item, idx) => {
        const ix = cardX + 36 + idx * colW;
        const iy = cardY + 108;
        ctx.textAlign = 'left';
        ctx.font = '500 15px "IBM Plex Mono", monospace';
        ctx.fillStyle = palette.muted;
        ctx.fillText(item.label, ix, iy, colW - 18);
        ctx.font = '600 36px "IBM Plex Mono", monospace';
        ctx.fillStyle = item.accent ? palette.accent : palette.text;
        ctx.fillText(item.value, ix, iy + 48, colW - 18);
      });
    }
    ctx.restore();
  }

  // Crisp top progress hairline
  const totalPct = totalDur > 0 ? clamp(tSec / totalDur, 0, 1) : 1;
  ctx.fillStyle = palette.cardBorder;
  ctx.fillRect(0, 0, width, 5);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, width * totalPct, 5);

  ctx.restore();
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
  if (!ctx) throw new Error('Could not initialize 2D canvas context.');

  const totalDuration = getTotalDurationSeconds(config, flights.length);
  const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mimeType =
    typeof MediaRecorder !== 'undefined'
      ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm'
      : 'video/webm';

  renderVideoFrame(ctx, width, height, 0, config, flights, stats);

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 8_000_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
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
      resolve({ blob: new Blob(chunks, { type: mimeType }), mimeType, extension: 'webm' });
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
        if (recorder.state === 'recording') recorder.stop();
        return;
      }
      rafId = window.requestAnimationFrame(step);
    };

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
