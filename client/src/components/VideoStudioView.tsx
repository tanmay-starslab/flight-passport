import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import {
  ArrowCounterClockwise,
  Camera,
  CheckCircle,
  DeviceMobile,
  DownloadSimple,
  Monitor,
  Pause,
  Play,
  WarningCircle,
} from '@phosphor-icons/react';
import { transcodeVideoToMp4 } from '../api';
import {
  GLOBE_STYLE_OPTIONS,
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
  drawVideoHudOverlay,
  type HudSnapshot,
} from '../video/globeVideoCompositor';
import { getAirport } from '@shared/airports';
import {
  DEFAULT_BASE_PACE_SECONDS,
  buildPlaybackSchedule,
  locateTimeInSchedule,
} from '@shared/pacing';
import { computePassportStats } from '@shared/stats';
import type { AppSettings, FlightRecord, GlobeMapStyle, OAuthStatus, VideoConfig } from '@shared/types';

const INTRO_SECONDS = 1.6;
const OUTRO_SECONDS = 3.0;

interface VideoStudioViewProps {
  flights: FlightRecord[];
  settings: AppSettings;
  allYears: number[];
  oauthStatus: OAuthStatus;
  darkMode: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

function emptyFC(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function VideoStudioView({
  flights,
  settings,
  allYears,
  oauthStatus,
}: VideoStudioViewProps) {
  const defaultTitle = settings.passengerNames[0] || 'Flight Passport';

  const [config, setConfig] = useState<VideoConfig>({
    aspectRatio: '9:16',
    theme: 'satellite',
    title: defaultTitle,
    subtitle: 'May 2022 – Present',
    yearFilter: 'all',
    secondsPerFlight: DEFAULT_BASE_PACE_SECONDS,
    unitMode: settings.unitPreference || 'both',
    showLabels: true,
    showAirlines: true,
  });

  const filteredFlights = useMemo(
    () =>
      [...flights]
        .filter((f) => {
          if (f.status === 'cancelled') return false;
          if (config.yearFilter !== 'all') {
            return Number(f.date.slice(0, 4)) === config.yearFilter;
          }
          return true;
        })
        .sort((a, b) => a.date.localeCompare(b.date)),
    [flights, config.yearFilter]
  );

  const stats = useMemo(
    () => computePassportStats(filteredFlights, config.yearFilter),
    [filteredFlights, config.yearFilter]
  );

  const schedule = useMemo(
    () =>
      buildPlaybackSchedule(
        filteredFlights,
        config.secondsPerFlight,
        INTRO_SECONDS,
        OUTRO_SECONDS
      ),
    [filteredFlights, config.secondsPerFlight]
  );

  const totalDuration = schedule.totalDurationSec;

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<{ lon: number; lat: number; zoom: number; pitch: number }>({
    lon: 20,
    lat: 26,
    zoom: 1.5,
    pitch: 12,
  });
  const [styleReadyVersion, setStyleReadyVersion] = useState(0);

  const [elapsed, setElapsed] = useState<number>(Math.min(4.2, totalDuration * 0.15));
  const [playing, setPlaying] = useState(false);

  const [exportState, setExportState] = useState<{
    active: boolean;
    phase: 'idle' | 'rendering' | 'transcoding' | 'done' | 'error';
    progress: number;
    label: string;
  }>({ active: false, phase: 'idle', progress: 0, label: '' });

  const configRef = useRef(config);
  configRef.current = config;

  const attachLayers = useCallback((map: maplibregl.Map, styleId: GlobeMapStyle) => {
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
      // guard
    }

    if (!map.hasImage('plane-icon')) {
      map.addImage('plane-icon', createAirplaneIconData(colors.activeInner), { pixelRatio: 2 });
    }

    if (!map.getSource('vs-completed')) {
      map.addSource('vs-completed', { type: 'geojson', data: emptyFC() });
      map.addLayer({
        id: 'vs-completed-layer',
        type: 'line',
        source: 'vs-completed',
        layout: { 'line-cap': 'round' },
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
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': colors.activeOuter,
          'line-width': 6.0,
          'line-opacity': 0.9,
        },
      });
      map.addLayer({
        id: 'vs-active-core',
        type: 'line',
        source: 'vs-active',
        layout: { 'line-cap': 'round' },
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
          'circle-radius': ['case', ['get', 'isActive'], 6.5, 4],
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
          'text-size': 11,
          'text-offset': [0, -1.2],
          'text-anchor': 'bottom',
          'text-optional': true,
        },
        paint: {
          'text-color': colors.labelText,
          'text-halo-color': colors.labelHalo,
          'text-halo-width': 1.6,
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
          'icon-size': 0.78,
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }

    setStyleReadyVersion((v) => v + 1);
  }, []);

  // Init MapLibre 3D Globe inside Video Studio preview frame
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: getMapStyleSpec(configRef.current.theme),
      center: [22, 26],
      zoom: 1.5,
      pitch: 14,
      interactive: false,
      antialias: true,
      fadeDuration: 0,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    } as maplibregl.MapOptions);

