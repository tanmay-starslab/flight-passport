import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldAtlas from 'world-atlas/countries-50m.json';
import { formatDuration, getAirport } from '@shared/airports';
import type { AppSettings, FlightRecord, PassportStats } from '@shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WORLD_COUNTRIES = feature(worldAtlas as any, (worldAtlas as any).objects.countries) as any;

export type ShareCardFormatId =
  | 'instagram_post'
  | 'story_status'
  | 'stamps_sheet'
  | 'widescreen';

export type ShareCardTheme = 'paper' | 'charcoal';

export type ShareCardScale = 2 | 3;

export const DEFAULT_SHARE_CARD_SCALE: ShareCardScale = 3;

export type ShareCardImageFormat = 'png' | 'jpg' | 'webp';

export interface ShareCardImageFormatSpec {
  id: ShareCardImageFormat;
  label: string;
  hint: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  ext: string;
  quality?: number;
}

export const SHARE_CARD_IMAGE_FORMATS: ShareCardImageFormatSpec[] = [
  { id: 'png', label: 'PNG', hint: 'Lossless', mimeType: 'image/png', ext: 'png' },
  { id: 'jpg', label: 'JPG', hint: 'Social', mimeType: 'image/jpeg', ext: 'jpg', quality: 0.95 },
  { id: 'webp', label: 'WebP', hint: 'Smallest', mimeType: 'image/webp', ext: 'webp', quality: 0.94 },
];

export interface ShareCardFormatSpec {
  id: ShareCardFormatId;
  label: string;
  ratioLabel: string;
  platformHint: string;
  width: number;
  height: number;
  filenameSlug: string;
}

export const SHARE_CARD_FORMATS: ShareCardFormatSpec[] = [
  {
    id: 'instagram_post',
    label: 'Instagram Post',
    ratioLabel: '4:5',
    platformHint: 'Instagram Feed',
    width: 1080,
    height: 1350,
    filenameSlug: 'post-4x5',
  },
  {
    id: 'story_status',
    label: 'Story / Status',
    ratioLabel: '9:16',
    platformHint: 'IG Story & WA Status',
    width: 1080,
    height: 1920,
    filenameSlug: 'story-9x16',
  },
  {
    id: 'stamps_sheet',
    label: 'Stamps Page',
    ratioLabel: '4:5',
    platformHint: 'Visa Stamps Grid',
    width: 1080,
    height: 1350,
    filenameSlug: 'stamps-4x5',
  },
  {
    id: 'widescreen',
    label: 'Widescreen',
    ratioLabel: '16:9',
    platformHint: 'Widescreen Spread',
    width: 1920,
    height: 1080,
    filenameSlug: 'wide-16x9',
  },
];

export interface ShareCardInput {
  format: ShareCardFormatId;
  theme: ShareCardTheme;
  flights: FlightRecord[];
  settings: AppSettings;
  stats: PassportStats;
  yearFilter: number | 'all';
}

interface Palette {
  bg: string;
  cardBg: string;
  mapBg: string;
  land: string;
  landStroke: string;
  border: string;
  borderStrong: string;
  track: string;
  ink: string;
  secondary: string;
  muted: string;
  accent: string;
  stampBg: string;
  stamps: string[];
  gridLine: string;
}

const PALETTES: Record<ShareCardTheme, Palette> = {
  paper: {
    bg: '#F4EFE4',
    cardBg: '#FFFFFF',
    mapBg: '#EAE4D7',
    land: '#FAF8F4',
    landStroke: '#C8C1B2',
    border: '#D9D2C4',
    borderStrong: '#BFB7A6',
    track: '#E7E1D4',
    ink: '#161614',
    secondary: '#524E46',
    muted: '#78736A',
    accent: '#C83E2B',
    stampBg: '#FAF8F3',
    stamps: ['#23395B', '#8A2E2B', '#1F6040', '#2E2D2A'],
    gridLine: 'rgba(120, 115, 106, 0.14)',
  },
  charcoal: {
    bg: '#141413',
    cardBg: '#1C1C1A',
    mapBg: '#181816',
    land: '#282824',
    landStroke: '#505048',
    border: '#3C3C35',
    borderStrong: '#59594F',
    track: '#2D2D28',
    ink: '#F5F2EC',
    secondary: '#D6D2C8',
    muted: '#B0ABA0',
    accent: '#F0604A',
    stampBg: '#1E1E1B',
    stamps: ['#BED0EC', '#F29382', '#8EDBAE', '#E6E2D9'],
    gridLine: 'rgba(242, 239, 233, 0.10)',
  },
};

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function formatMonthYear(dateStr: string): string {
  const [y, m] = dateStr.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return dateStr;
  return `${MONTHS[m - 1]} ${y}`;
}

function getDateSpanLabel(confirmedFlights: FlightRecord[], yearFilter: number | 'all'): string {
  if (yearFilter !== 'all') return `YEAR ${yearFilter}`;
  if (confirmedFlights.length === 0) return 'LIFETIME RECORD';
  const sorted = [...confirmedFlights].sort((a, b) => a.date.localeCompare(b.date));
  const first = formatMonthYear(sorted[0].date);
  const last = formatMonthYear(sorted[sorted.length - 1].date);
  return first === last ? first : `${first} – ${last}`;
}

function formatShortRoute(f: FlightRecord): string {
  return `${f.origin} → ${f.destination}`;
}

