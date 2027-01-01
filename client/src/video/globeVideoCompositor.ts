import { formatDuration, getAirline, getAirport } from '@shared/airports';
import type { FlightRecord, GlobeMapStyle, PassportStats } from '@shared/types';

export interface VideoOverlayConfig {
  aspectRatio: '9:16' | '16:9';
  theme: GlobeMapStyle;
  title: string;
  subtitle: string;
  unitMode: 'both' | 'km' | 'miles';
  showAirlines: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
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

export interface HudSnapshot {
  elapsedSec: number;
  totalDurSec: number;
  isIntro: boolean;
  isOutro: boolean;
  activeFlight?: FlightRecord;
  km: number;
  miles: number;
  durationMinutes: number;
  flights: number;
  trips: number;
  airports: number;
  countries: number;
  outroFade?: number;
}

/**
 * Draws the crisp editorial FlightPassport HUD overlay onto a canvas context
 * in canonical full-resolution coordinates (1080x1920 for 9:16, 1920x1080 for 16:9).
 */
export function drawVideoHudOverlay(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  config: VideoOverlayConfig,
  stats: PassportStats,
  snap: HudSnapshot
): void {
  const isPortrait = config.aspectRatio === '9:16' || canvasHeight > canvasWidth;
  const width = isPortrait ? 1080 : 1920;
  const height = isPortrait ? 1920 : 1080;

  const isDark = config.theme === 'satellite' || config.theme === 'night';
  const cardBg = isDark ? 'rgba(18, 19, 22, 0.84)' : 'rgba(255, 255, 255, 0.90)';
  const cardBorder = isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(22, 22, 20, 0.16)';
  const textMain = isDark ? '#FAF8F4' : '#161614';
  const textMuted = isDark ? 'rgba(242, 239, 233, 0.72)' : '#5F5C55';
  const accent = isDark ? '#F05A3E' : '#C83E2B';

  ctx.save();
  ctx.scale(canvasWidth / width, canvasHeight / height);

  // Subtle top scrim solely for crisp text legibility over clouds/cities/oceans
  const topScrim = ctx.createLinearGradient(0, 0, 0, isPortrait ? 310 : 210);
  if (isDark) {
    topScrim.addColorStop(0, 'rgba(8, 10, 14, 0.78)');
    topScrim.addColorStop(1, 'rgba(8, 10, 14, 0)');
  } else {
    topScrim.addColorStop(0, 'rgba(246, 244, 239, 0.86)');
    topScrim.addColorStop(1, 'rgba(246, 244, 239, 0)');
  }
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, width, isPortrait ? 310 : 210);

  // Top Header
  const margin = isPortrait ? 60 : 68;
  const headerY = isPortrait ? 80 : 54;
  const headerX = isPortrait ? width / 2 : margin;
  const maxHeaderW = isPortrait ? width - margin * 2 : width - margin * 2 - 580;

  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.font = `600 ${isPortrait ? 20 : 17}px "IBM Plex Mono", monospace`;
  ctx.fillStyle = accent;
  ctx.fillText('FLIGHT LOG', headerX, headerY);

  ctx.font = `400 ${isPortrait ? 82 : 68}px "Instrument Serif", Georgia, serif`;
  ctx.fillStyle = textMain;
  ctx.fillText(config.title || 'Flight Passport', headerX, headerY + (isPortrait ? 78 : 64), maxHeaderW);

  ctx.font = `500 ${isPortrait ? 24 : 20}px "DM Sans", sans-serif`;
  ctx.fillStyle = textMuted;
  ctx.fillText(config.subtitle || 'May 2022 – Present', headerX, headerY + (isPortrait ? 116 : 96), maxHeaderW);

  const drawCard = (x: number, y: number, w: number, h: number, r = 10) => {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = cardBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = cardBorder;
    ctx.stroke();
    ctx.restore();
  };

