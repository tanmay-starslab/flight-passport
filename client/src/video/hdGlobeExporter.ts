import * as maplibregl from 'maplibre-gl';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { transcodeVideoToMp4 } from '../api';
import {
  AIRPLANE_ICON_PIXEL_RATIO,
  buildGeodesicGeometry,
  buildPartialGeodesic,
  computeLegCamera,
  createAirplaneIconData,
  getMapStyleSpec,
  getRouteColors,
  lerpLon,
} from '../globe/globeStyles';
import {
  compositeGlobeVideoFrame,
  type HudSnapshot,
} from './globeVideoCompositor';
import { getAirport } from '@shared/airports';
import {
  buildPlaybackSchedule,
  locateTimeInSchedule,
  type PlaybackSchedule,
} from '@shared/pacing';
import type {
  FlightRecord,
  GlobeMapStyle,
  PassportStats,
  VideoCodecChoice,
  VideoConfig,
  VideoQualityPreset,
} from '@shared/types';

export interface CameraState {
  lon: number;
  lat: number;
  zoom: number;
  pitch: number;
}

export interface ExportProgress {
  phase: 'warming' | 'encoding' | 'transcoding' | 'finalizing';
  progress: number;
  frameIndex: number;
  totalFrames: number;
  fps: number;
  etaSec?: number;
  label: string;
}

export interface ExportVideoResult {
  blob: Blob;
  format: 'mp4' | 'webm' | 'webm-fallback';
  codec: VideoCodecChoice;
  fps: number;
  width: number;
  height: number;
  sizeBytes: number;
  encoder: 'webcodecs-h264' | 'webcodecs-hevc' | 'ffmpeg-hevc' | 'mediarecorder';
}

export interface VideoExportProfile {
  bitrate: number;
  mbpsLabel: string;
  label: string;
}

export function getVideoExportProfile(
  fps: 30 | 60,
  quality: VideoQualityPreset = 'standard',
  codec: VideoCodecChoice = 'h264'
): VideoExportProfile {
  const table: Record<VideoCodecChoice, Record<VideoQualityPreset, Record<30 | 60, number>>> = {
    h264: {
      compact: { 60: 8_000_000, 30: 5_000_000 },
      standard: { 60: 12_000_000, 30: 8_000_000 },
      archival: { 60: 22_000_000, 30: 14_000_000 },
    },
    hevc: {
      compact: { 60: 5_500_000, 30: 3_500_000 },
      standard: { 60: 8_500_000, 30: 5_500_000 },
      archival: { 60: 15_000_000, 30: 10_000_000 },
    },
  };
  const bitrate = table[codec][quality][fps];
  const mbps = bitrate / 1_000_000;
  const mbpsLabel = Number.isInteger(mbps) ? `${mbps} Mbps` : `${mbps.toFixed(1)} Mbps`;
  const label =
    quality === 'compact' ? 'Compact' : quality === 'archival' ? 'Archival' : 'Standard';
  return { bitrate, mbpsLabel, label };
}

export function estimateVideoSizeMb(
  durationSec: number,
  fps: 30 | 60,
  quality: VideoQualityPreset = 'standard',
  codec: VideoCodecChoice = 'h264'
): number {
  const { bitrate } = getVideoExportProfile(fps, quality, codec);
  return Math.max(0.5, (bitrate * durationSec) / 8 / 1_000_000);
}