function drawRouteMap(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  confirmedFlights: FlightRecord[],
  stats: PassportStats,
  pal: Palette,
  homeAirport: string,
  maxLabels: number
): void {
  ctx.save();
  ctx.fillStyle = pal.mapBg;
  ctx.fillRect(x, y, w, h);

  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Compute projection fit; use wide world view when spanning > 200° longitude
  const coords: Array<[number, number]> = [];
  for (const f of confirmedFlights) {
    const a = getAirport(f.origin);
    const b = getAirport(f.destination);
    if (a) coords.push([a.lon, a.lat]);
    if (b) coords.push([b.lon, b.lat]);
  }

  const proj = geoNaturalEarth1();
  const padX = Math.max(18, w * 0.03);
  const padY = Math.max(16, h * 0.045);

  if (coords.length >= 2) {
    const lons = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    const lonSpan = Math.max(...lons) - Math.min(...lons);
    if (lonSpan > 200) {
      proj.fitExtent(
        [
          [x + padX * 0.6, y + padY],
          [x + w - padX * 0.6, y + h - padY],
        ],
        {
          type: 'MultiPoint',
          coordinates: [
            [-168, -46],
            [176, 72],
          ],
        }
      );
    } else {
      const minLon = Math.max(-179, Math.min(...lons) - 12);
      const maxLon = Math.min(179, Math.max(...lons) + 12);
      const minLat = Math.max(-60, Math.min(...lats) - 10);
      const maxLat = Math.min(78, Math.max(...lats) + 10);
      proj.fitExtent(
        [
          [x + padX, y + padY],
          [x + w - padX, y + h - padY],
        ],
        {
          type: 'MultiPoint',
          coordinates: [
            [minLon, minLat],
            [maxLon, maxLat],
          ],
        }
      );
    }
  } else {
    proj.fitExtent(
      [
        [x + padX, y + padY],
        [x + w - padX, y + h - padY],
      ],
      {
        type: 'MultiPoint',
        coordinates: [
          [-168, -46],
          [176, 72],
        ],
      }
    );
  }

  const path = geoPath(proj, ctx);

  // Subtle graticule lines for atlas authenticity
  ctx.strokeStyle = pal.landStroke;
  ctx.globalAlpha = 0.25;
  ctx.lineWidth = 0.8;
  for (let lat = -30; lat <= 60; lat += 30) {
    ctx.beginPath();
    path({
      type: 'LineString',
      coordinates: [
        [-180, lat],
        [180, lat],
      ],
    });
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Landmasses
  ctx.beginPath();
  path(WORLD_COUNTRIES);
  ctx.fillStyle = pal.land;
  ctx.fill();
  ctx.strokeStyle = pal.landStroke;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Route great-circle arcs (deduped by unordered pair for thickness scaling)
  const pairCounts = new Map<string, { a: [number, number]; b: [number, number]; count: number }>();
  for (const f of confirmedFlights) {
    const a = getAirport(f.origin);
    const b = getAirport(f.destination);
    if (!a || !b) continue;
    const key = [a.iata, b.iata].sort().join('-');
    const prev = pairCounts.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      pairCounts.set(key, { a: [a.lon, a.lat], b: [b.lon, b.lat], count: 1 });
    }
  }

  for (const entry of pairCounts.values()) {
    const lineW = Math.min(3.8, 1.5 + entry.count * 0.45);
    ctx.beginPath();
    path({
      type: 'LineString',
      coordinates: [entry.a, entry.b],
    });
    ctx.strokeStyle = pal.accent;
    ctx.globalAlpha = Math.min(0.92, 0.56 + entry.count * 0.08);
    ctx.lineWidth = lineW;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Airport markers
  for (const ranked of stats.airportsRanked) {
    const pt = proj([ranked.airport.lon, ranked.airport.lat]);
    if (!pt) continue;
    const isHome = ranked.airport.iata === homeAirport;
    ctx.beginPath();
    ctx.arc(pt[0], pt[1], isHome ? 5.2 : 3.2, 0, Math.PI * 2);
    ctx.fillStyle = isHome ? pal.accent : pal.ink;
    ctx.fill();
    ctx.lineWidth = isHome ? 2 : 1.4;
    ctx.strokeStyle = pal.land;
    ctx.stroke();
  }

  // Non-overlapping IATA labels prioritizing most-visited airports & home hub
  const prioritized = [...stats.airportsRanked].sort((a, b) => {
    if (a.airport.iata === homeAirport) return -1;
    if (b.airport.iata === homeAirport) return 1;
    return b.visits - a.visits;
  });

  const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  ctx.font = '600 13px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  let labelsDrawn = 0;

  for (const ranked of prioritized) {
    if (labelsDrawn >= maxLabels) break;
    const pt = proj([ranked.airport.lon, ranked.airport.lat]);
    if (!pt) continue;
    const text = ranked.airport.iata;
    const tw = ctx.measureText(text).width + 6;
    const th = 16;

    const candidates = [
      { lx: pt[0] + 7, ly: pt[1] - 9, align: 'left' as CanvasTextAlign },
      { lx: pt[0] - 7, ly: pt[1] - 9, align: 'right' as CanvasTextAlign },
      { lx: pt[0] + 7, ly: pt[1] + 10, align: 'left' as CanvasTextAlign },
      { lx: pt[0] - 7, ly: pt[1] + 10, align: 'right' as CanvasTextAlign },
    ];

    for (const cand of candidates) {
      const x1 = cand.align === 'left' ? cand.lx - 2 : cand.lx - tw + 2;
      const x2 = x1 + tw;
      const y1 = cand.ly - th / 2;
      const y2 = cand.ly + th / 2;
      if (x1 < x + 8 || x2 > x + w - 8 || y1 < y + 8 || y2 > y + h - 8) continue;
      const collides = placed.some(
        (b) => !(x2 + 4 < b.x1 || x1 - 4 > b.x2 || y2 + 2 < b.y1 || y1 - 2 > b.y2)
      );
      if (collides) continue;

      placed.push({ x1, y1, x2, y2 });
      ctx.textAlign = cand.align;
      ctx.lineWidth = 3.6;
      ctx.strokeStyle = pal.land;
      ctx.lineJoin = 'round';
      ctx.strokeText(text, cand.lx, cand.ly);
      ctx.fillStyle = ranked.airport.iata === homeAirport ? pal.accent : pal.ink;
      ctx.fillText(text, cand.lx, cand.ly);
      labelsDrawn += 1;
      break;
    }
  }

  ctx.restore();

  // Map frame border
  ctx.strokeStyle = pal.borderStrong;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);

  // Corner scale annotation
  ctx.fillStyle = pal.muted;
  ctx.font = '500 11px "IBM Plex Mono", monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(
    `${stats.uniqueRoutes} ROUTES / NATURAL EARTH PROJECTION`,
    x + w - 10,
    y + h - 10
  );
}