  // Active Flight Boarding Card
  if (snap.activeFlight && !snap.isIntro && !snap.isOutro) {
    const f = snap.activeFlight;
    const orig = getAirport(f.origin);
    const dest = getAirport(f.destination);
    const airline = f.airlineCode ? getAirline(f.airlineCode) : undefined;
    const airlineLabel = [f.airlineName || airline?.name || f.airlineCode || '', f.flightNumber || '']
      .filter(Boolean)
      .join(' ');

    const cardW = isPortrait ? width - margin * 2 : 520;
    const cardH = isPortrait ? 148 : 134;
    const cardX = isPortrait ? margin : width - margin - cardW;
    const cardY = isPortrait ? height - 472 : 50;

    drawCard(cardX, cardY, cardW, cardH, 10);

    const innerX = cardX + 28;
    const innerRight = cardX + cardW - 28;
    ctx.font = `600 ${isPortrait ? 19 : 16}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = accent;
    ctx.textAlign = 'left';
    ctx.fillText(formatMonthYear(f.date), innerX, cardY + 42);

    ctx.textAlign = 'right';
    ctx.fillStyle = textMuted;
    ctx.fillText(
      config.unitMode === 'miles'
        ? `${formatNum(f.distanceMiles)} MI`
        : `${formatNum(f.distanceKm)} KM`,
      innerRight,
      cardY + 42
    );

    ctx.textAlign = 'left';
    ctx.font = `600 ${isPortrait ? 40 : 34}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = textMain;
    ctx.fillText(`${f.origin} → ${f.destination}`, innerX, cardY + 88);

    ctx.font = `500 ${isPortrait ? 20 : 17}px "DM Sans", sans-serif`;
    ctx.fillStyle = textMuted;
    const cityLine = `${orig?.city ?? f.origin} to ${dest?.city ?? f.destination}`;
    const line = config.showAirlines && airlineLabel ? `${cityLine}  |  ${airlineLabel}` : cityLine;
    ctx.fillText(line, innerX, cardY + 120, cardW - 56);
  }

