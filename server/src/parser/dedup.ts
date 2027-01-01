import type { FlightRecord, FlightSource } from '../../../shared/types';
import { enrichFlight } from '../../../shared/airports';

export interface DedupResult {
  flights: FlightRecord[];
  addedCount: number;
  mergedCount: number;
  cancelledCount: number;
}

const CONFIDENCE_RANK: Record<FlightRecord['confidence'], number> = {
  low: 1,
  medium: 2,
  high: 3,
};

function parseUtcDayMs(dateStr: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function dayDiff(dateA: string, dateB: string): number {
  const msA = parseUtcDayMs(dateA);
  const msB = parseUtcDayMs(dateB);
  if (msA === null || msB === null) return 9999;
  return Math.abs(msA - msB) / (24 * 60 * 60 * 1000);
}

function normFlightNum(fn?: string): string {
  return (fn || '').replace(/[\s-]+/g, '').toUpperCase();
}

function normPnr(pnr?: string): string {
  return (pnr || '').trim().toUpperCase();
}

function mergeSources(a: FlightSource[], b: FlightSource[]): FlightSource[] {
  const map = new Map<string, FlightSource>();
  for (const src of [...a, ...b]) {
    const key = `${src.type}|${src.accountEmail || ''}|${src.messageId || ''}|${src.filename || ''}`;
    if (!map.has(key)) {
      map.set(key, src);
    }
  }
  return Array.from(map.values());
}

function isCompatibleIdentity(a: FlightRecord, b: FlightRecord): boolean {
  const fnA = normFlightNum(a.flightNumber);
  const fnB = normFlightNum(b.flightNumber);
  const pnrA = normPnr(a.pnr);
  const pnrB = normPnr(b.pnr);

  if (fnA && fnB) {
    if (fnA !== fnB) return false;
    return true;
  }

  if (pnrA && pnrB) {
    if (pnrA !== pnrB) return false;
    return true;
  }

  // One or both are missing flightNumber / PNR (e.g., Calendar entry vs Gmail ticket)
  return true;
}

function mergeTwoFlights(primary: FlightRecord, secondary: FlightRecord): FlightRecord {
  const pickDuration = (): { durationMinutes: number; durationEstimated?: boolean } => {
    const pReal = primary.durationMinutes > 0 && !primary.durationEstimated;
    const sReal = secondary.durationMinutes > 0 && !secondary.durationEstimated;
    if (pReal) return { durationMinutes: primary.durationMinutes, durationEstimated: false };
    if (sReal) return { durationMinutes: secondary.durationMinutes, durationEstimated: false };
    if (primary.durationMinutes > 0) {
      return {
        durationMinutes: primary.durationMinutes,
        durationEstimated: primary.durationEstimated,
      };
    }
    return {
      durationMinutes: secondary.durationMinutes,
      durationEstimated: secondary.durationEstimated,
    };
  };

  const duration = pickDuration();
  const sources = mergeSources(primary.sources, secondary.sources);

  let bestConfidence: FlightRecord['confidence'] =
    CONFIDENCE_RANK[primary.confidence] >= CONFIDENCE_RANK[secondary.confidence]
      ? primary.confidence
      : secondary.confidence;

  if (sources.length > 1) {
    bestConfidence = 'high';
  }

  const mergedDate =
    primary.departureTime && !secondary.departureTime
      ? primary.date
      : !primary.departureTime && secondary.departureTime
        ? secondary.date
        : primary.date <= secondary.date
          ? primary.date
          : secondary.date;

  const merged = enrichFlight({
    id: primary.id,
    date: mergedDate,
    departureTime: primary.departureTime || secondary.departureTime,
    arrivalTime: primary.arrivalTime || secondary.arrivalTime,
    origin: primary.origin,
    destination: primary.destination,
    airlineCode: primary.airlineCode || secondary.airlineCode,
    airlineName: primary.airlineName || secondary.airlineName,
    flightNumber: primary.flightNumber || secondary.flightNumber,
    aircraft: primary.aircraft || secondary.aircraft,
    seat: primary.seat || secondary.seat,
    cabin: primary.cabin || secondary.cabin,
    pnr: primary.pnr || secondary.pnr,
    passengerName: primary.passengerName || secondary.passengerName,
    durationMinutes: duration.durationMinutes,
    durationEstimated: duration.durationEstimated,
    distanceKm: primary.distanceKm || secondary.distanceKm,
    distanceMiles: primary.distanceMiles || secondary.distanceMiles,
    status: 'confirmed',
    confidence: bestConfidence,
    notes: primary.notes || secondary.notes,
    isDemo: false,
    sources,
  });

  return merged;
}

function isFlightCancelled(
  flight: FlightRecord,
  cancelledPnrSet: Set<string>,
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }>
): boolean {
  if (flight.status === 'cancelled') return true;
  const pnr = normPnr(flight.pnr);
  if (pnr && cancelledPnrSet.has(pnr)) {
    return true;
  }
  for (const cr of cancelledRoutes) {
    if (cr.origin === flight.origin && cr.destination === flight.destination) {
      if (!cr.date || dayDiff(flight.date, cr.date) <= 1) {
        return true;
      }
    }
  }
  return false;
}

export function deduplicateAndApplyCancellations(
  existing: FlightRecord[],
  incoming: FlightRecord[],
  cancelledPnrs: string[] = [],
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = []
): DedupResult {
  const cancelledPnrSet = new Set<string>(
    cancelledPnrs.map((p) => normPnr(p)).filter(Boolean)
  );
  const allCancelledRoutes = [...cancelledRoutes];

  for (const f of [...existing, ...incoming]) {
    if (f.status === 'cancelled') {
      if (f.pnr) cancelledPnrSet.add(normPnr(f.pnr));
      allCancelledRoutes.push({
        origin: f.origin,
        destination: f.destination,
        date: f.date,
      });
    }
  }

  let cancelledCount = 0;
  const result: FlightRecord[] = [];

  // Keep existing non-cancelled flights first
  for (const f of existing) {
    if (isFlightCancelled(f, cancelledPnrSet, allCancelledRoutes)) {
      cancelledCount += 1;
      continue;
    }
    result.push({ ...f, isDemo: false });
  }

  let addedCount = 0;
  let mergedCount = 0;

  for (const inc of incoming) {
    if (isFlightCancelled(inc, cancelledPnrSet, allCancelledRoutes)) {
      cancelledCount += 1;
      continue;
    }

    const matchIdx = result.findIndex(
      (cur) =>
        cur.origin === inc.origin &&
        cur.destination === inc.destination &&
        dayDiff(cur.date, inc.date) <= 1 &&
        isCompatibleIdentity(cur, inc)
    );

    if (matchIdx >= 0) {
      result[matchIdx] = mergeTwoFlights(result[matchIdx], inc);
      mergedCount += 1;
    } else {
      result.push({ ...inc, isDemo: false });
      addedCount += 1;
    }
  }

  result.sort((a, b) => {
    const cmp = a.date.localeCompare(b.date);
    if (cmp !== 0) return cmp;
    return (a.departureTime || '').localeCompare(b.departureTime || '');
  });

  return {
    flights: result,
    addedCount,
    mergedCount,
    cancelledCount,
  };
}