function drawStamp(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  airportCode: string,
  countryCode: string,
  city: string,
  firstDate: string,
  visits: number,
  index: number,
  pal: Palette,
  compact = false
): void {
  const color = pal.stamps[index % pal.stamps.length];
  const tiltDeg = ((index * 7) % 7) - 3;
  const isRound = index % 2 === 0;
  const isDouble = index % 5 === 0;
  const isDashed = index % 3 === 1;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((tiltDeg * Math.PI) / 180);

  // Outer stamp box
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, isRound ? Math.min(16, h * 0.16) : 4);
  ctx.fillStyle = pal.stampBg;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = compact ? 1.8 : 2.2;
  if (isDashed) ctx.setLineDash([5, 4]);
  ctx.globalAlpha = 0.92;
  ctx.stroke();
  ctx.setLineDash([]);

  if (isDouble) {
    ctx.beginPath();
    ctx.roundRect(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10, isRound ? Math.min(12, h * 0.12) : 2);
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (compact) {
    ctx.font = '600 9px "IBM Plex Mono", monospace';
    ctx.fillText(`${countryCode} / IN`, 0, -h * 0.27);
    ctx.font = '600 22px "IBM Plex Mono", monospace';
    ctx.fillText(airportCode, 0, -h * 0.02);
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.fillText(`${formatMonthYear(firstDate)}`, 0, h * 0.28, w - 12);
  } else {
    ctx.font = '600 11px "IBM Plex Mono", monospace';
    ctx.fillText(`${countryCode} / ENTRY`, 0, -h * 0.31, w - 16);

    ctx.font = '600 32px "IBM Plex Mono", monospace';
    ctx.fillText(airportCode, 0, -h * 0.05);

    ctx.font = '500 14px "DM Sans", sans-serif';
    ctx.fillText(city, 0, h * 0.19, w - 18);

    ctx.globalAlpha = 0.78;
    ctx.font = '500 11px "IBM Plex Mono", monospace';
    ctx.fillText(`${formatMonthYear(firstDate)}  |  ×${visits}`, 0, h * 0.36, w - 16);
  }

  ctx.restore();
}

function drawProgressBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  fillColor: string,
  trackColor: string
): void {
  ctx.fillStyle = trackColor;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = fillColor;
  ctx.fillRect(x, y, w * Math.max(0, Math.min(1, ratio)), h);
}

function drawDualSplitBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  leftRatio: number,
  leftColor: string,
  rightColor: string
): void {
  const r = Math.max(0, Math.min(1, leftRatio));
  ctx.fillStyle = leftColor;
  ctx.fillRect(x, y, w * r, h);
  ctx.fillStyle = rightColor;
  ctx.fillRect(x + w * r, y, w * (1 - r), h);
}

function drawTopAirlines(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  stats: PassportStats,
  pal: Palette,
  maxItems: number,
  rowGap: number
): void {
  const airlines = stats.airlinesRanked.slice(0, maxItems);
  const maxKm = Math.max(1, ...airlines.map((a) => a.km));
  airlines.forEach((airline, idx) => {
    const ry = y + idx * rowGap;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.muted;
    ctx.font = '600 12px "IBM Plex Mono", monospace';
    ctx.fillText(airline.code, x, ry);

    ctx.fillStyle = pal.ink;
    ctx.font = '500 15px "DM Sans", sans-serif';
    ctx.fillText(airline.name, x + 32, ry, w - 155);

    ctx.textAlign = 'right';
    ctx.fillStyle = pal.secondary;
    ctx.font = '500 13px "IBM Plex Mono", monospace';
    ctx.fillText(`${airline.count} | ${airline.km.toLocaleString()} km`, x + w, ry);

    drawProgressBar(
      ctx,
      x,
      ry + 8,
      w,
      6,
      Math.max(0.05, airline.km / maxKm),
      airline.color || pal.ink,
      pal.track
    );
  });
}