export interface SnapshotComputation {
  snap: HudSnapshot;
  activeIdx: number;
  legProgress: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function emptyFC(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}

/**
 * Attaches crisp, supersampled FlightPassport layers to either the live preview
 * map or the full-HD offscreen export map.
 */
export function attachVideoGlobeLayers(map: maplibregl.Map, styleId: GlobeMapStyle): void {
  const colors = getRouteColors(styleId);
  try {
    map.setProjection({ type: 'globe' });
    map.setSky({
      'sky-color': colors.skyColor,
      'horizon-color': colors.horizonColor,
      'fog-color': colors.fogColor,
      'atmosphere-blend': colors.atmosphereBlend,
    });
  } catch {
    // Style may briefly reject sky updates during swap
  }

  if (!map.hasImage('plane-icon')) {
    map.addImage('plane-icon', createAirplaneIconData(colors.activeInner), {
      pixelRatio: AIRPLANE_ICON_PIXEL_RATIO,
    });
  }

  if (!map.getSource('vs-completed')) {
    map.addSource('vs-completed', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'vs-completed-layer',
      type: 'line',
      source: 'vs-completed',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': colors.completed,
        'line-opacity': colors.completedOpacity,
        'line-width': 2.2,
      },
    });
  }

  if (!map.getSource('vs-active')) {
    map.addSource('vs-active', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'vs-active-casing',
      type: 'line',
      source: 'vs-active',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': colors.activeOuter,
        'line-width': 6.0,
        'line-opacity': 0.92,
      },
    });
    map.addLayer({
      id: 'vs-active-core',
      type: 'line',
      source: 'vs-active',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': colors.activeInner,
        'line-width': 3.5,
      },
    });
  }

  if (!map.getSource('vs-airports')) {
    map.addSource('vs-airports', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'vs-airports-circle',
      type: 'circle',
      source: 'vs-airports',
      paint: {
        'circle-radius': ['case', ['get', 'isActive'], 6.5, 4.2],
        'circle-color': [
          'case',
          ['get', 'isActive'],
          colors.activeAirportFill,
          colors.airportFill,
        ],
        'circle-stroke-color': colors.airportStroke,
        'circle-stroke-width': 2,
      },
    });
    map.addLayer({
      id: 'vs-airports-label',
      type: 'symbol',
      source: 'vs-airports',
      layout: {
        'text-field': ['get', 'iata'],
        'text-size': 12,
        'text-offset': [0, -1.2],
        'text-anchor': 'bottom',
        'text-optional': true,
      },
      paint: {
        'text-color': colors.labelText,
        'text-halo-color': colors.labelHalo,
        'text-halo-width': 1.8,
      },
    });
  }

  if (!map.getSource('vs-plane')) {
    map.addSource('vs-plane', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'vs-plane-layer',
      type: 'symbol',
      source: 'vs-plane',
      layout: {
        'icon-image': 'plane-icon',
        'icon-size': 0.82,
        'icon-rotate': ['get', 'bearing'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
  }
}

/**
 * Computes deterministic distance-scaled HUD snapshot and smoothstep-blended leg progress
 * for silky takeoff, cruise, and landing motion at both 30 fps and 60 fps.
 */
export function computeVideoSnapshotAt(
  tSec: number,
  filteredFlights: FlightRecord[],
  stats: PassportStats,
  schedule: PlaybackSchedule
): SnapshotComputation {
  const clampedT = clamp(tSec, 0, schedule.totalDurationSec);
  const pos = locateTimeInSchedule(schedule, clampedT);
  const isIntro = pos.phase === 'intro';
  const isOutro = pos.phase === 'outro';

  let activeIdx = -1;
  let legProgress = 0;
  let activeFlight: FlightRecord | undefined;
  let km = 0;
  let miles = 0;
  let durationMinutes = 0;
  let flCount = 0;
  let trips = 0;
  let airports = 0;
  let countries = 0;
  let outroFade = 0;

  if (isOutro) {
    outroFade = easeOutCubic(
      clamp(
        (clampedT - (schedule.introSeconds + schedule.flightWindowSec)) / 0.7,
        0,
        1
      )
    );
    km = stats.totalKm;
    miles = stats.totalMiles;
    durationMinutes = stats.totalDurationMinutes;
    flCount = stats.totalFlights;
    trips = stats.totalTrips;
    airports = stats.uniqueAirports;
    countries = stats.uniqueCountries;
  } else if (!isIntro && filteredFlights.length > 0 && pos.activeIndex >= 0) {
    activeIdx = pos.activeIndex;
    const linearP = pos.legProgress;
    legProgress = 0.18 * smoothstep(linearP) + 0.82 * linearP;
    activeFlight = filteredFlights[activeIdx];
    const prev = activeIdx > 0 ? stats.timeline[activeIdx - 1] : undefined;
    const curr = stats.timeline[activeIdx];
    const u = easeOutCubic(legProgress);
    if (curr) {
      km = (prev?.cumulativeKm ?? 0) + (curr.cumulativeKm - (prev?.cumulativeKm ?? 0)) * u;
      miles =
        (prev?.cumulativeMiles ?? 0) + (curr.cumulativeMiles - (prev?.cumulativeMiles ?? 0)) * u;
      durationMinutes =
        (prev?.cumulativeDurationMinutes ?? 0) +
        (curr.cumulativeDurationMinutes - (prev?.cumulativeDurationMinutes ?? 0)) * u;
      flCount = curr.cumulativeFlights;
      trips = curr.cumulativeTrips;
      airports = curr.cumulativeAirports;
      countries = curr.cumulativeCountries;
    }
  }

  return {
    snap: {
      elapsedSec: clampedT,
      totalDurSec: schedule.totalDurationSec,
      isIntro,
      isOutro,
      activeFlight,
      km,
      miles,
      durationMinutes,
      flights: flCount,
      trips,
      airports,
      countries,
      outroFade,
    },
    activeIdx,
    legProgress,
  };
}

/**
 * Updates MapLibre GeoJSON sources and camera pose using framerate-independent
 * exponential damping so camera glide is identical at 30 fps and 60 fps.
 */
export function applyVideoFrameToMap(
  map: maplibregl.Map,
  camRef: { current: CameraState },
  filteredFlights: FlightRecord[],
  snap: HudSnapshot,
  activeIdx: number,
  legProgress: number,
  isPortrait: boolean,
  showLabels: boolean,
  dtSec: number,
  instantCam: boolean
): void {
  const completedSrc = map.getSource('vs-completed') as maplibregl.GeoJSONSource | undefined;
  const activeSrc = map.getSource('vs-active') as maplibregl.GeoJSONSource | undefined;
  const airportsSrc = map.getSource('vs-airports') as maplibregl.GeoJSONSource | undefined;
  const planeSrc = map.getSource('vs-plane') as maplibregl.GeoJSONSource | undefined;

  if (!completedSrc || !activeSrc || !airportsSrc || !planeSrc) return;

  const completedEnd = snap.isIntro
    ? -1
    : snap.isOutro
    ? filteredFlights.length - 1
    : activeIdx - 1;
  const seen = new Set<string>();
  const completedFeats: GeoJSON.Feature[] = [];

  for (let i = 0; i <= completedEnd; i++) {
    const f = filteredFlights[i];
    const a = f ? getAirport(f.origin) : undefined;
    const b = f ? getAirport(f.destination) : undefined;
    if (!a || !b) continue;
    seen.add(a.iata);
    seen.add(b.iata);
    completedFeats.push({
      type: 'Feature',
      properties: {},
      geometry: buildGeodesicGeometry([a.lon, a.lat], [b.lon, b.lat], 96),
    });
  }
  completedSrc.setData({ type: 'FeatureCollection', features: completedFeats });

  const safeDt = clamp(dtSec, 1 / 240, 0.25);

  if (!snap.isIntro && !snap.isOutro && snap.activeFlight) {
    const a = getAirport(snap.activeFlight.origin);
    const b = getAirport(snap.activeFlight.destination);
    if (a && b) {
      seen.add(a.iata);
      seen.add(b.iata);
      const partial = buildPartialGeodesic([a.lon, a.lat], [b.lon, b.lat], legProgress, 96);
      activeSrc.setData({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: partial.geometry }],
      });
      planeSrc.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { bearing: partial.bearingDeg },
            geometry: { type: 'Point', coordinates: partial.head },
          },
        ],
      });

      const target = computeLegCamera(a, b, snap.activeFlight.distanceKm, legProgress, isPortrait);
      const alpha = instantCam ? 1 : 1 - Math.exp(-7.5 * safeDt);
      camRef.current = {
        lon: lerpLon(camRef.current.lon, target.center[0], alpha),
        lat: camRef.current.lat + (target.center[1] - camRef.current.lat) * alpha,
        zoom: camRef.current.zoom + (target.zoom - camRef.current.zoom) * alpha,
        pitch: camRef.current.pitch + (target.pitch - camRef.current.pitch) * alpha,
      };
      map.jumpTo({
        center: [camRef.current.lon, camRef.current.lat],
        zoom: camRef.current.zoom,
        pitch: camRef.current.pitch,
      });
    }
  } else {
    activeSrc.setData(emptyFC());
    planeSrc.setData(emptyFC());
    const targetLon = snap.isOutro ? 15 : 77;
    const targetLat = snap.isOutro ? 26 : 22;
    const targetZoom = snap.isOutro ? (isPortrait ? 0.95 : 1.35) : isPortrait ? 1.8 : 2.3;
    const alpha = instantCam ? 1 : 1 - Math.exp(-4.0 * safeDt);
    camRef.current = {
      lon: lerpLon(camRef.current.lon, targetLon, alpha),
      lat: camRef.current.lat + (targetLat - camRef.current.lat) * alpha,
      zoom: camRef.current.zoom + (targetZoom - camRef.current.zoom) * alpha,
      pitch: camRef.current.pitch + (8 - camRef.current.pitch) * alpha,
    };
    map.jumpTo({
      center: [camRef.current.lon, camRef.current.lat],
      zoom: camRef.current.zoom,
      pitch: camRef.current.pitch,
    });
  }

  const apFeats: GeoJSON.Feature[] = [];
  if (showLabels) {
    for (const code of seen) {
      const ap = getAirport(code);
      if (!ap) continue;
      const isActive = Boolean(
        snap.activeFlight &&
          (ap.iata === snap.activeFlight.origin || ap.iata === snap.activeFlight.destination)
      );
      apFeats.push({
        type: 'Feature',
        properties: { iata: ap.iata, isActive },
        geometry: { type: 'Point', coordinates: [ap.lon, ap.lat] },
      });
    }
  }
  airportsSrc.setData({ type: 'FeatureCollection', features: apFeats });
}

