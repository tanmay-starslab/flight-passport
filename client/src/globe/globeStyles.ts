import { geoInterpolate } from 'd3-geo';
import type { StyleSpecification } from 'maplibre-gl';
import type { Airport, GlobeMapStyle } from '@shared/types';

export const GLOBE_STYLE_OPTIONS: Array<{
  id: GlobeMapStyle;
  label: string;
  description: string;
  swatch: string;
}> = [
  { id: 'satellite', label: 'Satellite', description: 'Earth imagery + cities', swatch: '#2D5A3D' },
  { id: 'voyager', label: 'Atlas', description: 'Colorful city & terrain map', swatch: '#8FBCD4' },
  { id: 'vector', label: 'Vector', description: 'Retina roads, parks & cities', swatch: '#B8D4B8' },
  { id: 'night', label: 'Night', description: 'Dark aviation basemap', swatch: '#24262A' },
];

export const OPENFREEMAP_LIBERTY_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

export function getMapStyleSpec(style: GlobeMapStyle): string | StyleSpecification {
  if (style === 'vector') {
    return OPENFREEMAP_LIBERTY_STYLE;
  }

  if (style === 'voyager') {
    return {
      version: 8,
      name: 'Colorful City Atlas',
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        'esri-streets': {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 17,
          attribution: '© Esri, HERE, Garmin, OpenStreetMap',
        },
      },
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#AAD3DF' },
        },
        {
          id: 'esri-streets-layer',
          type: 'raster',
          source: 'esri-streets',
          minzoom: 0,
          maxzoom: 18,
          paint: {
            'raster-fade-duration': 0,
            'raster-resampling': 'linear',
          },
        },
      ],
    };
  }

  if (style === 'night') {
    return {
      version: 8,
      name: 'Night Aviation',
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        'esri-dark-base': {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 16,
          attribution: '© Esri, HERE, Garmin, OpenStreetMap',
        },
        'esri-dark-labels': {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 16,
        },
      },
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#121316' },
        },
        {
          id: 'esri-dark-base-layer',
          type: 'raster',
          source: 'esri-dark-base',
          minzoom: 0,
          maxzoom: 17,
          paint: {
            'raster-fade-duration': 0,
            'raster-resampling': 'linear',
          },
        },
        {
          id: 'esri-dark-labels-layer',
          type: 'raster',
          source: 'esri-dark-labels',
          minzoom: 0,
          maxzoom: 17,
          paint: {
            'raster-fade-duration': 0,
            'raster-resampling': 'linear',
          },
        },
      ],
    };
  }

  // Default: Satellite imagery + crisp Esri city/country/border labels overlay (zero API key!)
  return {
    version: 8,
    name: 'Satellite Earth',
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      'esri-imagery': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        // 128 causes MapLibre to fetch z+1 satellite tiles (4x true Retina imagery sharpness)
        tileSize: 128,
        maxzoom: 17,
        attribution: '© Esri, Maxar, Earthstar Geographics',
      },
      'esri-labels': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 17,
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': '#0D1B2A' },
      },
      {
        id: 'esri-imagery-layer',
        type: 'raster',
        source: 'esri-imagery',
        minzoom: 0,
        maxzoom: 18,
        paint: {
          'raster-fade-duration': 0,
          'raster-resampling': 'linear',
        },
      },
      {
        id: 'esri-labels-layer',
        type: 'raster',
        source: 'esri-labels',
        minzoom: 0,
        maxzoom: 18,
        paint: {
          'raster-fade-duration': 0,
          'raster-resampling': 'linear',
        },
      },
    ],
  };
}

export interface RouteColors {
  completed: string;
  completedOpacity: number;
  activeOuter: string;
  activeInner: string;
  preview: string;
  airportFill: string;
  airportStroke: string;
  activeAirportFill: string;
  labelText: string;
  labelHalo: string;
  isDarkBg: boolean;
  skyColor: string;
  horizonColor: string;
  fogColor: string;
  atmosphereBlend: number;
}