function drawRecordsBlock(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  colW: number,
  rowH: number,
  stats: PassportStats,
  pal: Palette
): void {
  const records = [
    {
      label: 'LONGEST FLIGHT',
      value: stats.longestFlight ? formatShortRoute(stats.longestFlight) : '—',
      sub: stats.longestFlight
        ? `${stats.longestFlight.distanceKm.toLocaleString()} km / ${formatDuration(
            stats.longestFlight.durationMinutes
          )}`
        : '',
    },
    {
      label: 'SHORTEST FLIGHT',
      value: stats.shortestFlight ? formatShortRoute(stats.shortestFlight) : '—',
      sub: stats.shortestFlight
        ? `${stats.shortestFlight.distanceKm.toLocaleString()} km / ${formatDuration(
            stats.shortestFlight.durationMinutes
          )}`
        : '',
    },
    {
      label: 'MOST FLOWN ROUTE',
      value: stats.mostFlownRoute
        ? `${stats.mostFlownRoute.origin} — ${stats.mostFlownRoute.destination}`
        : '—',
      sub: stats.mostFlownRoute ? `Flown ${stats.mostFlownRoute.count} times` : '',
    },
    {
      label: 'TOP AIRPORT',
      value: stats.mostVisitedAirport
        ? `${stats.mostVisitedAirport.airport.iata} (${stats.mostVisitedAirport.airport.city})`
        : '—',
      sub: stats.mostVisitedAirport
        ? `${stats.mostVisitedAirport.visits} departures & arrivals`
        : '',
    },
  ];

  records.forEach((rec, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const rx = x + col * colW;
    const ry = y + row * rowH;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = pal.muted;
    ctx.font = '500 11px "IBM Plex Mono", monospace';
    ctx.fillText(rec.label, rx, ry);

    ctx.fillStyle = pal.ink;
    ctx.font = '600 19px "IBM Plex Mono", monospace';
    ctx.fillText(rec.value, rx, ry + 26, colW - 18);

    ctx.fillStyle = pal.secondary;
    ctx.font = '400 13px "DM Sans", sans-serif';
    ctx.fillText(rec.sub, rx, ry + 47, colW - 18);
  });
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  pal: Palette,
  rightText: string
): void {
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y - 22);
  ctx.lineTo(x + w, y - 22);
  ctx.stroke();

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.font = '400 22px "Instrument Serif", Georgia, serif';
  ctx.fillText('FlightPassport', x, y + 4);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 12px "IBM Plex Mono", monospace';
  ctx.fillText(rightText, x + w, y + 2);
}

