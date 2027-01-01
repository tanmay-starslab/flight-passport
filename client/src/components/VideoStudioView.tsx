import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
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
  darkMode,
}: VideoStudioViewProps) {
  const defaultTitle = settings.passengerNames[0] || 'Flight Passport';

  const [config, setConfig] = useState<VideoConfig>({
    aspectRatio: '9:16',
    theme: darkMode ? 'charcoal' : 'paper',
    title: defaultTitle,
    subtitle: 'May 2022 – Present',
    yearFilter: 'all',
    secondsPerFlight: 1.4,
    unitMode: settings.unitPreference || 'both',
    showLabels: true,
    showAirlines: true,
  });

  const filteredFlights = useMemo(() => {
    return [...flights]
      .filter((f) => {
        if (f.status === 'cancelled') return false;
        if (config.yearFilter !== 'all') {
          return Number(f.date.slice(0, 4)) === config.yearFilter;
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
  const [elapsed, setElapsed] = useState<number>(Math.min(6, totalDuration * 0.25));
  const [playing, setPlaying] = useState(false);

  const [exportState, setExportState] = useState<{
    active: boolean;
    phase: 'idle' | 'rendering' | 'transcoding' | 'done' | 'error';
    progress: number;
    label: string;
    notice?: string;
  }>({ active: false, phase: 'idle', progress: 0, label: '' });

  useEffect(() => {
    setElapsed((prev) => Math.min(prev, totalDuration));
  }, [totalDuration]);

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

  async function runSingleExport(targetConfig: VideoConfig, prefix = '') {
    setExportState({
      active: true,
      phase: 'rendering',
      progress: 0,
      label: `${prefix}Rendering ${targetConfig.aspectRatio} frames...`,
    });

    const { blob, extension } = await recordVideoBlob(
      targetConfig,
      filteredFlights,
      stats,
      (p) => setExportState((prev) => ({ ...prev, progress: p }))
    );

    const slug = `${(targetConfig.title || 'flight-passport')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}-${targetConfig.aspectRatio.replace(':', 'x')}`;

    if (oauthStatus.ffmpegAvailable) {
      setExportState({
        active: true,
        phase: 'transcoding',
        progress: 0.96,
        label: `${prefix}Encoding MP4 via FFmpeg...`,
      });
      try {
        const mp4Blob = await transcodeVideoToMp4(blob);
        triggerDownload(mp4Blob, `${slug}.mp4`);
        return 'mp4';
      } catch {
        triggerDownload(blob, `${slug}.${extension}`);
        return 'webm-fallback';
      }
    }

    triggerDownload(blob, `${slug}.${extension}`);
    return 'webm';
  }

  async function handleExportSingle() {
    if (filteredFlights.length === 0 || exportState.active) return;
    setPlaying(false);
    try {
      const outcome = await runSingleExport(config);
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label:
          outcome === 'mp4'
            ? `Saved ${config.aspectRatio} MP4 video.`
            : `Saved ${config.aspectRatio} WebM video.`,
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
      await runSingleExport({ ...config, aspectRatio: '9:16' }, '[1/2] ');
      await runSingleExport({ ...config, aspectRatio: '16:9' }, '[2/2] ');
      setExportState({
        active: false,
        phase: 'done',
        progress: 1,
        label: 'Exported both 9:16 vertical and 16:9 horizontal videos.',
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

  const themes: Array<{ id: VideoConfig['theme']; label: string; swatch: string }> = [
    { id: 'paper', label: 'Paper', swatch: '#EAE5D9' },
    { id: 'charcoal', label: 'Charcoal', swatch: '#141413' },
    { id: 'atlas', label: 'Atlas', swatch: '#DCE3DD' },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="font-display text-[2.4rem] leading-[1.05] text-[var(--ink)] sm:text-[3rem]">
          Video Export
        </h1>
        <p className="mt-1 text-[15px] text-[var(--ink-secondary)]">
          Generate chronological route-hop videos for Reels/Shorts (9:16) and YouTube/desktop (16:9).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Preview Stage */}
        <div className="editorial-card flex flex-col p-5 lg:col-span-8">
          <div className="mb-4 flex items-center justify-between text-[13px] text-[var(--ink-secondary)]">
            <span className="font-medium text-[var(--ink)]">
              {config.aspectRatio === '9:16'
                ? '9:16 Vertical Preview (1080×1920)'
                : '16:9 Horizontal Preview (1920×1080)'}
            </span>
            <span className="font-mono-data">
              30 fps · ~{Math.round(totalDuration)}s · {filteredFlights.length} flights
            </span>
          </div>

          <div className="flex min-h-[420px] flex-1 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-4">
            <canvas
              ref={previewCanvasRef}
              className={`rounded-sm border border-[var(--border-strong)] ${
                config.aspectRatio === '9:16'
                  ? 'h-[500px] w-auto max-w-full'
                  : 'h-auto w-full max-w-[780px]'
              }`}
            />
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

        {/* Settings Column */}
        <div className="editorial-card flex flex-col justify-between p-6 lg:col-span-4">
          <div className="space-y-5">
            <h2 className="font-display text-[1.65rem] leading-none text-[var(--ink)]">
              Format &amp; Style
            </h2>

            <div>
              <label className="mb-2 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Aspect Ratio
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, aspectRatio: '9:16' }))}
                  className={
                    config.aspectRatio === '9:16' ? 'btn-primary' : 'btn-secondary'
                  }
                >
                  <DeviceMobile size={16} />
                  9:16 Vertical
                </button>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, aspectRatio: '16:9' }))}
                  className={
                    config.aspectRatio === '16:9' ? 'btn-primary' : 'btn-secondary'
                  }
                >
                  <Monitor size={16} />
                  16:9 Wide
                </button>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-[13px] font-medium text-[var(--ink-secondary)]">
                Map Theme
              </label>
              <div className="grid grid-cols-3 gap-2">
                {themes.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, theme: t.id }))}
                    className={`flex items-center justify-center gap-2 rounded-md border px-2.5 py-2 text-[13px] font-medium transition-colors ${
                      config.theme === t.id
                        ? 'border-[var(--ink)] bg-[var(--surface-2)] text-[var(--ink)]'
                        : 'border-[var(--border)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span
                      className="h-3 w-3 rounded-[2px] border border-black/15"
                      style={{ backgroundColor: t.swatch }}
                    />
                    {t.label}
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
              <div className="mb-2 flex justify-between text-[13px]">
                <label className="font-medium text-[var(--ink-secondary)]">
                  Seconds per flight
                </label>
                <span className="font-mono-data text-[var(--ink)]">
                  {config.secondsPerFlight.toFixed(1)}s
                </span>
              </div>
              <input
                type="range"
                min={0.8}
                max={3.0}
                step={0.1}
                value={config.secondsPerFlight}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, secondsPerFlight: Number(e.target.value) }))
                }
                className="atlas-slider w-full"
              />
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
                : `Export ${oauthStatus.ffmpegAvailable ? 'MP4' : 'WebM'} (${config.aspectRatio})`}
            </button>

            <button
              type="button"
              onClick={handleExportBoth}
              disabled={exportState.active || filteredFlights.length === 0}
              className="btn-secondary w-full !py-2.5"
            >
              Export Both (9:16 + 16:9)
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