  // Bottom HUD or Outro Summary
  if (!snap.isOutro) {
    const hudW = width - margin * 2;
    const hudH = isPortrait ? 236 : 146;
    const hudX = margin;
    const hudY = height - margin - hudH;
    drawCard(hudX, hudY, hudW, hudH, 10);

    const metrics: Array<{ label: string; value: string; accent?: boolean }> = [];
    if (config.unitMode === 'both') {
      metrics.push({ label: 'KILOMETERS', value: formatNum(snap.km), accent: true });
      metrics.push({ label: 'MILES', value: formatNum(snap.miles) });
    } else if (config.unitMode === 'km') {
      metrics.push({ label: 'KILOMETERS', value: formatNum(snap.km), accent: true });
    } else {
      metrics.push({ label: 'MILES', value: formatNum(snap.miles), accent: true });
    }
    metrics.push({ label: 'AIR TIME', value: formatDuration(Math.round(snap.durationMinutes)) });
    metrics.push({ label: 'FLIGHTS', value: String(snap.flights) });
    metrics.push({ label: 'TRIPS', value: String(snap.trips) });
    metrics.push({ label: 'AIRPORTS', value: String(snap.airports) });
    metrics.push({ label: 'COUNTRIES', value: String(snap.countries) });

    if (isPortrait) {
      const colW = (hudW - 56) / 3;
      metrics.slice(0, 6).forEach((m, idx) => {
        const mx = hudX + 32 + (idx % 3) * colW;
        const my = hudY + 52 + Math.floor(idx / 3) * 94;
        ctx.textAlign = 'left';
        ctx.font = '500 16px "IBM Plex Mono", monospace';
        ctx.fillStyle = textMuted;
        ctx.fillText(m.label, mx, my, colW - 18);
        ctx.font = '600 34px "IBM Plex Mono", monospace';
        ctx.fillStyle = m.accent ? accent : textMain;
        ctx.fillText(m.value, mx, my + 42, colW - 18);
      });
    } else {
      const colW = (hudW - 64) / metrics.length;
      metrics.forEach((m, idx) => {
        const mx = hudX + 36 + idx * colW;
        const my = hudY + 56;
        ctx.textAlign = 'left';
        ctx.font = '500 14px "IBM Plex Mono", monospace';
        ctx.fillStyle = textMuted;
        ctx.fillText(m.label, mx, my, colW - 18);
        ctx.font = '600 34px "IBM Plex Mono", monospace';
        ctx.fillStyle = m.accent ? accent : textMain;
        ctx.fillText(m.value, mx, my + 44, colW - 18);
      });
    }
  } else {
    ctx.save();
    ctx.globalAlpha = clamp(snap.outroFade ?? 1, 0, 1);
    const cardW = width - margin * 2;
    const cardH = isPortrait ? 420 : 210;
    const cardX = margin;
    const cardY = height - margin - cardH;
    drawCard(cardX, cardY, cardW, cardH, 10);

    ctx.textAlign = 'left';
    ctx.font = `600 ${isPortrait ? 19 : 16}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = textMuted;
    ctx.fillText('LIFETIME SUMMARY', cardX + 36, cardY + 50);

    ctx.textAlign = 'right';
    ctx.fillStyle = accent;
    ctx.fillText(
      `${stats.earthCircumnavigations.toFixed(2)}× Earth  |  ${stats.percentToMoon.toFixed(1)}% to Moon`,
      cardX + cardW - 36,
      cardY + 50
    );

    const items = [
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
      items.forEach((item, idx) => {
        const ix = cardX + 36 + (idx % 2) * colW;
        const iy = cardY + 112 + Math.floor(idx / 2) * 102;
        ctx.textAlign = 'left';
        ctx.font = '500 17px "IBM Plex Mono", monospace';
        ctx.fillStyle = textMuted;
        ctx.fillText(item.label, ix, iy);
        ctx.font = '600 42px "IBM Plex Mono", monospace';
        ctx.fillStyle = item.accent ? accent : textMain;
        ctx.fillText(item.value, ix, iy + 46, colW - 20);
      });
    } else {
      const colW = (cardW - 72) / items.length;
      items.forEach((item, idx) => {
        const ix = cardX + 36 + idx * colW;
        const iy = cardY + 108;
        ctx.textAlign = 'left';
        ctx.font = '500 15px "IBM Plex Mono", monospace';
        ctx.fillStyle = textMuted;
        ctx.fillText(item.label, ix, iy, colW - 18);
        ctx.font = '600 36px "IBM Plex Mono", monospace';
        ctx.fillStyle = item.accent ? accent : textMain;
        ctx.fillText(item.value, ix, iy + 48, colW - 18);
      });
    }
    ctx.restore();
  }

  // Crisp top progress hairline
  const pct = snap.totalDurSec > 0 ? clamp(snap.elapsedSec / snap.totalDurSec, 0, 1) : 1;
  ctx.fillStyle = cardBorder;
  ctx.fillRect(0, 0, width, 5);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, width * pct, 5);

  ctx.restore();
}

/**
 * Composites a live MapLibre WebGL 3D Globe canvas + editorial HUD overlay
 * onto a target 2D canvas context. Returns true if the WebGL frame drew cleanly.
 */
export function compositeGlobeVideoFrame(
  ctx: CanvasRenderingContext2D,
  mapCanvas: HTMLCanvasElement,
  targetW: number,
  targetH: number,
  config: VideoOverlayConfig,
  stats: PassportStats,
  snap: HudSnapshot
): boolean {
  let drewMap = false;
  try {
    ctx.fillStyle =
      config.theme === 'satellite'
        ? '#0A0F1A'
        : config.theme === 'night'
        ? '#0E1014'
        : '#B8D8E8';
    ctx.fillRect(0, 0, targetW, targetH);

    // Center-crop / cover WebGL canvas onto target dimensions
    const srcW = mapCanvas.width || targetW;
    const srcH = mapCanvas.height || targetH;
    const srcAspect = srcW / srcH;
    const dstAspect = targetW / targetH;
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (srcAspect > dstAspect) {
      sw = srcH * dstAspect;
      sx = (srcW - sw) / 2;
    } else if (srcAspect < dstAspect) {
      sh = srcW / dstAspect;
      sy = (srcH - sh) / 2;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(mapCanvas, sx, sy, sw, sh, 0, 0, targetW, targetH);
    drewMap = true;
  } catch {
    drewMap = false;
  }

  drawVideoHudOverlay(ctx, targetW, targetH, config, stats, snap);
  return drewMap;
}