interface OffscreenExportHandle {
  map: maplibregl.Map;
  width: number;
  height: number;
  dispose: () => void;
}

/**
 * Creates a hidden full-resolution offscreen MapLibre 3D Globe (pixelRatio: 2 -> native
 * 1080x1920 or 1920x1080 WebGL canvas with zero upscaling!).
 */
async function createOffscreenExportMap(config: VideoConfig): Promise<OffscreenExportHandle> {
  const isPortrait = config.aspectRatio === '9:16';
  const cssW = isPortrait ? 540 : 960;
  const cssH = isPortrait ? 960 : 540;
  const pixelRatio = 2;
  const width = cssW * pixelRatio;
  const height = cssH * pixelRatio;

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '0';
  container.style.width = `${cssW}px`;
  container.style.height = `${cssH}px`;
  container.style.opacity = '0.01';
  container.style.pointerEvents = 'none';
  container.style.zIndex = '-1';
  document.body.appendChild(container);

  const map = new maplibregl.Map({
    container,
    style: getMapStyleSpec(config.theme),
    center: [77, 22],
    zoom: isPortrait ? 1.8 : 2.3,
    pitch: 8,
    pixelRatio,
    interactive: false,
    antialias: true,
    fadeDuration: 0,
    maxTileCacheSize: 600,
    attributionControl: false,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  } as maplibregl.MapOptions);

  const dispose = () => {
    try {
      map.remove();
    } catch {
      // ignore
    }
    container.remove();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error('Timed out loading 3D globe style for export.')),
        15_000
      );
      map.once('style.load', () => {
        window.clearTimeout(timer);
        resolve();
      });
      map.once('error', (ev) => {
        // Ignore transient single-tile hiccups during initial style load
        if (map.isStyleLoaded()) {
          window.clearTimeout(timer);
          resolve();
        } else if (ev?.error) {
          window.clearTimeout(timer);
          reject(ev.error);
        }
      });
    });

    map.setPixelRatio(pixelRatio);
    map.resize();
    attachVideoGlobeLayers(map, config.theme);
  } catch (err) {
    dispose();
    throw err;
  }

  return { map, width, height, dispose };
}