    map.on('style.load', () => {
      attachLayers(map, configRef.current.theme);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [attachLayers]);

  // Swap basemap when theme changes
  const prevThemeRef = useRef<GlobeMapStyle>(config.theme);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || prevThemeRef.current === config.theme) return;
    prevThemeRef.current = config.theme;
    map.setStyle(getMapStyleSpec(config.theme));
  }, [config.theme]);

  // Resize MapLibre when switching 9:16 <-> 16:9
  useEffect(() => {
    const timer = window.setTimeout(() => {
      mapRef.current?.resize();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [config.aspectRatio]);

  // Compute deterministic distance-scaled snapshot at any timestamp
  const computeSnapshotAt = useCallback(
    (tSec: number, targetCfg: VideoConfig): { snap: HudSnapshot; activeIdx: number; legProgress: number } => {
      const targetSchedule =
        targetCfg.secondsPerFlight === config.secondsPerFlight
          ? schedule
          : buildPlaybackSchedule(
              filteredFlights,
              targetCfg.secondsPerFlight,
              INTRO_SECONDS,
              OUTRO_SECONDS
            );
      const clampedT = clamp(tSec, 0, targetSchedule.totalDurationSec);
      const pos = locateTimeInSchedule(targetSchedule, clampedT);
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
            (clampedT - (targetSchedule.introSeconds + targetSchedule.flightWindowSec)) / 0.7,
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
        legProgress = pos.legProgress;
        activeFlight = filteredFlights[activeIdx];
        const prev = activeIdx > 0 ? stats.timeline[activeIdx - 1] : undefined;
        const curr = stats.timeline[activeIdx];
        const u = easeOutCubic(legProgress);
        if (curr) {
          km = (prev?.cumulativeKm ?? 0) + (curr.cumulativeKm - (prev?.cumulativeKm ?? 0)) * u;
          miles = (prev?.cumulativeMiles ?? 0) + (curr.cumulativeMiles - (prev?.cumulativeMiles ?? 0)) * u;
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
          totalDurSec: targetSchedule.totalDurationSec,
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
    },
    [config.secondsPerFlight, filteredFlights, schedule, stats]
  );

  // Sync MapLibre 3D globe + HUD overlay for a given timestamp
  const syncFrameToTime = useCallback(
    (tSec: number, targetCfg: VideoConfig, instantCam = false): HudSnapshot => {
      const { snap, activeIdx, legProgress } = computeSnapshotAt(tSec, targetCfg);
      const map = mapRef.current;

      if (map) {
        const completedSrc = map.getSource('vs-completed') as maplibregl.GeoJSONSource | undefined;
        const activeSrc = map.getSource('vs-active') as maplibregl.GeoJSONSource | undefined;
        const airportsSrc = map.getSource('vs-airports') as maplibregl.GeoJSONSource | undefined;
        const planeSrc = map.getSource('vs-plane') as maplibregl.GeoJSONSource | undefined;

        if (completedSrc && activeSrc && airportsSrc && planeSrc) {
          const isPortrait = targetCfg.aspectRatio === '9:16';
          const completedEnd = snap.isIntro ? -1 : snap.isOutro ? filteredFlights.length - 1 : activeIdx - 1;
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
              geometry: buildGeodesicGeometry([a.lon, a.lat], [b.lon, b.lat], 52),
            });
          }
          completedSrc.setData({ type: 'FeatureCollection', features: completedFeats });

          if (!snap.isIntro && !snap.isOutro && snap.activeFlight) {
            const a = getAirport(snap.activeFlight.origin);
            const b = getAirport(snap.activeFlight.destination);
            if (a && b) {
              seen.add(a.iata);
              seen.add(b.iata);
              const partial = buildPartialGeodesic([a.lon, a.lat], [b.lon, b.lat], legProgress, 64);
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
              const d = instantCam ? 1 : 0.16;
              camRef.current = {
                lon: lerpLon(camRef.current.lon, target.center[0], d),
                lat: camRef.current.lat + (target.center[1] - camRef.current.lat) * d,
                zoom: camRef.current.zoom + (target.zoom - camRef.current.zoom) * d,
                pitch: camRef.current.pitch + (target.pitch - camRef.current.pitch) * d,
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
            const d = instantCam ? 1 : 0.08;
            camRef.current = {
              lon: lerpLon(camRef.current.lon, targetLon, d),
              lat: camRef.current.lat + (targetLat - camRef.current.lat) * d,
              zoom: camRef.current.zoom + (targetZoom - camRef.current.zoom) * d,
              pitch: camRef.current.pitch + (8 - camRef.current.pitch) * d,
            };
            map.jumpTo({
              center: [camRef.current.lon, camRef.current.lat],
              zoom: camRef.current.zoom,
              pitch: camRef.current.pitch,
            });
          }

          const apFeats: GeoJSON.Feature[] = [];
          if (targetCfg.showLabels) {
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
      }

      // Draw crisp HUD overlay onto preview canvas
      const hudCanvas = hudCanvasRef.current;
      if (hudCanvas) {
        const w = targetCfg.aspectRatio === '9:16' ? 540 : 960;
        const h = targetCfg.aspectRatio === '9:16' ? 960 : 540;
        if (hudCanvas.width !== w) hudCanvas.width = w;
        if (hudCanvas.height !== h) hudCanvas.height = h;
        const ctx = hudCanvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          drawVideoHudOverlay(
            ctx,
            w,
            h,
            {
              aspectRatio: targetCfg.aspectRatio,
              theme: targetCfg.theme,
              title: targetCfg.title,
              subtitle: targetCfg.subtitle,
              unitMode: targetCfg.unitMode,
              showAirlines: targetCfg.showAirlines,
            },
            stats,
            snap
          );
        }
      }

      return snap;
    },
    [computeSnapshotAt, filteredFlights, stats]
  );

  // Render preview on state updates
  useEffect(() => {
    syncFrameToTime(elapsed, config, !playing);
  }, [elapsed, config, playing, styleReadyVersion, syncFrameToTime]);

  // Playback loop
  useEffect(() => {
    if (!playing || exportState.active) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setElapsed((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          setPlaying(false);
          return totalDuration;
        }
        return next;
      });
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [playing, totalDuration, exportState.active]);

  // Export real 3D Globe video (compositing WebGL globe + HUD every frame!)
  async function runExport(targetCfg: VideoConfig, prefix = '') {
    const map = mapRef.current;
    if (!map) throw new Error('3D globe is still initializing.');

    setConfig((prev) => ({ ...prev, aspectRatio: targetCfg.aspectRatio }));
    await new Promise((r) => window.setTimeout(r, 150));
    map.resize();

    const width = targetCfg.aspectRatio === '9:16' ? 1080 : 1920;
    const height = targetCfg.aspectRatio === '9:16' ? 1920 : 1080;

    const compCanvas = document.createElement('canvas');
    compCanvas.width = width;
    compCanvas.height = height;
    const compCtx = compCanvas.getContext('2d');
    if (!compCtx) throw new Error('Could not create video compositor canvas.');

    const exportSchedule = buildPlaybackSchedule(
      filteredFlights,
      targetCfg.secondsPerFlight,
      INTRO_SECONDS,
      OUTRO_SECONDS
    );
    const dur = exportSchedule.totalDurationSec;
    const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mimeType =
      typeof MediaRecorder !== 'undefined'
        ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm'
        : 'video/webm';

    setExportState({
      active: true,
      phase: 'rendering',
      progress: 0,
      label: `${prefix}Recording 3D ${targetCfg.aspectRatio} globe...`,
    });

    const firstSnap = syncFrameToTime(0, targetCfg, true);
    compositeGlobeVideoFrame(
      compCtx,
      map.getCanvas(),
      width,
      height,
      targetCfg,
      stats,
      firstSnap
    );

    const stream = compCanvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 10_000_000 });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const blob = await new Promise<Blob>((resolve, reject) => {
      let stopped = false;
      const startMs = performance.now();
      let raf = 0;

      const finish = () => {
        if (stopped) return;
        stopped = true;
        window.cancelAnimationFrame(raf);
        stream.getTracks().forEach((t) => t.stop());
      };

      recorder.onerror = () => {
        finish();
        reject(new Error('MediaRecorder failed while recording the 3D globe.'));
      };
      recorder.onstop = () => {
        finish();
        resolve(new Blob(chunks, { type: mimeType }));
      };

      recorder.start(250);

      const step = () => {
        if (stopped) return;
        const tSec = Math.min(dur, (performance.now() - startMs) / 1000);
        const snap = syncFrameToTime(tSec, targetCfg, false);
        compositeGlobeVideoFrame(
          compCtx,
          map.getCanvas(),
          width,
          height,
          targetCfg,
          stats,
          snap
        );
        setExportState((prev) => ({
          ...prev,
          progress: dur > 0 ? clamp(tSec / dur, 0, 0.96) : 0.96,
        }));

        if (tSec >= dur) {
          if (recorder.state === 'recording') recorder.stop();
          return;
        }
        raf = window.requestAnimationFrame(step);
      };
      raf = window.requestAnimationFrame(step);
    });

    const slug = `${(targetCfg.title || 'flight-passport')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}-3d-${targetCfg.aspectRatio.replace(':', 'x')}`;

    if (oauthStatus.ffmpegAvailable) {
      setExportState({
        active: true,
        phase: 'transcoding',
        progress: 0.97,
        label: `${prefix}Encoding MP4 via FFmpeg...`,
      });
      try {
        const mp4 = await transcodeVideoToMp4(blob);
        triggerDownload(mp4, `${slug}.mp4`);
        return 'mp4';
      } catch {
        triggerDownload(blob, `${slug}.webm`);
        return 'webm-fallback';
      }
    }

    triggerDownload(blob, `${slug}.webm`);
    return 'webm';
  }

  async function handleExportSingle() {
    if (filteredFlights.length === 0 || exportState.active) return;
    setPlaying(false);
    try {
      const result = await runExport(config);
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label:
          result === 'mp4'
            ? `Saved 3D ${config.aspectRatio} MP4 video.`
            : `Saved 3D ${config.aspectRatio} WebM video.`,
      });
    } catch (err) {
      setExportState({
        active: false,
        phase: 'error',
        progress: 0,
        label: err instanceof Error ? err.message : 'Export failed.',
      });
    }
  }

  async function handleExportBoth() {
    if (filteredFlights.length === 0 || exportState.active) return;
    setPlaying(false);
    try {
      await runExport({ ...config, aspectRatio: '9:16' }, '[1/2] ');
      await runExport({ ...config, aspectRatio: '16:9' }, '[2/2] ');
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label: 'Exported both 9:16 vertical and 16:9 wide 3D globe videos.',
      });
    } catch (err) {
      setExportState({
        active: false,
        phase: 'error',
        progress: 0,
        label: err instanceof Error ? err.message : 'Batch export failed.',
      });
    }
  }

  async function handleSaveStillFrame() {
    const map = mapRef.current;
    if (!map || exportState.active) return;
    setPlaying(false);
    try {
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready;
      }
      const width = config.aspectRatio === '9:16' ? 1080 : 1920;
      const height = config.aspectRatio === '9:16' ? 1920 : 1080;
      const stillCanvas = document.createElement('canvas');
      stillCanvas.width = width;
      stillCanvas.height = height;
      const ctx = stillCanvas.getContext('2d');
      if (!ctx) throw new Error('Could not create canvas context.');

      const snap = syncFrameToTime(elapsed, config, true);
      compositeGlobeVideoFrame(
        ctx,
        map.getCanvas(),
        width,
        height,
        {
          aspectRatio: config.aspectRatio,
          theme: config.theme,
          title: config.title,
          subtitle: config.subtitle,
          unitMode: config.unitMode,
          showAirlines: config.showAirlines,
        },
        stats,
        snap
      );

      const blob = await new Promise<Blob>((resolve, reject) => {
        stillCanvas.toBlob((b) => {
          if (b) resolve(b);
          else reject(new Error('Could not encode still PNG.'));
        }, 'image/png');
      });

      const slug = `${(config.title || 'flight-passport')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}-still-${config.aspectRatio.replace(':', 'x')}`;
      triggerDownload(blob, `${slug}.png`);
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label: `Saved ${width}×${height} 3D globe still PNG.`,
      });
    } catch (err) {
      setExportState({
        active: false,
        phase: 'error',
        progress: 0,
        label: err instanceof Error ? err.message : 'Still export failed.',
      });
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="font-display text-[2.4rem] leading-[1.05] text-[var(--ink)] sm:text-[3rem]">
          3D Globe Video Studio
        </h1>
        <p className="mt-1 text-[15px] text-[var(--ink-secondary)]">
          Record real satellite &amp; city 3D globe fly-along videos in 9:16 vertical and 16:9 wide MP4 formats.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Live 3D Globe Preview Stage */}
        <div className="editorial-card flex flex-col p-5 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--ink-secondary)]">
            <span className="font-medium text-[var(--ink)]">
              {config.aspectRatio === '9:16'
                ? '9:16 Vertical 3D Globe (1080×1920)'
                : '16:9 Horizontal 3D Globe (1920×1080)'}
            </span>
            <span className="font-mono-data">
              30 fps | ~{Math.round(totalDuration)}s | {filteredFlights.length} flights
            </span>
          </div>

          <div className="flex min-h-[440px] flex-1 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-4">
            <div
              className={`relative overflow-hidden rounded-sm border border-[var(--border-strong)] bg-[#0A0F1A] shadow-sm ${
                config.aspectRatio === '9:16'
                  ? 'aspect-[9/16] h-[540px] w-auto max-w-full'
                  : 'aspect-[16/9] w-full max-w-[780px]'
              }`}
            >
              <div ref={mapContainerRef} className="absolute inset-0 h-full w-full" />
              <canvas
                ref={hudCanvasRef}
                className="pointer-events-none absolute inset-0 h-full w-full"
              />
            </div>
          </div>

          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (elapsed >= totalDuration - 0.05) setElapsed(0);
                setPlaying((p) => !p);
              }}
              className="btn-accent !px-3.5 !py-2"
            >
              {playing ? <Pause size={15} weight="fill" /> : <Play size={15} weight="fill" />}
              <span>{playing ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setElapsed(0);
                setPlaying(true);
              }}
              className="btn-secondary !px-2.5 !py-2"
              aria-label="Restart preview"
            >
              <ArrowCounterClockwise size={16} />
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(1, totalDuration)}
              step={0.05}
              value={elapsed}
              onChange={(e) => {
                setPlaying(false);
                setElapsed(Number(e.target.value));
              }}
              className="atlas-slider min-w-0 flex-1"
              aria-label="Video preview scrubber"
            />
            <span className="shrink-0 font-mono-data text-[13px] text-[var(--ink-secondary)]">
              {elapsed.toFixed(1)}s / {totalDuration.toFixed(1)}s
            </span>
          </div>
        </div>

        {/* Studio Controls */}
        <div className="editorial-card flex flex-col justify-between p-6 lg:col-span-4">
          <div className="space-y-5">
            <h2 className="font-display text-[1.65rem] leading-none text-[var(--ink)]">
              Format &amp; Map Style
            </h2>

            <div>
              <label className="mb-2 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Aspect Ratio
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, aspectRatio: '9:16' }))}
                  className={config.aspectRatio === '9:16' ? 'btn-primary' : 'btn-secondary'}
                >
                  <DeviceMobile size={16} />
                  9:16 Vertical
                </button>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, aspectRatio: '16:9' }))}
                  className={config.aspectRatio === '16:9' ? 'btn-primary' : 'btn-secondary'}
                >
                  <Monitor size={16} />
                  16:9 Wide
                </button>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-[13px] font-medium text-[var(--ink-secondary)]">
                3D Globe Map Style
              </label>
              <div className="grid grid-cols-2 gap-2">
                {GLOBE_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, theme: opt.id }))}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2 text-[13px] font-medium transition-colors ${
                      config.theme === opt.id
                        ? 'border-[var(--ink)] bg-[var(--surface-2)] text-[var(--ink)]'
                        : 'border-[var(--border)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span
                      className="h-3 w-3 shrink-0 rounded-[2px] border border-black/20"
                      style={{ backgroundColor: opt.swatch }}
                    />
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                  Timeframe
                </label>
                <select
                  value={String(config.yearFilter)}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      yearFilter: e.target.value === 'all' ? 'all' : Number(e.target.value),
                    }))
                  }
                  className="editorial-input"
                >
                  <option value="all">All Time</option>
                  {allYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                  Units
                </label>
                <select
                  value={config.unitMode}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      unitMode: e.target.value as VideoConfig['unitMode'],
                    }))
                  }
                  className="editorial-input"
                >
                  <option value="both">KM + Miles</option>
                  <option value="km">KM Only</option>
                  <option value="miles">Miles Only</option>
                </select>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex justify-between text-[13px]">
                <label className="font-medium text-[var(--ink-secondary)]">
                  Base pace (scaled by distance)
                </label>
                <span className="font-mono-data text-[var(--ink)]">
                  {config.secondsPerFlight.toFixed(1)}s
                </span>
              </div>
              <input
                type="range"
                min={0.6}
                max={2.6}
                step={0.1}
                value={config.secondsPerFlight}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, secondsPerFlight: Number(e.target.value) }))
                }
                className="atlas-slider w-full"
              />
              {filteredFlights.length > 0 && (
                <div className="mt-1 font-mono-data text-[11px] text-[var(--ink-muted)]">
                  Leg range: {schedule.minLegSec.toFixed(1)}s (short) –{' '}
                  {schedule.maxLegSec.toFixed(1)}s (long-haul)
                </div>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Title
              </label>
              <input
                type="text"
                value={config.title}
                onChange={(e) => setConfig((c) => ({ ...c, title: e.target.value }))}
                className="editorial-input"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Subtitle
              </label>
              <input
                type="text"
                value={config.subtitle}
                onChange={(e) => setConfig((c) => ({ ...c, subtitle: e.target.value }))}
                className="editorial-input"
              />
            </div>

            <div className="flex flex-col gap-2 text-[14px] text-[var(--ink-secondary)]">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={config.showLabels}
                  onChange={(e) => setConfig((c) => ({ ...c, showLabels: e.target.checked }))}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                Show airport codes
              </label>
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={config.showAirlines}
                  onChange={(e) => setConfig((c) => ({ ...c, showAirlines: e.target.checked }))}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                Show airline &amp; flight number
              </label>
            </div>
          </div>

          <div className="mt-6 space-y-2.5 border-t border-[var(--border)] pt-5">
            <button
              type="button"
              onClick={handleExportSingle}
              disabled={exportState.active || filteredFlights.length === 0}
              className="btn-accent w-full !py-2.5"
            >
              <DownloadSimple size={16} />
              {exportState.active
                ? exportState.label
                : `Export 3D ${oauthStatus.ffmpegAvailable ? 'MP4' : 'WebM'} (${config.aspectRatio})`}
            </button>

            <button
              type="button"
              onClick={handleExportBoth}
              disabled={exportState.active || filteredFlights.length === 0}
              className="btn-secondary w-full !py-2.5"
            >
              Export Both (9:16 + 16:9)
            </button>

            <button
              type="button"
              onClick={handleSaveStillFrame}
              disabled={exportState.active}
              className="btn-primary w-full !py-2.5"
            >
              <Camera size={16} />
              Save Still Frame (PNG)
            </button>

            {exportState.active && (
              <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--surface-2)]">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-150"
                  style={{ width: `${Math.round(exportState.progress * 100)}%` }}
                />
              </div>
            )}

            {exportState.phase === 'done' && (
              <div className="flex items-center gap-2 rounded-md border border-[var(--ok-ink)]/30 bg-[var(--ok-bg)] px-3 py-2 text-[13px] text-[var(--ok-ink)]">
                <CheckCircle size={16} weight="fill" />
                {exportState.label}
              </div>
            )}

            {exportState.phase === 'error' && (
              <div className="flex items-center gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-[13px] text-[var(--accent)]">
                <WarningCircle size={16} weight="fill" />
                {exportState.label}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
