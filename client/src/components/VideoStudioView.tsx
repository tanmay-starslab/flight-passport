import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  CheckCircle,
  DeviceMobile,
  FilmStrip,
  Monitor,
  Pause,
  Play,
  Sparkle,
  WarningCircle,
} from '@phosphor-icons/react';
import { transcodeVideoToMp4 } from '../api';
import {
  getTotalDurationSeconds,
  recordVideoBlob,
  renderVideoFrame,
} from '../video/flightVideoRenderer';
import { computePassportStats } from '@shared/stats';
import type { AppSettings, FlightRecord, OAuthStatus, VideoConfig } from '@shared/types';

interface VideoStudioViewProps {
  flights: FlightRecord[];
  settings: AppSettings;
  allYears: number[];
  oauthStatus: OAuthStatus;
  blacklight: boolean;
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
  blacklight,
}: VideoStudioViewProps) {
  const defaultTitle = (settings.passengerNames[0] || 'TRAVELER').toUpperCase();

  const [config, setConfig] = useState<VideoConfig>({
    aspectRatio: '9:16',
    theme: blacklight ? 'blacklight' : 'midnight',
    title: defaultTitle,
    subtitle: 'MAY 2022 – PRESENT',
    yearFilter: 'all',
    secondsPerFlight: 1.4,
    unitMode: settings.unitPreference || 'both',
    showLabels: true,
    showAirlines: true,
  });

  // Sync default title if settings load after initial mount
  useEffect(() => {
    setConfig((prev) => {
      if (prev.title === 'TRAVELER' && settings.passengerNames[0]) {
        return { ...prev, title: settings.passengerNames[0].toUpperCase() };
      }
      return prev;
    });
  }, [settings.passengerNames]);

  const filteredFlights = useMemo(() => {
    return [...flights]
      .filter((f) => {
        if (f.status === 'cancelled') return false;
        if (config.yearFilter !== 'all') {
          const yr = Number(f.date.slice(0, 4));
          if (yr !== config.yearFilter) return false;
        }
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [flights, config.yearFilter]);

  const stats = useMemo(
    () => computePassportStats(filteredFlights, config.yearFilter),
    [filteredFlights, config.yearFilter]
  );

  const totalDuration = useMemo(
    () => getTotalDurationSeconds(config, filteredFlights.length),
    [config, filteredFlights.length]
  );

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const [elapsed, setElapsed] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);

  const [exportState, setExportState] = useState<{
    active: boolean;
    phase: 'idle' | 'rendering' | 'transcoding' | 'done' | 'error';
    progress: number;
    label: string;
    notice?: string;
  }>({ active: false, phase: 'idle', progress: 0, label: '' });

  // Reset playback when timeline config changes
  useEffect(() => {
    setElapsed((prev) => Math.min(prev, totalDuration));
  }, [totalDuration]);

  // Preview playback loop
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setElapsed((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          setPlaying(false);
          return totalDuration;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, totalDuration]);

  // Render preview frame onto canvas
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const previewW = config.aspectRatio === '9:16' ? 540 : 960;
    const previewH = config.aspectRatio === '9:16' ? 960 : 540;
    if (canvas.width !== previewW) canvas.width = previewW;
    if (canvas.height !== previewH) canvas.height = previewH;

    renderVideoFrame(ctx, previewW, previewH, elapsed, config, filteredFlights, stats);
  }, [elapsed, config, filteredFlights, stats]);

  function handlePlayPause() {
    if (playing) {
      setPlaying(false);
    } else {
      if (elapsed >= totalDuration - 0.05) {
        setElapsed(0);
      }
      setPlaying(true);
    }
  }

  function handleRestart() {
    setElapsed(0);
    setPlaying(true);
  }

  async function runSingleExport(targetConfig: VideoConfig, labelPrefix = '') {
    setExportState({
      active: true,
      phase: 'rendering',
      progress: 0,
      label: `${labelPrefix}Rendering ${targetConfig.aspectRatio} frames (30fps)...`,
    });

    const { blob, extension } = await recordVideoBlob(
      targetConfig,
      filteredFlights,
      stats,
      (p) => {
        setExportState((prev) => ({
          ...prev,
          phase: 'rendering',
          progress: p,
          label: `${labelPrefix}Rendering ${targetConfig.aspectRatio} frames (${Math.round(p * 100)}%)...`,
        }));
      }
    );

    const slug = `${(targetConfig.title || 'flight-passport')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}-${targetConfig.aspectRatio === '9:16' ? '9x16' : '16x9'}`;

    if (oauthStatus.ffmpegAvailable) {
      setExportState({
        active: true,
        phase: 'transcoding',
        progress: 0.96,
        label: `${labelPrefix}Encoding H.264 MP4 via FFmpeg...`,
      });
      try {
        const mp4Blob = await transcodeVideoToMp4(blob);
        triggerDownload(mp4Blob, `${slug}.mp4`);
        return { format: 'mp4' as const };
      } catch (err) {
        triggerDownload(blob, `${slug}.${extension}`);
        return {
          format: 'webm' as const,
          fallbackReason:
            err instanceof Error ? err.message : 'FFmpeg transcoding failed; saved WebM instead.',
        };
      }
    } else {
      triggerDownload(blob, `${slug}.${extension}`);
      return { format: 'webm' as const };
    }
  }

  async function handleExportSingle() {
    if (exportState.active || filteredFlights.length === 0) return;
    setPlaying(false);
    try {
      const res = await runSingleExport(config);
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label:
          res.format === 'mp4'
            ? 'MP4 downloaded successfully!'
            : 'WebM video downloaded successfully!',
        notice: res.fallbackReason,
      });
    } catch (err) {
      setExportState({
        active: false,
        phase: 'error',
        progress: 0,
        label: err instanceof Error ? err.message : 'Video export failed.',
      });
    }
  }

  async function handleExportBoth() {
    if (exportState.active || filteredFlights.length === 0) return;
    setPlaying(false);
    try {
      const r1 = await runSingleExport({ ...config, aspectRatio: '9:16' }, '[1/2] ');
      const r2 = await runSingleExport({ ...config, aspectRatio: '16:9' }, '[2/2] ');
      const note = r1.fallbackReason || r2.fallbackReason;
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label: `Downloaded both 9:16 & 16:9 (${r1.format.toUpperCase()})!`,
        notice: note,
      });
    } catch (err) {
      setExportState({
        active: false,
        phase: 'error',
        progress: 0,
        label: err instanceof Error ? err.message : 'Dual export failed.',
      });
    }
  }

  const scrubPct = totalDuration > 0 ? (elapsed / totalDuration) * 100 : 0;

  return (
    <div className="mx-auto max-w-7xl px-4 pb-16 pt-4 sm:px-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left/Main Stage: Live Canvas Preview */}
        <div className="lg:col-span-7 xl:col-span-8">
          <div className="bezel-outer h-full">
            <div className="bezel-inner flex h-full flex-col justify-between p-4 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono-telemetry text-[11px] font-semibold uppercase tracking-[0.18em] text-[#38BDF8]">
                    Deterministic 2D Canvas Studio
                  </span>
                  <h2 className="font-display text-xl font-bold text-white">
                    Live {config.aspectRatio === '9:16' ? '9:16 Reels / Shorts' : '16:9 Cinema'} Preview
                  </h2>
                </div>
                <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 font-mono-telemetry text-xs text-slate-300">
                  <span>{config.aspectRatio === '9:16' ? '1080×1920' : '1920×1080'}</span>
                  <span className="text-slate-600">•</span>
                  <span>30 fps</span>
                  <span className="text-slate-600">•</span>
                  <span className="text-[#F5B041]">~{Math.round(totalDuration)}s</span>
                </div>
              </div>

              {/* Preview Stage */}
              <div className="flex flex-1 items-center justify-center rounded-2xl border border-white/[0.06] bg-[#04060A] p-4 sm:p-6">
                {config.aspectRatio === '9:16' ? (
                  <div className="relative aspect-[9/16] w-full max-w-[310px] overflow-hidden rounded-[2rem] border-[5px] border-white/15 bg-black shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
                    <canvas ref={previewCanvasRef} className="h-full w-full object-contain" />
                  </div>
                ) : (
                  <div className="relative aspect-[16/9] w-full overflow-hidden rounded-2xl border border-white/15 bg-black shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
                    <canvas ref={previewCanvasRef} className="h-full w-full object-contain" />
                  </div>
                )}
              </div>

              {/* Transport & Scrub Bar */}
              <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 sm:flex-row sm:items-center">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePlayPause}
                    disabled={filteredFlights.length === 0}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F5B041] text-[#06090F] transition hover:brightness-110 disabled:opacity-40"
                    title={playing ? 'Pause preview' : 'Play preview'}
                  >
                    {playing ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
                  </button>
                  <button
                    type="button"
                    onClick={handleRestart}
                    disabled={filteredFlights.length === 0}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-300 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
                    title="Restart preview"
                  >
                    <ArrowCounterClockwise size={16} weight="light" />
                  </button>
                </div>

                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, totalDuration)}
                  step={0.05}
                  value={elapsed}
                  style={{ '--slider-pct': `${scrubPct}%` } as React.CSSProperties}
                  onChange={(e) => {
                    setPlaying(false);
                    setElapsed(Number(e.target.value));
                  }}
                  className="aviation-slider flex-1"
                  aria-label="Video preview timeline"
                />

                <div className="shrink-0 font-mono-telemetry text-xs text-slate-300">
                  {elapsed.toFixed(1)}s / {totalDuration.toFixed(1)}s
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Controls Panel */}
        <div className="lg:col-span-5 xl:col-span-4">
          <div className="bezel-outer">
            <div className="bezel-inner space-y-5 p-6">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
                <div className="flex items-center gap-2.5">
                  <FilmStrip size={20} weight="light" className="text-[#F5B041]" />
                  <h2 className="font-display text-lg font-bold text-white">Studio Controls</h2>
                </div>
                <span className="font-mono-telemetry text-xs text-slate-400">
                  {filteredFlights.length} flights
                </span>
              </div>

              {/* Aspect Ratio Selector */}
              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Format
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, aspectRatio: '9:16' }))}
                    className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                      config.aspectRatio === '9:16'
                        ? 'border-[#F5B041] bg-[#F5B041]/15 text-[#F5B041]'
                        : 'border-white/10 bg-white/[0.02] text-slate-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    <DeviceMobile size={16} weight="light" />
                    9:16 (1080×1920)
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, aspectRatio: '16:9' }))}
                    className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                      config.aspectRatio === '16:9'
                        ? 'border-[#F5B041] bg-[#F5B041]/15 text-[#F5B041]'
                        : 'border-white/10 bg-white/[0.02] text-slate-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    <Monitor size={16} weight="light" />
                    16:9 (1920×1080)
                  </button>
                </div>
              </div>

              {/* Theme Picker */}
              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Visual Theme
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'midnight', label: 'Midnight', dot: '#F5B041' },
                      { id: 'blacklight', label: 'UV Blacklight', dot: '#22D3EE' },
                      { id: 'paper', label: 'Paper', dot: '#D9483B' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setConfig((c) => ({ ...c, theme: t.id }))}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition ${
                        config.theme === t.id
                          ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-white'
                          : 'border-white/10 bg-white/[0.02] text-slate-300 hover:bg-white/[0.05]'
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: t.dot }}
                      />
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Timeframe + Unit Mode */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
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
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  >
                    <option value="all">All Time</option>
                    {allYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Unit Mode
                  </label>
                  <select
                    value={config.unitMode}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        unitMode: e.target.value as VideoConfig['unitMode'],
                      }))
                    }
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  >
                    <option value="both">KM + Miles</option>
                    <option value="km">KM Primary</option>
                    <option value="miles">Miles Primary</option>
                  </select>
                </div>
              </div>

              {/* Pacing Slider */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Pacing Per Flight
                  </label>
                  <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 font-mono-telemetry text-[11px] text-[#F5B041]">
                    {config.secondsPerFlight.toFixed(1)}s · ~{Math.round(totalDuration)}s video
                  </span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={3.0}
                  step={0.1}
                  value={config.secondsPerFlight}
                  style={
                    {
                      '--slider-pct': `${((config.secondsPerFlight - 0.8) / 2.2) * 100}%`,
                    } as React.CSSProperties
                  }
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, secondsPerFlight: Number(e.target.value) }))
                  }
                  className="aviation-slider w-full"
                />
              </div>

              {/* Title & Subtitle */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Title
                  </label>
                  <input
                    type="text"
                    value={config.title}
                    onChange={(e) => setConfig((c) => ({ ...c, title: e.target.value }))}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Subtitle
                  </label>
                  <input
                    type="text"
                    value={config.subtitle}
                    onChange={(e) => setConfig((c) => ({ ...c, subtitle: e.target.value }))}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
              </div>

              {/* Toggle Checkboxes */}
              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={config.showLabels}
                    onChange={(e) => setConfig((c) => ({ ...c, showLabels: e.target.checked }))}
                    className="h-4 w-4 rounded border-white/20 bg-[#06090F] accent-[#F5B041]"
                  />
                  Show airport labels
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={config.showAirlines}
                    onChange={(e) => setConfig((c) => ({ ...c, showAirlines: e.target.checked }))}
                    className="h-4 w-4 rounded border-white/20 bg-[#06090F] accent-[#38BDF8]"
                  />
                  Show airline &amp; flight #
                </label>
              </div>

              {/* Export Progress / Status */}
              {exportState.phase !== 'idle' && (
                <div
                  className={`rounded-2xl border p-3.5 text-xs ${
                    exportState.phase === 'error'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                      : exportState.phase === 'done'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                      : 'border-[#38BDF8]/30 bg-[#38BDF8]/10 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-medium">
                    <span className="flex items-center gap-2">
                      {exportState.phase === 'done' && <CheckCircle size={16} weight="fill" />}
                      {exportState.phase === 'error' && <WarningCircle size={16} weight="fill" />}
                      {exportState.label}
                    </span>
                    {exportState.active && (
                      <span className="font-mono-telemetry">
                        {Math.round(exportState.progress * 100)}%
                      </span>
                    )}
                  </div>
                  {exportState.active && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#F5B041] to-[#38BDF8] transition-all duration-150"
                        style={{ width: `${Math.round(exportState.progress * 100)}%` }}
                      />
                    </div>
                  )}
                  {exportState.notice && (
                    <p className="mt-1.5 text-[11px] text-amber-200/90">{exportState.notice}</p>
                  )}
                </div>
              )}

              {/* Export Buttons */}
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleExportSingle}
                  disabled={exportState.active || filteredFlights.length === 0}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#F5B041] px-5 py-3 text-xs font-bold text-[#06090F] shadow-lg transition hover:brightness-110 disabled:opacity-45"
                >
                  <Sparkle size={16} weight="fill" />
                  {oauthStatus.ffmpegAvailable ? 'Export MP4 Video' : 'Export WebM Video'}
                </button>

                <button
                  type="button"
                  onClick={handleExportBoth}
                  disabled={exportState.active || filteredFlights.length === 0}
                  className="flex w-full items-center justify-center gap-2 rounded-full border border-white/12 bg-white/[0.04] px-5 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.08] disabled:opacity-45"
                >
                  Export Both (9:16 + 16:9)
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