function waitForRenderTick(map: maplibregl.Map, timeoutMs = 120): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    map.once('render', () => {
      window.clearTimeout(timer);
      finish();
    });
    map.triggerRepaint();
  });
}

function waitForIdle(map: maplibregl.Map, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    map.once('idle', () => {
      window.clearTimeout(timer);
      finish();
    });
  });
}

async function waitForMapFrame(
  map: maplibregl.Map,
  waitForTiles: boolean,
  maxTileWaitMs: number
): Promise<void> {
  await waitForRenderTick(map, 120);
  if (waitForTiles && !map.areTilesLoaded() && maxTileWaitMs > 0) {
    await waitForIdle(map, maxTileWaitMs);
    await waitForRenderTick(map, 120);
  }
}

async function pickSupportedVideoEncoderConfig(
  width: number,
  height: number,
  fps: 30 | 60,
  bitrate: number,
  codec: VideoCodecChoice
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  const codecs =
    codec === 'hevc'
      ? ['hvc1.1.6.L150.B0', 'hvc1.1.6.L123.B0', 'hvc1.1.6.L120.B0', 'hev1.1.6.L150.B0']
      : ['avc1.640032', 'avc1.64002a', 'avc1.4d0032', 'avc1.4d002a'];
  const hwModes: Array<HardwareAcceleration | undefined> = ['prefer-hardware', undefined];

  for (const hw of hwModes) {
    for (const codecStr of codecs) {
      const cfg: VideoEncoderConfig = {
        codec: codecStr,
        width,
        height,
        bitrate,
        framerate: fps,
        bitrateMode: 'variable',
        ...(hw ? { hardwareAcceleration: hw } : {}),
      };
      try {
        const res = await VideoEncoder.isConfigSupported(cfg);
        if (res.supported) {
          return res.config ?? cfg;
        }
      } catch {
        // try next profile
      }
    }
  }
  return null;
}