function renderInstagramPost(
  ctx: CanvasRenderingContext2D,
  input: ShareCardInput,
  pal: Palette,
  confirmed: FlightRecord[],
  passenger: string,
  span: string
): void {
  const W = 1080;
  const H = 1350;
  const M = 56;
  const CW = W - M * 2;
  const { stats, settings } = input;
  const domPct =
    stats.totalFlights > 0 ? Math.round((stats.domesticFlights / stats.totalFlights) * 100) : 0;

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = pal.borderStrong;
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);

  // Header metadata row
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.accent;
  ctx.font = '600 14px "IBM Plex Mono", monospace';
  ctx.fillText('PASSPORT RECORD', M, 76);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText(`${span}  |  HOME ${settings.homeAirport || 'DEL'}`, W - M, 76);

  // Passenger Name
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.font = '400 72px "Instrument Serif", Georgia, serif';
  ctx.fillText(passenger, M, 146, CW - 200);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 14px "IBM Plex Mono", monospace';
  ctx.fillText(
    `${(stats.totalDurationMinutes / 1440).toFixed(1)} DAYS ALOFT`,
    W - M,
    136
  );

  // Route Map
  drawRouteMap(ctx, M, 172, CW, 340, confirmed, stats, pal, settings.homeAirport || 'DEL', 14);

  // Hero Distance & Air Time Card
  const heroY = 532;
  const heroH = 166;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(M, heroY, CW, heroH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(M, heroY, CW, heroH);

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 12px "IBM Plex Mono", monospace';
  ctx.fillText('TOTAL DISTANCE FLOWN', M + 28, heroY + 32);
  ctx.fillText('TIME IN AIR', M + 650, heroY + 32);

  ctx.fillStyle = pal.accent;
  ctx.font = '600 50px "IBM Plex Mono", monospace';
  ctx.fillText(stats.totalKm.toLocaleString(), M + 28, heroY + 84);
  const kmW = ctx.measureText(stats.totalKm.toLocaleString()).width;
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 20px "IBM Plex Mono", monospace';
  ctx.fillText('km', M + 36 + kmW, heroY + 84);

  ctx.fillStyle = pal.ink;
  ctx.font = '600 32px "IBM Plex Mono", monospace';
  ctx.fillText(`${stats.totalMiles.toLocaleString()} mi`, M + 370, heroY + 82);

  ctx.fillStyle = pal.ink;
  ctx.font = '600 44px "IBM Plex Mono", monospace';
  ctx.fillText(formatDuration(stats.totalDurationMinutes), M + 650, heroY + 82, 290);

  // Earth & Moon Bars
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 12px "IBM Plex Mono", monospace';
  ctx.fillText(`EARTH ORBITS: ${stats.earthCircumnavigations.toFixed(2)}×`, M + 28, heroY + 122);
  drawProgressBar(ctx, M + 28, heroY + 135, 420, 7, stats.earthCircumnavigations / 5, pal.accent, pal.track);

  ctx.fillText(`TO THE MOON: ${stats.percentToMoon.toFixed(1)}%`, M + 492, heroY + 122);
  drawProgressBar(ctx, M + 492, heroY + 135, 448, 7, stats.percentToMoon / 100, pal.ink, pal.track);

  // 6-Stat Architectural Strip + Domestic/International Split
  const stripY = 716;
  const stripH = 128;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(M, stripY, CW, stripH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(M, stripY, CW, stripH);

  const sixStats = [
    { label: 'FLIGHTS', val: String(stats.totalFlights) },
    { label: 'TRIPS', val: String(stats.totalTrips) },
    { label: 'AIRPORTS', val: String(stats.uniqueAirports) },
    { label: 'CITIES', val: String(stats.uniqueCities) },
    { label: 'COUNTRIES', val: String(stats.uniqueCountries) },
    { label: 'AIRLINES', val: String(stats.uniqueAirlines) },
  ];
  const cellW = CW / 6;
  sixStats.forEach((s, idx) => {
    const cx = M + idx * cellW;
    if (idx > 0) {
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, stripY + 16);
      ctx.lineTo(cx, stripY + 80);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = pal.muted;
    ctx.font = '500 11px "IBM Plex Mono", monospace';
    ctx.fillText(s.label, cx + cellW / 2, stripY + 34);
    ctx.fillStyle = pal.ink;
    ctx.font = '600 32px "IBM Plex Mono", monospace';
    ctx.fillText(s.val, cx + cellW / 2, stripY + 72);
  });

  // Domestic vs International Split Bar inside strip footer
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 11px "IBM Plex Mono", monospace';
  ctx.fillText(`DOMESTIC ${domPct}%`, M + 22, stripY + 106);
  ctx.textAlign = 'right';
  ctx.fillText(`INTERNATIONAL ${100 - domPct}%`, W - M - 22, stripY + 106);
  drawDualSplitBar(ctx, M + 150, stripY + 97, CW - 310, 8, domPct / 100, pal.ink, pal.accent);

  // Two-column bottom card: Records + Top 4 Airlines
  const botY = 862;
  const botH = 248;
  const leftW = 486;
  const rightW = CW - leftW - 20;

  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(M, botY, leftW, botH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(M, botY, leftW, botH);

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.font = '400 26px "Instrument Serif", Georgia, serif';
  ctx.fillText('Flight Records', M + 24, botY + 38);
  drawRecordsBlock(ctx, M + 24, botY + 74, 226, 86, stats, pal);

  const rx = M + leftW + 20;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(rx, botY, rightW, botH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rx, botY, rightW, botH);

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.font = '400 26px "Instrument Serif", Georgia, serif';
  ctx.fillText('Top Airlines', rx + 24, botY + 38);
  drawTopAirlines(ctx, rx + 24, botY + 74, rightW - 48, stats, pal, 4, 44);

  // Mini Stamps Strip (6 stamps)
  const stamps = stats.airportsRanked.slice(0, 6);
  if (stamps.length > 0) {
    const sw = 148;
    const sh = 90;
    const gap = (CW - sw * 6) / 5;
    stamps.forEach((st, idx) => {
      const cx = M + sw / 2 + idx * (sw + gap);
      drawStamp(
        ctx,
        cx,
        1182,
        sw,
        sh,
        st.airport.iata,
        st.airport.countryCode,
        st.airport.city,
        st.firstDate,
        st.visits,
        idx,
        pal,
        true
      );
    });
  }

  drawFooter(
    ctx,
    M,
    1292,
    CW,
    pal,
    `${stats.totalFlights} FLIGHTS / ${stats.uniqueCountries} COUNTRIES`
  );
}

function renderStoryStatus(
  ctx: CanvasRenderingContext2D,
  input: ShareCardInput,
  pal: Palette,
  confirmed: FlightRecord[],
  passenger: string,
  span: string
): void {
  const W = 1080;
  const H = 1920;
  const M = 62;
  const CW = W - M * 2;
  const { stats, settings } = input;
  const domPct =
    stats.totalFlights > 0 ? Math.round((stats.domesticFlights / stats.totalFlights) * 100) : 0;

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = pal.borderStrong;
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, W - 56, H - 56);

  // Safe top header for IG Story / WA Status chrome
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.accent;
  ctx.font = '600 16px "IBM Plex Mono", monospace';
  ctx.fillText('PASSPORT RECORD', M, 108);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 15px "IBM Plex Mono", monospace';
  ctx.fillText(span, W - M, 108);

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.font = '400 84px "Instrument Serif", Georgia, serif';
  ctx.fillText(passenger, M, 186, CW);

  ctx.fillStyle = pal.secondary;
  ctx.font = '500 17px "DM Sans", sans-serif';
  ctx.fillText(
    `Home Hub ${settings.homeAirport || 'DEL'}  |  ${(stats.totalDurationMinutes / 1440).toFixed(
      1
    )} days in the air`,
    M,
    224
  );

  // Tall Route Map
  drawRouteMap(ctx, M, 252, CW, 392, confirmed, stats, pal, settings.homeAirport || 'DEL', 16);

  // Hero Distance Card
  const heroY = 668;
  const heroH = 260;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(M, heroY, CW, heroH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(M, heroY, CW, heroH);

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 14px "IBM Plex Mono", monospace';
  ctx.fillText('TOTAL DISTANCE COVERED', M + 32, heroY + 42);

  ctx.fillStyle = pal.accent;
  ctx.font = '600 72px "IBM Plex Mono", monospace';
  ctx.fillText(stats.totalKm.toLocaleString(), M + 32, heroY + 114);
  const kmW = ctx.measureText(stats.totalKm.toLocaleString()).width;
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 24px "IBM Plex Mono", monospace';
  ctx.fillText('km', M + 44 + kmW, heroY + 114);

  ctx.fillStyle = pal.ink;
  ctx.font = '600 32px "IBM Plex Mono", monospace';
  ctx.fillText(`${stats.totalMiles.toLocaleString()} mi`, M + 32, heroY + 162);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText('TIME IN AIR', W - M - 32, heroY + 130);
  ctx.fillStyle = pal.ink;
  ctx.font = '600 38px "IBM Plex Mono", monospace';
  ctx.fillText(formatDuration(stats.totalDurationMinutes), W - M - 32, heroY + 170);

  // Earth & Moon Bars
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText(`EARTH ORBITS: ${stats.earthCircumnavigations.toFixed(2)}×`, M + 32, heroY + 210);
  drawProgressBar(ctx, M + 32, heroY + 224, 420, 8, stats.earthCircumnavigations / 5, pal.accent, pal.track);

  ctx.fillText(`TO THE MOON: ${stats.percentToMoon.toFixed(1)}%`, M + 496, heroY + 210);
  drawProgressBar(ctx, M + 496, heroY + 224, 428, 8, stats.percentToMoon / 100, pal.ink, pal.track);

  // 3x2 Stat Grid + Domestic/International bar
  const gridY = 952;
  const gridH = 228;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(M, gridY, CW, gridH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(M, gridY, CW, gridH);

  const items = [
    { label: 'FLIGHTS', val: String(stats.totalFlights) },
    { label: 'TRIPS', val: String(stats.totalTrips) },
    { label: 'AIRPORTS', val: String(stats.uniqueAirports) },
    { label: 'CITIES', val: String(stats.uniqueCities) },
    { label: 'COUNTRIES', val: String(stats.uniqueCountries) },
    { label: 'AIRLINES', val: String(stats.uniqueAirlines) },
  ];
  const gCellW = CW / 3;
  items.forEach((it, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const gx = M + col * gCellW + 32;
    const gy = gridY + 46 + row * 76;
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.muted;
    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.fillText(it.label, gx, gy);
    ctx.fillStyle = pal.ink;
    ctx.font = '600 38px "IBM Plex Mono", monospace';
    ctx.fillText(it.val, gx, gy + 38);
  });

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 12px "IBM Plex Mono", monospace';
  ctx.fillText(`DOMESTIC ${domPct}%`, M + 32, gridY + 202);
  ctx.textAlign = 'right';
  ctx.fillText(`INTERNATIONAL ${100 - domPct}%`, W - M - 32, gridY + 202);
  drawDualSplitBar(ctx, M + 168, gridY + 193, CW - 356, 8, domPct / 100, pal.ink, pal.accent);

  // Records card
  const recY = 1204;
  const recH = 208;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(M, recY, CW, recH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(M, recY, CW, recH);
  drawRecordsBlock(ctx, M + 32, recY + 44, (CW - 64) / 2, 86, stats, pal);

  // Top 4 Airlines Card
  const airY = 1436;
  const airH = 204;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(M, airY, CW, airH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(M, airY, CW, airH);
  drawTopAirlines(ctx, M + 32, airY + 42, CW - 64, stats, pal, 4, 42);

  // 8 Stamps (4x2) — generous clearance from Top Airlines (1640) and footer rule (1854)
  const stamps = stats.airportsRanked.slice(0, 8);
  if (stamps.length > 0) {
    const cols = 4;
    const sw = 222;
    const sh = 62;
    const gapX = (CW - sw * cols) / (cols - 1);
    stamps.forEach((st, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = M + sw / 2 + col * (sw + gapX);
      const cy = 1712 + row * 80;
      drawStamp(
        ctx,
        cx,
        cy,
        sw,
        sh,
        st.airport.iata,
        st.airport.countryCode,
        st.airport.city,
        st.firstDate,
        st.visits,
        idx,
        pal,
        true
      );
    });
  }

  drawFooter(
    ctx,
    M,
    1876,
    CW,
    pal,
    `${stats.uniqueAirports} AIRPORTS / ${stats.uniqueCountries} COUNTRIES`
  );
}

function renderStampsSheet(
  ctx: CanvasRenderingContext2D,
  input: ShareCardInput,
  pal: Palette,
  passenger: string,
  span: string
): void {
  const W = 1080;
  const H = 1350;
  const M = 56;
  const CW = W - M * 2;
  const { stats, settings } = input;

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle passport visa page line grid
  ctx.strokeStyle = pal.gridLine;
  ctx.lineWidth = 1;
  for (let gx = M; gx <= W - M; gx += 44) {
    ctx.beginPath();
    ctx.moveTo(gx, 178);
    ctx.lineTo(gx, 1188);
    ctx.stroke();
  }
  for (let gy = 178; gy <= 1188; gy += 44) {
    ctx.beginPath();
    ctx.moveTo(M, gy);
    ctx.lineTo(W - M, gy);
    ctx.stroke();
  }

  ctx.strokeStyle = pal.borderStrong;
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.accent;
  ctx.font = '600 14px "IBM Plex Mono", monospace';
  ctx.fillText('ENTRY & TRANSIT STAMPS', M, 76);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText(
    `${stats.airportsRanked.length} AIRPORTS / ${stats.uniqueCountries} COUNTRIES`,
    W - M,
    76
  );

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.font = '400 66px "Instrument Serif", Georgia, serif';
  ctx.fillText(passenger, M, 142, CW - 200);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 14px "IBM Plex Mono", monospace';
  ctx.fillText(span, W - M, 134);

  // Divider below header
  ctx.strokeStyle = pal.borderStrong;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(M, 166);
  ctx.lineTo(W - M, 166);
  ctx.stroke();

  // Up to 24 rubber-ink stamps in a 4x6 grid
  const stamps = stats.airportsRanked.slice(0, 24);
  const cols = 4;
  const rows = 6;
  const gapX = 24;
  const gapY = 22;
  const sw = (CW - gapX * (cols - 1)) / cols;
  const sh = (986 - gapY * (rows - 1)) / rows;

  stamps.forEach((entry, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = M + sw / 2 + col * (sw + gapX);
    const cy = 194 + sh / 2 + row * (sh + gapY);
    drawStamp(
      ctx,
      cx,
      cy,
      sw,
      sh,
      entry.airport.iata,
      entry.airport.countryCode,
      entry.airport.city,
      entry.firstDate,
      entry.visits,
      idx,
      pal,
      false
    );
  });

  // Summary strip at bottom
  const barY = 1206;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(M, barY, CW, 56);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(M, barY, CW, 56);

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.font = '500 14px "IBM Plex Mono", monospace';
  ctx.fillText(
    `${stats.totalFlights} FLIGHTS  |  ${stats.totalTrips} TRIPS  |  ${stats.totalKm.toLocaleString()} KM  |  ${formatDuration(
      stats.totalDurationMinutes
    )}`,
    M + 22,
    barY + 28
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.muted;
  ctx.fillText(`HOME ${settings.homeAirport || 'DEL'}`, W - M - 22, barY + 28);

  drawFooter(ctx, M, 1298, CW, pal, 'VISA & ENTRY LOGBOOK');
}

function renderWidescreen(
  ctx: CanvasRenderingContext2D,
  input: ShareCardInput,
  pal: Palette,
  confirmed: FlightRecord[],
  passenger: string,
  span: string
): void {
  const W = 1920;
  const H = 1080;
  const M = 60;
  const leftW = 1044;
  const rightX = M + leftW + 36;
  const rightW = W - M - rightX;
  const { stats, settings } = input;
  const domPct =
    stats.totalFlights > 0 ? Math.round((stats.domesticFlights / stats.totalFlights) * 100) : 0;

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = pal.borderStrong;
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);

  // Left Column: Editorial Header + Large World Atlas + Stamp Strip
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.accent;
  ctx.font = '600 15px "IBM Plex Mono", monospace';
  ctx.fillText('PASSPORT RECORD', M, 78);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 14px "IBM Plex Mono", monospace';
  ctx.fillText(`${span}  |  HOME ${settings.homeAirport || 'DEL'}`, M + leftW, 78);

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.font = '400 78px "Instrument Serif", Georgia, serif';
  ctx.fillText(passenger, M, 152, leftW);

  drawRouteMap(ctx, M, 182, leftW, 650, confirmed, stats, pal, settings.homeAirport || 'DEL', 18);

  const stamps = stats.airportsRanked.slice(0, 6);
  if (stamps.length > 0) {
    const sw = 158;
    const sh = 96;
    const gap = (leftW - sw * 6) / 5;
    stamps.forEach((st, idx) => {
      drawStamp(
        ctx,
        M + sw / 2 + idx * (sw + gap),
        916,
        sw,
        sh,
        st.airport.iata,
        st.airport.countryCode,
        st.airport.city,
        st.firstDate,
        st.visits,
        idx,
        pal,
        true
      );
    });
  }

  // Right Column: Hero KPIs, 6-Stat Grid, Records, Top Airlines
  const heroY = 66;
  const heroH = 248;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(rightX, heroY, rightW, heroH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rightX, heroY, rightW, heroH);

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText('TOTAL DISTANCE FLOWN', rightX + 30, heroY + 40);

  ctx.fillStyle = pal.accent;
  ctx.font = '600 62px "IBM Plex Mono", monospace';
  ctx.fillText(stats.totalKm.toLocaleString(), rightX + 30, heroY + 106);
  const kmW = ctx.measureText(stats.totalKm.toLocaleString()).width;
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 22px "IBM Plex Mono", monospace';
  ctx.fillText('km', rightX + 40 + kmW, heroY + 106);

  ctx.fillStyle = pal.ink;
  ctx.font = '600 28px "IBM Plex Mono", monospace';
  ctx.fillText(`${stats.totalMiles.toLocaleString()} mi`, rightX + 30, heroY + 150);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.muted;
  ctx.font = '500 12px "IBM Plex Mono", monospace';
  ctx.fillText('TIME IN AIR', rightX + rightW - 30, heroY + 118);
  ctx.fillStyle = pal.ink;
  ctx.font = '600 34px "IBM Plex Mono", monospace';
  ctx.fillText(formatDuration(stats.totalDurationMinutes), rightX + rightW - 30, heroY + 154);

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 12px "IBM Plex Mono", monospace';
  ctx.fillText(`EARTH ORBITS: ${stats.earthCircumnavigations.toFixed(2)}×`, rightX + 30, heroY + 196);
  drawProgressBar(ctx, rightX + 30, heroY + 210, 300, 8, stats.earthCircumnavigations / 5, pal.accent, pal.track);

  ctx.fillText(`TO MOON: ${stats.percentToMoon.toFixed(1)}%`, rightX + 362, heroY + 196);
  drawProgressBar(ctx, rightX + 362, heroY + 210, rightW - 392, 8, stats.percentToMoon / 100, pal.ink, pal.track);

  // 3x2 Stats + Domestic Split
  const gridY = 336;
  const gridH = 210;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(rightX, gridY, rightW, gridH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rightX, gridY, rightW, gridH);

  const items = [
    { label: 'FLIGHTS', val: String(stats.totalFlights) },
    { label: 'TRIPS', val: String(stats.totalTrips) },
    { label: 'AIRPORTS', val: String(stats.uniqueAirports) },
    { label: 'CITIES', val: String(stats.uniqueCities) },
    { label: 'COUNTRIES', val: String(stats.uniqueCountries) },
    { label: 'AIRLINES', val: String(stats.uniqueAirlines) },
  ];
  const gCellW = rightW / 3;
  items.forEach((it, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const gx = rightX + col * gCellW + 28;
    const gy = gridY + 42 + row * 74;
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.muted;
    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.fillText(it.label, gx, gy);
    ctx.fillStyle = pal.ink;
    ctx.font = '600 34px "IBM Plex Mono", monospace';
    ctx.fillText(it.val, gx, gy + 36);
  });

  ctx.textAlign = 'left';
  ctx.fillStyle = pal.secondary;
  ctx.font = '500 11px "IBM Plex Mono", monospace';
  ctx.fillText(`DOMESTIC ${domPct}%`, rightX + 28, gridY + 190);
  ctx.textAlign = 'right';
  ctx.fillText(`INTERNATIONAL ${100 - domPct}%`, rightX + rightW - 28, gridY + 190);
  drawDualSplitBar(ctx, rightX + 150, gridY + 181, rightW - 318, 8, domPct / 100, pal.ink, pal.accent);

  // Records Card
  const recY = 568;
  const recH = 192;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(rightX, recY, rightW, recH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rightX, recY, rightW, recH);
  drawRecordsBlock(ctx, rightX + 28, recY + 40, (rightW - 56) / 2, 82, stats, pal);

  // Top Airlines Card
  const airY = 782;
  const airH = 186;
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(rightX, airY, rightW, airH);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rightX, airY, rightW, airH);
  drawTopAirlines(ctx, rightX + 28, airY + 38, rightW - 56, stats, pal, 4, 40);

  drawFooter(
    ctx,
    M,
    1022,
    W - M * 2,
    pal,
    `${stats.totalFlights} FLIGHTS  |  ${stats.uniqueAirports} AIRPORTS  |  ${stats.uniqueCountries} COUNTRIES`
  );
}

/**
 * Renders any of the 4 editorial share card formats to a canvas in canonical resolution
 * scaled smoothly to canvas.width x canvas.height.
 */
export function renderShareCard(canvas: HTMLCanvasElement, input: ShareCardInput): void {
  const spec = SHARE_CARD_FORMATS.find((f) => f.id === input.format) ?? SHARE_CARD_FORMATS[0];
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const pal = PALETTES[input.theme];
  const confirmed = input.flights.filter((f) => f.status !== 'cancelled');
  const passenger = input.settings.passengerNames[0] || 'Traveler';
  const span = getDateSpanLabel(confirmed, input.yearFilter);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / spec.width, canvas.height / spec.height);

  switch (input.format) {
    case 'story_status':
      renderStoryStatus(ctx, input, pal, confirmed, passenger, span);
      break;
    case 'stamps_sheet':
      renderStampsSheet(ctx, input, pal, passenger, span);
      break;
    case 'widescreen':
      renderWidescreen(ctx, input, pal, confirmed, passenger, span);
      break;
    case 'instagram_post':
    default:
      renderInstagramPost(ctx, input, pal, confirmed, passenger, span);
      break;
  }

  ctx.restore();
}

export async function renderShareCardToBlob(
  input: ShareCardInput,
  scale: ShareCardScale = DEFAULT_SHARE_CARD_SCALE,
  imageFormat: ShareCardImageFormat = 'png'
): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }
  const spec = SHARE_CARD_FORMATS.find((f) => f.id === input.format) ?? SHARE_CARD_FORMATS[0];
  const imgSpec =
    SHARE_CARD_IMAGE_FORMATS.find((f) => f.id === imageFormat) ?? SHARE_CARD_IMAGE_FORMATS[0];
  const canvas = document.createElement('canvas');
  canvas.width = spec.width * scale;
  canvas.height = spec.height * scale;
  renderShareCard(canvas, input);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Could not encode ${imgSpec.label} share card.`));
      },
      imgSpec.mimeType,
      imgSpec.quality
    );
  });
}