export function getRouteColors(style: GlobeMapStyle): RouteColors {
  if (style === 'satellite') {
    return {
      completed: '#FFD166',
      completedOpacity: 0.72,
      activeOuter: '#FFFFFF',
      activeInner: '#F04A2E',
      preview: 'rgba(255, 255, 255, 0.55)',
      airportFill: '#FFD166',
      airportStroke: '#141413',
      activeAirportFill: '#F04A2E',
      labelText: '#FFFFFF',
      labelHalo: 'rgba(0, 0, 0, 0.85)',
      isDarkBg: true,
      skyColor: '#0A0F1A',
      horizonColor: '#4B82B8',
      fogColor: '#1E3C5C',
      atmosphereBlend: 0.65,
    };
  }
  if (style === 'night') {
    return {
      completed: '#E5C07B',
      completedOpacity: 0.68,
      activeOuter: '#FFFFFF',
      activeInner: '#E0523E',
      preview: 'rgba(255, 255, 255, 0.42)',
      airportFill: '#F2EFE9',
      airportStroke: '#121212',
      activeAirportFill: '#E0523E',
      labelText: '#F4F1EA',
      labelHalo: 'rgba(10, 10, 10, 0.9)',
      isDarkBg: true,
      skyColor: '#0B0B0D',
      horizonColor: '#2B2B30',
      fogColor: '#18181B',
      atmosphereBlend: 0.45,
    };
  }
  // voyager / vector colorful daylight atlas
  return {
    completed: '#263238',
    completedOpacity: 0.56,
    activeOuter: '#FFFFFF',
    activeInner: '#C83E2B',
    preview: 'rgba(200, 62, 43, 0.45)',
    airportFill: '#161614',
    airportStroke: '#FFFFFF',
    activeAirportFill: '#C83E2B',
    labelText: '#161614',
    labelHalo: 'rgba(255, 255, 255, 0.92)',
    isDarkBg: false,
    skyColor: '#DDE8EE',
    horizonColor: '#FFFFFF',
    fogColor: '#C9DCE6',
    atmosphereBlend: 0.35,
  };
}

/**
 * Splits a geodesic coordinate array at the +/-180° antimeridian so trans-Pacific
 * flights (like LAX <-> HND) wrap cleanly around the 3D globe without horizontal streaks.
 */
function splitAntimeridian(coords: [number, number][]): [number, number][][] {
  if (coords.length < 2) return [coords];
  const segments: [number, number][][] = [];
  let current: [number, number][] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    if (Math.abs(curr[0] - prev[0]) > 180) {
      if (current.length >= 2) segments.push(current);
      current = [curr];
    } else {
      current.push(curr);
    }
  }
  if (current.length >= 2) segments.push(current);
  return segments.length > 0 ? segments : [coords];
}

export function buildGeodesicGeometry(
  from: [number, number],
  to: [number, number],
  steps = 96
): GeoJSON.LineString | GeoJSON.MultiLineString {
  const interp = geoInterpolate(from, to);
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    coords.push(interp(i / steps));
  }
  const segments = splitAntimeridian(coords);
  if (segments.length === 1) {
    return { type: 'LineString', coordinates: segments[0] };
  }
  return { type: 'MultiLineString', coordinates: segments };
}