export interface HdExportOptions {
  config: VideoConfig;
  filteredFlights: FlightRecord[];
  stats: PassportStats;
  introSeconds: number;
  outroSeconds: number;
  ffmpegAvailable?: boolean;
  onProgress?: (p: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Deterministic Full-HD 60 fps / 30 fps 3D Globe Video Exporter.
 * Uses WebCodecs VideoEncoder + mp4-muxer for lossless frame pacing (zero dropped frames,
 * native 1080x1920 or 1920x1080 satellite tiles, crisp supersampled plane & arcs).
 * Supports H.264 (universal) and HEVC/H.265 (35-45% smaller) with Compact/Standard/Archival presets.
 */
export async function exportHdGlobeVideo(opts: HdExportOptions): Promise<ExportVideoResult> {
  const {
    config,
    filteredFlights,
    stats,
    introSeconds,
    outroSeconds,
    ffmpegAvailable = false,
    onProgress,
    signal,
  } = opts;
  const fps: 30 | 60 = config.fps === 30 ? 30 : 60;
  const requestedQuality: VideoQualityPreset = config.quality ?? 'standard';
  const requestedCodec: VideoCodecChoice = config.codec ?? 'h264';
  const isPortrait = config.aspectRatio === '9:16';

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const schedule = buildPlaybackSchedule(
    filteredFlights,
    config.secondsPerFlight,
    introSeconds,
    outroSeconds
  );
  const totalFrames = Math.max(1, Math.ceil(schedule.totalDurationSec * fps));

  onProgress?.({
    phase: 'warming',
    progress: 0,
    frameIndex: 0,
    totalFrames,
    fps,
    label: `Preparing native ${isPortrait ? '1080×1920' : '1920×1080'} ${fps} fps globe...`,
  });

  const handle = await createOffscreenExportMap(config);
  const { map, width, height, dispose } = handle;
  const camRef: { current: CameraState } = {
    current: { lon: 77, lat: 22, zoom: isPortrait ? 1.8 : 2.3, pitch: 8 },
  };

  try {
    // Pre-warm sharp satellite tiles along representative route waypoints
    const warmWaypoints: Array<() => void> = [];
    warmWaypoints.push(() => {
      map.jumpTo({ center: [77, 22], zoom: isPortrait ? 1.8 : 2.3, pitch: 8 });
    });

    const maxLegSamples = Math.min(filteredFlights.length, 20);
    const stepStride = Math.max(1, filteredFlights.length / Math.max(1, maxLegSamples));
    const sampledIndices = new Set<number>();
    for (let i = 0; i < maxLegSamples; i++) {
      sampledIndices.add(Math.min(filteredFlights.length - 1, Math.floor(i * stepStride)));
    }
    for (const idx of sampledIndices) {
      const f = filteredFlights[idx];
      const a = getAirport(f.origin);
      const b = getAirport(f.destination);
      if (!a || !b) continue;
      const pose = computeLegCamera(a, b, f.distanceKm, 0.5, isPortrait);
      warmWaypoints.push(() => {
        map.jumpTo({ center: pose.center, zoom: pose.zoom, pitch: pose.pitch });
      });
    }
    warmWaypoints.push(() => {
      map.jumpTo({ center: [15, 26], zoom: isPortrait ? 0.95 : 1.35, pitch: 8 });
    });

    for (let w = 0; w < warmWaypoints.length; w++) {
      if (signal?.aborted) throw new Error('Export cancelled.');
      warmWaypoints[w]();
      await waitForMapFrame(map, true, 900);
      onProgress?.({
        phase: 'warming',
        progress: ((w + 1) / warmWaypoints.length) * 0.08,
        frameIndex: 0,
        totalFrames,
        fps,
        label: `Pre-loading sharp map tiles (${w + 1}/${warmWaypoints.length})...`,
      });
    }

    // Create high-quality 1:1 compositor canvas
    const compCanvas = document.createElement('canvas');
    compCanvas.width = width;
    compCanvas.height = height;
    const compCtx = compCanvas.getContext('2d');
    if (!compCtx) throw new Error('Could not create HD video compositor canvas.');
    compCtx.imageSmoothingEnabled = true;
    compCtx.imageSmoothingQuality = 'high';

    const requestedProfile = getVideoExportProfile(fps, requestedQuality, requestedCodec);
    let actualMuxCodec: 'avc' | 'hevc' = requestedCodec === 'hevc' ? 'hevc' : 'avc';
    let encoderCfg: VideoEncoderConfig | null = null;
    let needsFfmpegHevcTranscode = false;

    if (requestedCodec === 'hevc') {
      encoderCfg = await pickSupportedVideoEncoderConfig(
        width,
        height,
        fps,
        requestedProfile.bitrate,
        'hevc'
      );
      if (!encoderCfg) {
        // Fall back to crisp H.264 master -> server-side libx265 (hvc1) if FFmpeg is ready
        const masterProfile = getVideoExportProfile(
          fps,
          ffmpegAvailable ? 'archival' : requestedQuality,
          'h264'
        );
        encoderCfg = await pickSupportedVideoEncoderConfig(
          width,
          height,
          fps,
          masterProfile.bitrate,
          'h264'
        );
        actualMuxCodec = 'avc';
        needsFfmpegHevcTranscode = Boolean(encoderCfg && ffmpegAvailable);
      }
    } else {
      encoderCfg = await pickSupportedVideoEncoderConfig(
        width,
        height,
        fps,
        requestedProfile.bitrate,
        'h264'
      );
      actualMuxCodec = 'avc';
    }

    // Primary path: deterministic frame-by-frame WebCodecs -> mp4-muxer
    if (encoderCfg) {
      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: { codec: actualMuxCodec, width, height },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });

      let encoderError: Error | null = null;
      const encoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (err) => {
          encoderError = err instanceof Error ? err : new Error(String(err));
        },
      });
      encoder.configure(encoderCfg);

