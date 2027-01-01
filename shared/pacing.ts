import type { FlightRecord } from './types';

export const DEFAULT_BASE_PACE_SECONDS = 1.2;
export const MIN_PACING_WEIGHT = 0.58;
export const MAX_PACING_WEIGHT = 1.85;
export const REFERENCE_DISTANCE_KM = 1800;
export const PACING_EXPONENT = 0.34;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Perceptual distance-scaled pacing weight anchored at 1,800 km = 1.0x.
 * Bounded to [0.58x, 1.85x] so short hops stay legible and long-haul legs never drag.
 *
 * Examples at 1.2s base pace:
 * - 217 km (EDI -> BHD):   0.58x = 0.70s
 * - 550 km (DEL -> LKO):   0.67x = 0.80s
 * - 1,705 km (DEL -> BLR): 0.98x = 1.18s
 * - 6,730 km (DEL -> LHR): 1.56x = 1.88s
 * - 9,535 km (ZRH -> LAX): 1.76x = 2.11s
 */
export function computeLegPacingWeight(distanceKm: number): number {
  const safeKm = Math.max(100, Number.isFinite(distanceKm) ? distanceKm : REFERENCE_DISTANCE_KM);
  const raw = Math.pow(safeKm / REFERENCE_DISTANCE_KM, PACING_EXPONENT);
  return Number(clamp(raw, MIN_PACING_WEIGHT, MAX_PACING_WEIGHT).toFixed(3));
}

export function computeLegDurationSeconds(
  distanceKm: number,
  baseSecondsPerFlight = DEFAULT_BASE_PACE_SECONDS
): number {
  const safeBase = Math.max(0.2, baseSecondsPerFlight);
  return Number((safeBase * computeLegPacingWeight(distanceKm)).toFixed(3));
}

export interface PlaybackSegment {
  index: number;
  flight: FlightRecord;
  weight: number;
  durationSec: number;
  startSec: number;
  endSec: number;
}

export interface PlaybackSchedule {
  segments: PlaybackSegment[];
  introSeconds: number;
  outroSeconds: number;
  flightWindowSec: number;
  totalDurationSec: number;
  minLegSec: number;
  maxLegSec: number;
}

export function buildPlaybackSchedule(
  flights: FlightRecord[],
  baseSecondsPerFlight = DEFAULT_BASE_PACE_SECONDS,
  introSeconds = 0,
  outroSeconds = 0
): PlaybackSchedule {
  const segments: PlaybackSegment[] = [];
  let cursor = introSeconds;
  let minLegSec = Infinity;
  let maxLegSec = 0;

  for (let i = 0; i < flights.length; i++) {
    const flight = flights[i];
    const weight = computeLegPacingWeight(flight.distanceKm);
    const durationSec = computeLegDurationSeconds(flight.distanceKm, baseSecondsPerFlight);
    const startSec = cursor;
    const endSec = cursor + durationSec;
    segments.push({ index: i, flight, weight, durationSec, startSec, endSec });
    cursor = endSec;
    if (durationSec < minLegSec) minLegSec = durationSec;
    if (durationSec > maxLegSec) maxLegSec = durationSec;
  }

  const flightWindowSec = cursor - introSeconds;
  return {
    segments,
    introSeconds,
    outroSeconds,
    flightWindowSec,
    totalDurationSec: introSeconds + flightWindowSec + outroSeconds,
    minLegSec: segments.length > 0 ? minLegSec : 0,
    maxLegSec: segments.length > 0 ? maxLegSec : 0,
  };
}

export interface SchedulePosition {
  phase: 'intro' | 'flight' | 'outro';
  activeIndex: number;
  legProgress: number;
  completedCount: number;
}

export function locateTimeInSchedule(
  schedule: PlaybackSchedule,
  elapsedSec: number
): SchedulePosition {
  const { segments, introSeconds, flightWindowSec } = schedule;
  if (segments.length === 0) {
    return {
      phase: elapsedSec < introSeconds ? 'intro' : 'outro',
      activeIndex: -1,
      legProgress: 0,
      completedCount: 0,
    };
  }

  if (elapsedSec < introSeconds) {
    return {
      phase: 'intro',
      activeIndex: 0,
      legProgress: 0,
      completedCount: 0,
    };
  }

  if (elapsedSec >= introSeconds + flightWindowSec) {
    return {
      phase: 'outro',
      activeIndex: segments.length - 1,
      legProgress: 1,
      completedCount: segments.length,
    };
  }

  // Binary search for matching segment
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segments[mid];
    if (elapsedSec < seg.startSec) {
      hi = mid - 1;
    } else if (elapsedSec >= seg.endSec) {
      lo = mid + 1;
    } else {
      const legProgress =
        seg.durationSec > 0 ? clamp((elapsedSec - seg.startSec) / seg.durationSec, 0, 1) : 1;
      return {
        phase: 'flight',
        activeIndex: mid,
        legProgress,
        completedCount: mid,
      };
    }
  }

  const last = segments.length - 1;
  return {
    phase: 'flight',
    activeIndex: last,
    legProgress: 1,
    completedCount: last,
  };
}