/** Forward compass bearing (0° = North, 90° = East) between two [lon, lat] points. */
export function computeBearingDeg(from: [number, number], to: [number, number]): number {
  const toRad = Math.PI / 180;
  const lon1 = from[0] * toRad;
  const lat1 = from[1] * toRad;
  const lon2 = to[0] * toRad;
  const lat2 = to[1] * toRad;
  const dLon = lon2 - lon1;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function buildPartialGeodesic(
  from: [number, number],
  to: [number, number],
  progress: number,
  steps = 96
): {
  geometry: GeoJSON.LineString | GeoJSON.MultiLineString;
  head: [number, number];
  bearingDeg: number;
} {
  const p = Math.max(0.002, Math.min(1, progress));
  const interp = geoInterpolate(from, to);
  const sampleCount = Math.max(10, Math.round(steps * p));
  const coords: [number, number][] = [];
  for (let i = 0; i <= sampleCount; i++) {
    coords.push(interp((i / sampleCount) * p));
  }
  const head = interp(p);
  const lookTail = interp(Math.max(0, p - 0.025));
  const lookAhead = interp(Math.min(1, p + 0.025));
  const bearingDeg = computeBearingDeg(lookTail, lookAhead);

  const segments = splitAntimeridian(coords);
  const geometry: GeoJSON.LineString | GeoJSON.MultiLineString =
    segments.length === 1
      ? { type: 'LineString', coordinates: segments[0] }
      : { type: 'MultiLineString', coordinates: segments };

  return { geometry, head, bearingDeg };
}

/**
 * Smoothly computes a fly-along 3D globe camera centered on the airplane along the geodesic arc,
 * with distance-adaptive zoom so both short hops (EDI->BHD) and transoceanic flights (ZRH->LAX)
 * frame cities and the curved Earth cleanly.
 */
export function computeLegCamera(
  orig: Airport,
  dest: Airport,
  distanceKm: number,
  legProgress: number,
  isPortrait = false
): { center: [number, number]; zoom: number; pitch: number } {
  const p = Math.max(0, Math.min(1, legProgress));
  const interp = geoInterpolate([orig.lon, orig.lat], [dest.lon, dest.lat]);
  const center = interp(p) as [number, number];

  // Log-scaled zoom based on flight distance
  const clampedDist = Math.max(200, Math.min(11000, distanceKm));
  const t = (Math.log(clampedDist) - Math.log(200)) / (Math.log(11000) - Math.log(200));
  const maxZoom = isPortrait ? 4.8 : 5.3; // short regional hop
  const minZoom = isPortrait ? 1.85 : 2.35; // long intercontinental arc
  // Slight mid-flight pull-back gives a cinematic takeoff -> cruise -> landing feel!
  const arcPullback = Math.sin(p * Math.PI) * 0.42;
  const zoom = maxZoom + (minZoom - maxZoom) * t - arcPullback;
  const pitch = isPortrait ? 20 + Math.sin(p * Math.PI) * 14 : 26 + Math.sin(p * Math.PI) * 16;

  return { center, zoom, pitch };
}

export const AIRPLANE_ICON_PIXEL_RATIO = 4;

/**
 * Generates a razor-crisp supersampled 256x256 commercial jetliner icon pointing North (0°)
 * for MapLibre symbol layers (pass { pixelRatio: AIRPLANE_ICON_PIXEL_RATIO } to addImage).
 */
export function createAirplaneIconData(accentHex = '#F04A2E'): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
} {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(size / 2, size / 2);
  ctx.scale(size / 96, size / 96);

  // Subtle dark contact shadow for crisp readability over clouds/cities/oceans
  ctx.save();
  ctx.translate(0, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  drawPlanePath(ctx);
  ctx.fill();
  ctx.restore();

  // Outer crisp white outline
  ctx.lineJoin = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#FFFFFF';
  drawPlanePath(ctx);
  ctx.stroke();

  // Inner vibrant vermilion fill
  ctx.fillStyle = accentHex;
  drawPlanePath(ctx);
  ctx.fill();

  // Subtle fuselage highlight
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath();
  ctx.ellipse(0, -8, 2.8, 16, 0, 0, Math.PI * 2);
  ctx.fill();

  const img = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: img.data };
}

function drawPlanePath(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  // Commercial jet pointing UP (North = 0°)
  ctx.moveTo(0, -34);
  ctx.quadraticCurveTo(5.5, -26, 5.5, -10);
  ctx.lineTo(31, 7);
  ctx.lineTo(31, 14);
  ctx.lineTo(5.5, 4);
  ctx.lineTo(4.5, 22);
  ctx.lineTo(14, 30);
  ctx.lineTo(14, 35);
  ctx.lineTo(0, 30);
  ctx.lineTo(-14, 35);
  ctx.lineTo(-14, 30);
  ctx.lineTo(-4.5, 22);
  ctx.lineTo(-5.5, 4);
  ctx.lineTo(-31, 14);
  ctx.lineTo(-31, 7);
  ctx.lineTo(-5.5, -10);
  ctx.quadraticCurveTo(-5.5, -26, 0, -34);
  ctx.closePath();
}

/** Smoothly lerps longitude taking shortest path across ±180° antimeridian. */
export function lerpLon(a: number, b: number, t: number): number {
  let diff = b - a;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  let result = a + diff * t;
  if (result > 180) result -= 360;
  if (result < -180) result += 360;
  return result;
}