      const encodeStartMs = performance.now();
      const reportEvery = Math.max(1, Math.round(fps / 6));
      const frameDurationUs = Math.round(1_000_000 / fps);
      const dtSec = 1 / fps;

      try {
        for (let k = 0; k < totalFrames; k++) {
          if (signal?.aborted) throw new Error('Export cancelled.');
          if (encoderError) throw encoderError;

          const tSec = k / fps;
          const { snap, activeIdx, legProgress } = computeVideoSnapshotAt(
            tSec,
            filteredFlights,
            stats,
            schedule
          );

          applyVideoFrameToMap(
            map,
            camRef,
            filteredFlights,
            snap,
            activeIdx,
            legProgress,
            isPortrait,
            config.showLabels,
            dtSec,
            k === 0
          );

          await waitForMapFrame(map, true, k === 0 ? 1800 : 350);
          compositeGlobeVideoFrame(compCtx, map.getCanvas(), width, height, config, stats, snap);

          while (encoder.encodeQueueSize > 8) {
            if (signal?.aborted) throw new Error('Export cancelled.');
            if (encoderError) throw encoderError;
            await sleep(6);
          }

          const vf = new VideoFrame(compCanvas, {
            timestamp: Math.round((k * 1_000_000) / fps),
            duration: frameDurationUs,
          });
          encoder.encode(vf, { keyFrame: k % (fps * 2) === 0 });
          vf.close();

          if (k % reportEvery === 0 || k === totalFrames - 1) {
            const elapsedWallSec = (performance.now() - encodeStartMs) / 1000;
            const doneRatio = (k + 1) / totalFrames;
            const etaSec =
              k >= 6 && elapsedWallSec > 0.3
                ? Math.max(0, Math.round((elapsedWallSec / doneRatio) * (1 - doneRatio)))
                : undefined;
            onProgress?.({
              phase: 'encoding',
              progress: 0.08 + doneRatio * 0.89,
              frameIndex: k + 1,
              totalFrames,
              fps,
              etaSec,
              label: `Frame ${k + 1} / ${totalFrames} | ${fps} fps Full HD${
                etaSec !== undefined ? ` | ~${etaSec}s left` : ''
              }`,
            });
          }
        }

        onProgress?.({
          phase: 'finalizing',
          progress: 0.98,
          frameIndex: totalFrames,
          totalFrames,
          fps,
          label: 'Finalizing MP4 container...',
        });
        await encoder.flush();
        if (encoderError) throw encoderError;
        encoder.close();
        muxer.finalize();

        const masterBlob = new Blob([target.buffer], { type: 'video/mp4' });

        if (needsFfmpegHevcTranscode) {
          onProgress?.({
            phase: 'transcoding',
            progress: 0.96,
            frameIndex: totalFrames,
            totalFrames,
            fps,
            label: `Compressing to HEVC (H.265 ${requestedProfile.label}) via FFmpeg...`,
          });
          try {
            const hevcBlob = await transcodeVideoToMp4(
              masterBlob,
              fps,
              'hevc',
              requestedQuality
            );
            return {
              blob: hevcBlob,
              format: 'mp4',
              codec: 'hevc',
              fps,
              width,
              height,
              sizeBytes: hevcBlob.size,
              encoder: 'ffmpeg-hevc',
            };
          } catch {
            // Keep H.264 master cleanly if server transcode fails
            return {
              blob: masterBlob,
              format: 'mp4',
              codec: 'h264',
              fps,
              width,
              height,
              sizeBytes: masterBlob.size,
              encoder: 'webcodecs-h264',
            };
          }
        }

        const outCodec: VideoCodecChoice = actualMuxCodec === 'hevc' ? 'hevc' : 'h264';
        return {
          blob: masterBlob,
          format: 'mp4',
          codec: outCodec,
          fps,
          width,
          height,
          sizeBytes: masterBlob.size,
          encoder: outCodec === 'hevc' ? 'webcodecs-hevc' : 'webcodecs-h264',
        };
      } catch (err) {
        try {
          if (encoder.state !== 'closed') encoder.close();
        } catch {
          // ignore
        }
        throw err;
      }
    }

    // Fallback path: offscreen native full-HD MediaRecorder -> FFmpeg CRF 15 CFR MP4
    const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mimeType =
      typeof MediaRecorder !== 'undefined'
        ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm'
        : 'video/webm';

    const first = computeVideoSnapshotAt(0, filteredFlights, stats, schedule);
    applyVideoFrameToMap(
      map,
      camRef,
      filteredFlights,
      first.snap,
      first.activeIdx,
      first.legProgress,
      isPortrait,
      config.showLabels,
      1 / fps,
      true
    );
    await waitForMapFrame(map, true, 1800);
    compositeGlobeVideoFrame(compCtx, map.getCanvas(), width, height, config, stats, first.snap);

    const stream = compCanvas.captureStream(fps);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 24_000_000 });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const dur = schedule.totalDurationSec;
    const webmBlob = await new Promise<Blob>((resolve, reject) => {
      let stopped = false;
      const startMs = performance.now();
      let lastMs = startMs;
      let raf = 0;

      const finish = () => {
        if (stopped) return;
        stopped = true;
        window.cancelAnimationFrame(raf);
        stream.getTracks().forEach((t) => t.stop());
      };

      recorder.onerror = () => {
        finish();
        reject(new Error('MediaRecorder failed while recording the HD globe.'));
      };
      recorder.onstop = () => {
        finish();
        resolve(new Blob(chunks, { type: mimeType }));
      };

      recorder.start(250);

      const step = (now: number) => {
        if (stopped) return;
        if (signal?.aborted) {
          finish();
          reject(new Error('Export cancelled.'));
          return;
        }
        const dtSec = Math.max(1 / 120, Math.min(0.1, (now - lastMs) / 1000));
        lastMs = now;
        const tSec = Math.min(dur, (now - startMs) / 1000);
        const { snap, activeIdx, legProgress } = computeVideoSnapshotAt(
          tSec,
          filteredFlights,
          stats,
          schedule
        );
        applyVideoFrameToMap(
          map,
          camRef,
          filteredFlights,
          snap,
          activeIdx,
          legProgress,
          isPortrait,
          config.showLabels,
          dtSec,
          false
        );
        compositeGlobeVideoFrame(compCtx, map.getCanvas(), width, height, config, stats, snap);

        onProgress?.({
          phase: 'encoding',
          progress: 0.08 + clamp(tSec / dur, 0, 1) * 0.85,
          frameIndex: Math.min(totalFrames, Math.round(tSec * fps)),
          totalFrames,
          fps,
          label: `Recording HD ${config.aspectRatio} (${fps} fps fallback)...`,
        });

        if (tSec >= dur) {
          if (recorder.state === 'recording') recorder.stop();
          return;
        }
        raf = window.requestAnimationFrame(step);
      };
      raf = window.requestAnimationFrame(step);
    });

    onProgress?.({
      phase: 'transcoding',
      progress: 0.95,
      frameIndex: totalFrames,
      totalFrames,
      fps,
      label: `Encoding ${requestedCodec.toUpperCase()} ${requestedProfile.label} ${fps} fps MP4 via FFmpeg...`,
    });
    try {
      const mp4 = await transcodeVideoToMp4(webmBlob, fps, requestedCodec, requestedQuality);
      return {
        blob: mp4,
        format: 'mp4',
        codec: requestedCodec,
        fps,
        width,
        height,
        sizeBytes: mp4.size,
        encoder: requestedCodec === 'hevc' ? 'ffmpeg-hevc' : 'mediarecorder',
      };
    } catch {
      return {
        blob: webmBlob,
        format: 'webm-fallback',
        codec: 'h264',
        fps,
        width,
        height,
        sizeBytes: webmBlob.size,
        encoder: 'mediarecorder',
      };
    }
  } finally {
    dispose();
  }
}

