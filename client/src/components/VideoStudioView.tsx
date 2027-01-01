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
  X,
} from '@phosphor-icons/react';
import { GLOBE_STYLE_OPTIONS, getMapStyleSpec } from '../globe/globeStyles';
import { drawVideoHudOverlay } from '../video/globeVideoCompositor';
import {
  applyVideoFrameToMap,
  attachVideoGlobeLayers,
  captureHdGlobeStillPng,
  computeVideoSnapshotAt,
  estimateVideoSizeMb,
  exportHdGlobeVideo,
  getVideoExportProfile,
  type CameraState,
} from '../video/hdGlobeExporter';
import { DEFAULT_BASE_PACE_SECONDS, buildPlaybackSchedule } from '@shared/pacing';
import { computePassportStats } from '@shared/stats';
import type {
  AppSettings,
  FlightRecord,
  GlobeMapStyle,
  OAuthStatus,
  VideoCodecChoice,
  VideoConfig,
  VideoQualityPreset,
} from '@shared/types';

const INTRO_SECONDS = 1.6;
const OUTRO_SECONDS = 3.0;

interface VideoStudioViewProps {
  flights: FlightRecord[];
  settings: AppSettings;
  allYears: number[];
  oauthStatus: OAuthStatus;
  darkMode: boolean;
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
    fps: 60,
    quality: 'standard',
    codec: 'h264',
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
  const camRef = useRef<CameraState>({
    lon: 20,
    lat: 26,
    zoom: 1.5,
    pitch: 12,
  });
  const lastPreviewMsRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);
  const [styleReadyVersion, setStyleReadyVersion] = useState(0);

  const [elapsed, setElapsed] = useState<number>(Math.min(4.2, totalDuration * 0.15));
  const [playing, setPlaying] = useState(false);

  const [exportState, setExportState] = useState<{
    active: boolean;
    phase: 'idle' | 'warming' | 'encoding' | 'transcoding' | 'finalizing' | 'done' | 'error';
    progress: number;
    label: string;
  }>({ active: false, phase: 'idle', progress: 0, label: '' });

  const configRef = useRef(config);
  configRef.current = config;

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
      attachVideoGlobeLayers(map, configRef.current.theme);
      setStyleReadyVersion((v) => v + 1);
    });

    mapRef.current = map;
    return () => {
      abortRef.current?.abort();
      map.remove();
      mapRef.current = null;
    };
  }, []);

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

  // Sync live preview globe + crisp DPR HUD overlay
  const syncPreviewToTime = useCallback(
    (tSec: number, instantCam: boolean, dtSec: number) => {
      const { snap, activeIdx, legProgress } = computeVideoSnapshotAt(
        tSec,
        filteredFlights,
        stats,
        schedule
      );

      const map = mapRef.current;
      if (map) {
        applyVideoFrameToMap(
          map,
          camRef,
          filteredFlights,
          snap,
          activeIdx,
          legProgress,
          config.aspectRatio === '9:16',
          config.showLabels,
          dtSec,
          instantCam
        );
      }

      const hudCanvas = hudCanvasRef.current;
      if (hudCanvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cssW = config.aspectRatio === '9:16' ? 304 : 780;
        const cssH = config.aspectRatio === '9:16' ? 540 : 439;
        const w = Math.round(cssW * dpr);
        const h = Math.round(cssH * dpr);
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
        }
      }
    },
    [config, filteredFlights, schedule, stats]
  );

  // Clamp elapsed when switching timeframe filter
  useEffect(() => {
    setElapsed((prev) => Math.min(prev, totalDuration));
  }, [totalDuration]);

  // Render preview on state updates
  useEffect(() => {
    const now = performance.now();
    const dtSec = lastPreviewMsRef.current
      ? Math.max(1 / 240, Math.min(0.1, (now - lastPreviewMsRef.current) / 1000))
      : 1 / 60;
    lastPreviewMsRef.current = now;
    syncPreviewToTime(elapsed, !playing, dtSec);
  }, [elapsed, playing, styleReadyVersion, syncPreviewToTime]);

  // Playback loop (smooth native rAF)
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

  function handleCancelExport() {
    abortRef.current?.abort();
  }

  async function runHdExport(targetCfg: VideoConfig, prefix = '') {
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await exportHdGlobeVideo({
        config: targetCfg,
        filteredFlights,
        stats,
        introSeconds: INTRO_SECONDS,
        outroSeconds: OUTRO_SECONDS,
        ffmpegAvailable: oauthStatus.ffmpegAvailable,
        signal: controller.signal,
        onProgress: (p) => {
          setExportState({
            active: true,
            phase: p.phase,
            progress: p.progress,
            label: `${prefix}${p.label}`,
          });
        },
      });

      const qual = targetCfg.quality ?? 'standard';
      const slug = `${(targetCfg.title || 'flight-passport')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}-3d-${targetCfg.aspectRatio.replace(':', 'x')}-${
        result.fps
      }fps-${result.codec}-${qual}`;
      const ext = result.format === 'mp4' ? 'mp4' : 'webm';
      triggerDownload(result.blob, `${slug}.${ext}`);
      return result;
    } finally {
      abortRef.current = null;
    }
  }

  async function handleExportSingle() {
    if (filteredFlights.length === 0 || exportState.active) return;
    setPlaying(false);
    const fps = config.fps === 30 ? 30 : 60;
    const quality: VideoQualityPreset = config.quality ?? 'standard';
    const codec: VideoCodecChoice = config.codec ?? 'h264';
    try {
      const res = await runHdExport({ ...config, fps, quality, codec });
      const sizeMb = (res.sizeBytes / 1_000_000).toFixed(1);
      const codecLabel = res.codec === 'hevc' ? 'HEVC H.265' : 'H.264';
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label:
          res.format === 'mp4'
            ? `Saved ${res.width}×${res.height} | ${res.fps} fps | ${codecLabel} | ${sizeMb} MB MP4.`
            : `Saved ${res.width}×${res.height} | ${res.fps} fps | ${sizeMb} MB WebM.`,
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
    const fps = config.fps === 30 ? 30 : 60;
    const quality: VideoQualityPreset = config.quality ?? 'standard';
    const codec: VideoCodecChoice = config.codec ?? 'h264';
    try {
      await runHdExport({ ...config, fps, quality, codec, aspectRatio: '9:16' }, '[1/2] ');
      await runHdExport({ ...config, fps, quality, codec, aspectRatio: '16:9' }, '[2/2] ');
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label: `Exported both 9:16 and 16:9 (${fps} fps | ${codec.toUpperCase()} | ${quality}) videos.`,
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
    if (exportState.active) return;
    setPlaying(false);
    setExportState({
      active: true,
      phase: 'warming',
      progress: 0.4,
      label: `Rendering native ${
        config.aspectRatio === '9:16' ? '1080×1920' : '1920×1080'
      } still PNG...`,
    });
    try {
      const { blob, width, height } = await captureHdGlobeStillPng(
        config,
        filteredFlights,
        stats,
        elapsed,
        INTRO_SECONDS,
        OUTRO_SECONDS
      );
      const slug = `${(config.title || 'flight-passport')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}-still-${config.aspectRatio.replace(':', 'x')}`;
      triggerDownload(blob, `${slug}.png`);
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label: `Saved native ${width}×${height} 3D globe still PNG.`,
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

  const targetFps: 30 | 60 = config.fps === 30 ? 30 : 60;
  const targetQuality: VideoQualityPreset = config.quality ?? 'standard';
  const targetCodec: VideoCodecChoice = config.codec ?? 'h264';
  const activeProfile = getVideoExportProfile(targetFps, targetQuality, targetCodec);
  const estMb = estimateVideoSizeMb(totalDuration, targetFps, targetQuality, targetCodec);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="font-display text-[2.4rem] leading-[1.05] text-[var(--ink)] sm:text-[3rem]">
          3D Globe Video Studio
        </h1>
        <p className="mt-1 text-[15px] text-[var(--ink-secondary)]">
          Frame-by-frame Full HD satellite &amp; atlas 3D globe exports rendered natively at 1080p
          with zero upscaling or dropped frames.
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
              {targetFps} fps | ~{Math.round(totalDuration)}s | {filteredFlights.length} flights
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
              step={0.02}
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

            <div>
              <label className="mb-2 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Frame Rate
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, fps: 60 }))}
                  className={targetFps === 60 ? 'btn-primary !text-[13px]' : 'btn-secondary !text-[13px]'}
                >
                  60 fps Smooth
                </button>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, fps: 30 }))}
                  className={targetFps === 30 ? 'btn-primary !text-[13px]' : 'btn-secondary !text-[13px]'}
                >
                  30 fps Fast
                </button>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Video Codec
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, codec: 'h264' }))}
                  className={targetCodec === 'h264' ? 'btn-primary !text-[13px]' : 'btn-secondary !text-[13px]'}
                >
                  H.264 (Universal)
                </button>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, codec: 'hevc' }))}
                  className={targetCodec === 'hevc' ? 'btn-primary !text-[13px]' : 'btn-secondary !text-[13px]'}
                >
                  HEVC (Smaller)
                </button>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-baseline justify-between gap-2 text-[13px]">
                <label className="font-medium text-[var(--ink-secondary)]">
                  Quality / File Size
                </label>
                <span className="font-mono-data text-[11px] text-[var(--ink-muted)]">
                  {activeProfile.mbpsLabel} | ~{estMb < 10 ? estMb.toFixed(1) : Math.round(estMb)} MB est.
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['compact', 'standard', 'archival'] as VideoQualityPreset[]).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, quality: q }))}
                    className={
                      targetQuality === q
                        ? 'btn-primary !px-2 !text-[12.5px] capitalize'
                        : 'btn-secondary !px-2 !text-[12.5px] capitalize'
                    }
                  >
                    {q}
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
                ? 'Rendering Full HD...'
                : `Export 3D ${oauthStatus.ffmpegAvailable || typeof VideoEncoder !== 'undefined' ? 'MP4' : 'WebM'} (${targetCodec.toUpperCase()} | ${activeProfile.label})`}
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
              <div className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-3">
                <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--ink-secondary)]">
                  <span className="truncate font-mono-data">{exportState.label}</span>
                  <button
                    type="button"
                    onClick={handleCancelExport}
                    className="shrink-0 rounded border border-[var(--border-strong)] p-1 text-[var(--ink-muted)] hover:text-[var(--accent)]"
                    aria-label="Cancel export"
                    title="Cancel export"
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--border)]">
                  <div
                    className="h-full bg-[var(--accent)] transition-all duration-150"
                    style={{ width: `${Math.round(exportState.progress * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {exportState.phase === 'done' && (
              <div className="flex items-center gap-2 rounded-md border border-[var(--ok-ink)]/30 bg-[var(--ok-bg)] px-3 py-2 text-[13px] text-[var(--ok-ink)]">
                <CheckCircle size={16} weight="fill" />
                <span>{exportState.label}</span>
              </div>
            )}

            {exportState.phase === 'error' && (
              <div className="flex items-center gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-[13px] text-[var(--accent)]">
                <WarningCircle size={16} weight="fill" />
                <span>{exportState.label}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
