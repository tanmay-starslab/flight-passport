import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  DownloadSimple,
  Images,
  X,
} from '@phosphor-icons/react';
import {
  DEFAULT_SHARE_CARD_SCALE,
  SHARE_CARD_FORMATS,
  SHARE_CARD_IMAGE_FORMATS,
  renderShareCard,
  renderShareCardToBlob,
  type ShareCardFormatId,
  type ShareCardImageFormat,
  type ShareCardScale,
  type ShareCardTheme,
} from '../passport/shareCardRenderer';
import type { AppSettings, FlightRecord, PassportStats } from '@shared/types';

interface ShareCardModalProps {
  open: boolean;
  onClose: () => void;
  flights: FlightRecord[];
  settings: AppSettings;
  stats: PassportStats;
  yearFilter: number | 'all';
  defaultTheme: ShareCardTheme;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function ShareCardModal({
  open,
  onClose,
  flights,
  settings,
  stats,
  yearFilter,
  defaultTheme,
}: ShareCardModalProps) {
  const [format, setFormat] = useState<ShareCardFormatId>('instagram_post');
  const [theme, setTheme] = useState<ShareCardTheme>(defaultTheme);
  const [scale, setScale] = useState<ShareCardScale>(DEFAULT_SHARE_CARD_SCALE);
  const [imageFormat, setImageFormat] = useState<ShareCardImageFormat>('png');
  const [fontsLoadedTick, setFontsLoadedTick] = useState(0);
  const [busy, setBusy] = useState<'idle' | 'single' | 'pack' | 'copy'>('idle');
  const [feedback, setFeedback] = useState<string>('');
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!open) return;
    setTheme(defaultTheme);
    setFeedback('');
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => setFontsLoadedTick((t) => t + 1)).catch(() => {});
    }
  }, [open, defaultTheme]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeSpec =
    SHARE_CARD_FORMATS.find((f) => f.id === format) ?? SHARE_CARD_FORMATS[0];

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    const canvas = canvasRef.current;
    // Render modal preview at 2x Retina sharpness
    canvas.width = activeSpec.width * 2;
    canvas.height = activeSpec.height * 2;
    renderShareCard(canvas, {
      format,
      theme,
      flights,
      settings,
      stats,
      yearFilter,
    });
  }, [open, format, theme, flights, settings, stats, yearFilter, activeSpec, fontsLoadedTick]);

  if (!open) return null;

  const activeImgSpec =
    SHARE_CARD_IMAGE_FORMATS.find((f) => f.id === imageFormat) ?? SHARE_CARD_IMAGE_FORMATS[0];
  const exportW = activeSpec.width * scale;
  const exportH = activeSpec.height * scale;
  const baseName = `${(settings.passengerNames[0] || 'flight-passport')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}-${yearFilter}-${theme}`;

  function formatBytes(bytes: number): string {
    if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(2)} MB`;
    return `${Math.round(bytes / 1000)} KB`;
  }

  async function handleDownloadSingle() {
    setBusy('single');
    setFeedback('');
    try {
      const blob = await renderShareCardToBlob(
        {
          format,
          theme,
          flights,
          settings,
          stats,
          yearFilter,
        },
        scale,
        imageFormat
      );
      downloadBlob(blob, `${baseName}-${activeSpec.filenameSlug}-${scale}x.${activeImgSpec.ext}`);
      setFeedback(
        `Saved ${activeSpec.label} (${exportW}×${exportH} ${activeImgSpec.label.toUpperCase()} | ${formatBytes(blob.size)}).`
      );
    } catch {
      setFeedback(`Could not generate ${activeImgSpec.label} image.`);
    } finally {
      setBusy('idle');
    }
  }

  async function handleCopyImage() {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      setFeedback('Clipboard image copy is not supported in this browser — use Download.');
      return;
    }
    setBusy('copy');
    setFeedback('');
    try {
      const blob = await renderShareCardToBlob(
        {
          format,
          theme,
          flights,
          settings,
          stats,
          yearFilter,
        },
        scale,
        'png'
      );
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setFeedback(`Copied ${exportW}×${exportH} PNG to clipboard.`);
    } catch {
      setFeedback('Clipboard copy blocked — click Download instead.');
    } finally {
      setBusy('idle');
    }
  }

  async function handleDownloadAll() {
    setBusy('pack');
    setFeedback('');
    try {
      let totalBytes = 0;
      for (const spec of SHARE_CARD_FORMATS) {
        const blob = await renderShareCardToBlob(
          {
            format: spec.id,
            theme,
            flights,
            settings,
            stats,
            yearFilter,
          },
          scale,
          imageFormat
        );
        totalBytes += blob.size;
        downloadBlob(blob, `${baseName}-${spec.filenameSlug}-${scale}x.${activeImgSpec.ext}`);
        await new Promise((r) => window.setTimeout(r, 180));
      }
      setFeedback(
        `Downloaded all 4 (${scale}× ${activeImgSpec.label.toUpperCase()} | ${formatBytes(totalBytes)} total).`
      );
    } catch {
      setFeedback('Could not export all cards.');
    } finally {
      setBusy('idle');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Export Passport Share Cards"
    >
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--surface)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
          <div>
            <div className="font-mono-data text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--ink-muted)]">
              Social Share Pack
            </div>
            <h2 className="mt-0.5 font-display text-[1.9rem] leading-none text-[var(--ink)]">
              Export Passport Cards
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary !px-2.5 !py-2"
            aria-label="Close share cards modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
          {/* Live Preview Stage */}
          <div className="flex min-h-[360px] flex-col items-center justify-center border-b border-[var(--border)] bg-[var(--surface-2)] p-5 lg:col-span-7 lg:border-b-0 lg:border-r">
            <canvas
              ref={canvasRef}
              className="max-h-[62vh] w-auto max-w-full rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg)]"
              style={{
                aspectRatio: `${activeSpec.width} / ${activeSpec.height}`,
              }}
            />
            <div className="mt-3 font-mono-data text-[12px] text-[var(--ink-muted)]">
              {activeSpec.label} | {exportW}×{exportH} {activeImgSpec.label.toUpperCase()} |{' '}
              {theme === 'paper' ? 'Editorial Paper' : 'Matte Charcoal'}
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-col justify-between p-6 lg:col-span-5">
            <div className="space-y-6">
              <div>
                <div className="mb-2.5 text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                  Card Format
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {SHARE_CARD_FORMATS.map((spec) => {
                    const active = spec.id === format;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        onClick={() => {
                          setFormat(spec.id);
                          setFeedback('');
                        }}
                        className={`rounded-md border px-3.5 py-3 text-left transition-colors ${
                          active
                            ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--bg)]'
                            : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]'
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[14px] font-medium">{spec.label}</span>
                          <span
                            className={`font-mono-data text-[11px] ${
                              active ? 'opacity-80' : 'text-[var(--ink-muted)]'
                            }`}
                          >
                            {spec.ratioLabel}
                          </span>
                        </div>
                        <div
                          className={`mt-1 font-mono-data text-[11px] ${
                            active ? 'opacity-75' : 'text-[var(--ink-secondary)]'
                          }`}
                        >
                          {spec.platformHint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-2.5 text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                  Paper Theme
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setTheme('paper')}
                    className={`flex items-center gap-2.5 rounded-md border px-3.5 py-2.5 text-[14px] font-medium transition-colors ${
                      theme === 'paper'
                        ? 'border-[var(--ink)] bg-[var(--surface-2)] text-[var(--ink)]'
                        : 'border-[var(--border)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span className="h-4 w-4 shrink-0 rounded-[2px] border border-black/20 bg-[#F4EFE4]" />
                    Editorial Paper
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme('charcoal')}
                    className={`flex items-center gap-2.5 rounded-md border px-3.5 py-2.5 text-[14px] font-medium transition-colors ${
                      theme === 'charcoal'
                        ? 'border-[var(--ink)] bg-[var(--surface-2)] text-[var(--ink)]'
                        : 'border-[var(--border)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span className="h-4 w-4 shrink-0 rounded-[2px] border border-white/25 bg-[#141413]" />
                    Matte Charcoal
                  </button>
                </div>
              </div>

              <div>
                <div className="mb-2.5 text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                  Resolution
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setScale(3)}
                    className={`rounded-md border px-3.5 py-2.5 text-[14px] font-medium transition-colors ${
                      scale === 3
                        ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--bg)]'
                        : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    Ultra HD (3×)
                  </button>
                  <button
                    type="button"
                    onClick={() => setScale(2)}
                    className={`rounded-md border px-3.5 py-2.5 text-[14px] font-medium transition-colors ${
                      scale === 2
                        ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--bg)]'
                        : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    4K Retina (2×)
                  </button>
                </div>
              </div>

              <div>
                <div className="mb-2.5 text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                  File Format
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {SHARE_CARD_IMAGE_FORMATS.map((fmt) => {
                    const active = fmt.id === imageFormat;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => {
                          setImageFormat(fmt.id);
                          setFeedback('');
                        }}
                        className={`rounded-md border px-2.5 py-2 text-center transition-colors ${
                          active
                            ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--bg)]'
                            : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]'
                        }`}
                      >
                        <div className="text-[13px] font-medium">{fmt.label}</div>
                        <div
                          className={`font-mono-data text-[10px] ${
                            active ? 'opacity-80' : 'text-[var(--ink-muted)]'
                          }`}
                        >
                          {fmt.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 text-[13px] leading-relaxed text-[var(--ink-secondary)]">
                Tip: pick <strong>JPG</strong> for WhatsApp/Instagram photos (small &amp; universal),{' '}
                <strong>WebP</strong> for smallest web files, or <strong>PNG</strong> for lossless
                print quality.
              </div>
            </div>

            <div className="mt-6 space-y-2.5 border-t border-[var(--border)] pt-5">
              <button
                type="button"
                onClick={handleDownloadSingle}
                disabled={busy !== 'idle'}
                className="btn-accent w-full !py-2.5"
              >
                <DownloadSimple size={16} />
                {busy === 'single'
                  ? `Rendering ${activeImgSpec.label.toUpperCase()}...`
                  : `Download ${activeSpec.label} ${activeImgSpec.label.toUpperCase()}`}
              </button>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyImage}
                  disabled={busy !== 'idle'}
                  className="btn-secondary !py-2.5"
                >
                  <Copy size={16} />
                  {busy === 'copy' ? 'Copying...' : 'Copy Image'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadAll}
                  disabled={busy !== 'idle'}
                  className="btn-primary !py-2.5"
                >
                  <Images size={16} />
                  {busy === 'pack' ? 'Exporting 4...' : 'Download All 4'}
                </button>
              </div>

              {feedback && (
                <div className="flex items-center gap-2 rounded-md border border-[var(--ok-ink)]/30 bg-[var(--ok-bg)] px-3 py-2 text-[13px] text-[var(--ok-ink)]">
                  <Check size={15} weight="bold" />
                  <span>{feedback}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