/**
 * Captures a true native 1080x1920 or 1920x1080 PNG still frame from a temporary
 * offscreen Retina MapLibre 3D globe after waiting for crisp satellite tiles to load.
 */
export async function captureHdGlobeStillPng(
  config: VideoConfig,
  filteredFlights: FlightRecord[],
  stats: PassportStats,
  elapsedSec: number,
  introSeconds: number,
  outroSeconds: number
): Promise<{ blob: Blob; width: number; height: number }> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const isPortrait = config.aspectRatio === '9:16';
  const schedule = buildPlaybackSchedule(
    filteredFlights,
    config.secondsPerFlight,
    introSeconds,
    outroSeconds
  );
  const { snap, activeIdx, legProgress } = computeVideoSnapshotAt(
    elapsedSec,
    filteredFlights,
    stats,
    schedule
  );

  const handle = await createOffscreenExportMap(config);
  const { map, width, height, dispose } = handle;
  const camRef: { current: CameraState } = {
    current: { lon: 77, lat: 22, zoom: isPortrait ? 1.8 : 2.3, pitch: 8 },
  };

  try {
    applyVideoFrameToMap(
      map,
      camRef,
      filteredFlights,
      snap,
      activeIdx,
      legProgress,
      isPortrait,
      config.showLabels,
      1 / 60,
      true
    );
    await waitForMapFrame(map, true, 2500);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not create canvas context for HD still.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    compositeGlobeVideoFrame(ctx, map.getCanvas(), width, height, config, stats, snap);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Could not encode HD still PNG.'));
      }, 'image/png');
    });

    return { blob, width, height };
  } finally {
    dispose();
  }
}
