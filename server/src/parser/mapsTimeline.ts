import { AIRPORTS, enrichFlight, haversineDistanceKm } from '../../../shared/airports';
import type { Airport, FlightRecord, TimelineVerifySummary } from '../../../shared/types';

export interface ParsedTimelineResult {
  flights: FlightRecord[];
  airportVisits: Array<{ iata: string; date: string }>;
  segmentsFound: number;
  dateRange?: { start: string; end: string };
}

function parseLatLngString(raw?: string): { lat: number; lon: number } | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(/°/g, '').trim();
  const parts = cleaned.split(/[,\s]+/).filter(Boolean);
  if (parts.length < 2) return null;
  const lat = Number.parseFloat(parts[0]);
  const lon = Number.parseFloat(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

function parseE7Location(obj?: {
  latitudeE7?: number;
  longitudeE7?: number;
  latE7?: number;
  lngE7?: number;
  lat?: number;
  lon?: number;
  lng?: number;
}): { lat: number; lon: number } | null {
  if (!obj) return null;
  if (typeof obj.latitudeE7 === 'number' && typeof obj.longitudeE7 === 'number') {
    return { lat: obj.latitudeE7 / 1e7, lon: obj.longitudeE7 / 1e7 };
  }
  if (typeof obj.latE7 === 'number' && typeof obj.lngE7 === 'number') {
    return { lat: obj.latE7 / 1e7, lon: obj.lngE7 / 1e7 };
  }
  if (typeof obj.lat === 'number' && typeof (obj.lon ?? obj.lng) === 'number') {
    return { lat: obj.lat, lon: (obj.lon ?? obj.lng) as number };
  }
  return null;
}

export function findNearestAirport(
  lat: number,
  lon: number,
  maxKm = 40
): { airport: Airport; distanceKm: number } | null {
  let best: { airport: Airport; distanceKm: number } | null = null;
  for (const airport of AIRPORTS) {
    const d = haversineDistanceKm(lat, lon, airport.lat, airport.lon);
    if (d <= maxKm && (!best || d < best.distanceKm)) {
      best = { airport, distanceKm: d };
    }
  }
  return best;
}

function toIsoDate(timestamp?: string): string | null {
  if (!timestamp) return null;
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function toHHMM(timestamp?: string): string | undefined {
  if (!timestamp) return undefined;
  // Prefer local wall-clock time if offset is embedded like 2024-11-14T06:15:00+05:30
  const m = timestamp.match(/T(\d{2}:\d{2})/);
  if (m) return m[1];
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return `${String(parsed.getUTCHours()).padStart(2, '0')}:${String(parsed.getUTCMinutes()).padStart(2, '0')}`;
}

function diffDays(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00Z`).getTime();
  const b = new Date(`${dateB}T00:00:00Z`).getTime();
  return Math.abs(Math.round((a - b) / (1000 * 60 * 60 * 24)));
}

function calcDurationMinutes(startIso?: string, endIso?: string): number | undefined {
  if (!startIso || !endIso) return undefined;
  const s = new Date(startIso).getTime();
  const e = new Date(endIso).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return undefined;
  const mins = Math.round((e - s) / 60000);
  if (mins >= 25 && mins <= 1200) return mins;
  return undefined;
}

function recordDate(allDates: string[], d?: string | null) {
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
    allDates.push(d);
  }
}

export function isMapsTimelineJson(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  return (
    Array.isArray(obj.semanticSegments) ||
    Array.isArray(obj.timelineObjects) ||
    Array.isArray(obj.locations)
  );
}

/**
 * Parses Google Maps Timeline exports across all 3 known formats:
 * 1. Modern on-device Android/iOS `Timeline.json` (`semanticSegments`)
 * 2. Legacy Google Takeout Semantic Location History (`timelineObjects`)
 * 3. Raw `Records.json` (`locations`) via rapid airport-to-airport jump detection
 */
export function parseMapsTimeline(
  rawJson: unknown,
  filename = 'Timeline.json',
  startDate?: string
): ParsedTimelineResult {
  const flights: FlightRecord[] = [];
  const airportVisits: Array<{ iata: string; date: string }> = [];
  const allDates: string[] = [];
  let segmentsFound = 0;

  if (!rawJson || typeof rawJson !== 'object') {
    return { flights, airportVisits, segmentsFound: 0 };
  }

  const root = rawJson as Record<string, any>;

  const pushFlightSegment = (
    originCoords: { lat: number; lon: number } | null,
    destCoords: { lat: number; lon: number } | null,
    startTime?: string,
    endTime?: string,
    explicitType?: string
  ) => {
    const date = toIsoDate(startTime);
    recordDate(allDates, date);
    if (!originCoords || !destCoords || !date) return;

    const hopKm = haversineDistanceKm(originCoords.lat, originCoords.lon, destCoords.lat, destCoords.lon);
    if (hopKm < 120) return; // Ignore tiny local GPS noise

    const originMatch = findNearestAirport(originCoords.lat, originCoords.lon, 45);
    const destMatch = findNearestAirport(destCoords.lat, destCoords.lon, 45);
    if (!originMatch || !destMatch) return;
    if (originMatch.airport.iata === destMatch.airport.iata) return;

    segmentsFound += 1;
    if (startDate && date < startDate) return;

    const durationMinutes = calcDurationMinutes(startTime, endTime);
    flights.push(
      enrichFlight({
        date,
        departureTime: toHHMM(startTime),
        arrivalTime: toHHMM(endTime),
        origin: originMatch.airport.iata,
        destination: destMatch.airport.iata,
        durationMinutes,
        status: 'confirmed',
        confidence: explicitType === 'FLYING' ? 'medium' : 'low',
        locationVerification: 'maps_discovered',
        locationNote: `Detected via Google Maps Timeline (${explicitType || 'GPS displacement'})`,
        sources: [{ type: 'maps_timeline', filename }],
      })
    );
  };

  // Format 1: Modern on-device Timeline.json (`semanticSegments`)
  if (Array.isArray(root.semanticSegments)) {
    for (const seg of root.semanticSegments) {
      const startTime: string | undefined = seg.startTime || seg.activity?.startTime;
      const endTime: string | undefined = seg.endTime || seg.activity?.endTime;
      recordDate(allDates, toIsoDate(startTime));

      if (seg.visit) {
        const visitDate = toIsoDate(startTime);
        const visitCoords = parseLatLngString(seg.visit?.topCandidate?.placeLocation?.latLng);
        if (visitCoords && visitDate) {
          const match = findNearestAirport(visitCoords.lat, visitCoords.lon, 10);
          if (match) {
            airportVisits.push({ iata: match.airport.iata, date: visitDate });
          }
        }
      }

      if (seg.activity) {
        const topType = String(seg.activity?.topCandidate?.type || '').toUpperCase();
        const originCoords = parseLatLngString(seg.activity?.start?.latLng);
        const destCoords = parseLatLngString(seg.activity?.end?.latLng);
        const distMeters = Number(seg.activity?.distanceMeters || 0);
        if (topType === 'FLYING' || topType === 'IN_FLIGHT' || distMeters > 250000) {
          pushFlightSegment(originCoords, destCoords, startTime, endTime, topType || 'FLYING');
        }
      }
    }
  }

  // Format 2: Legacy Takeout Semantic Location History (`timelineObjects`)
  if (Array.isArray(root.timelineObjects)) {
    for (const item of root.timelineObjects) {
      if (item.placeVisit) {
        const startTime: string | undefined = item.placeVisit?.duration?.startTimestamp;
        const visitDate = toIsoDate(startTime);
        recordDate(allDates, visitDate);
        const coords = parseE7Location(item.placeVisit?.location);
        if (coords && visitDate) {
          const match = findNearestAirport(coords.lat, coords.lon, 10);
          if (match) {
            airportVisits.push({ iata: match.airport.iata, date: visitDate });
          }
        }
      }

      if (item.activitySegment) {
        const seg = item.activitySegment;
        const startTime: string | undefined = seg.duration?.startTimestamp;
        const endTime: string | undefined = seg.duration?.endTimestamp;
        const actType = String(seg.activityType || '').toUpperCase();
        const distMeters = Number(seg.distance || 0);
        if (actType === 'FLYING' || distMeters > 250000) {
          const originCoords = parseE7Location(seg.startLocation);
          const destCoords = parseE7Location(seg.endLocation);
          pushFlightSegment(originCoords, destCoords, startTime, endTime, actType || 'FLYING');
        }
      }
    }
  }

  // Format 3: Raw Records.json (`locations`)
  if (Array.isArray(root.locations) && root.locations.length > 1) {
    const sorted = root.locations
      .map((loc: any) => {
        const coords = parseE7Location(loc);
        const ts = loc.timestamp || (loc.timestampMs ? new Date(Number(loc.timestampMs)).toISOString() : undefined);
        const ms = ts ? new Date(ts).getTime() : NaN;
        return coords && Number.isFinite(ms) ? { ...coords, ts, ms } : null;
      })
      .filter((x: any): x is { lat: number; lon: number; ts: string; ms: number } => Boolean(x))
      .sort((a: { ms: number }, b: { ms: number }) => a.ms - b.ms);

    let lastRecordedJumpMs = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      recordDate(allDates, prev.ts.slice(0, 10));
      const dtHours = (curr.ms - prev.ms) / 3600000;
      if (dtHours <= 0 || dtHours > 18) continue;
      if (curr.ms - lastRecordedJumpMs < 60 * 60 * 1000) continue; // debounce noisy pings

      const hopKm = haversineDistanceKm(prev.lat, prev.lon, curr.lat, curr.lon);
      if (hopKm >= 250) {
        const speedKmh = hopKm / Math.max(dtHours, 0.25);
        if (speedKmh >= 180) {
          pushFlightSegment(
            { lat: prev.lat, lon: prev.lon },
            { lat: curr.lat, lon: curr.lon },
            prev.ts,
            curr.ts,
            'GPS_JUMP'
          );
          lastRecordedJumpMs = curr.ms;
        }
      }
    }
  }

  allDates.sort();
  const dateRange =
    allDates.length > 0
      ? { start: allDates[0], end: allDates[allDates.length - 1] }
      : undefined;

  // Deduplicate identical discovered timeline flights on same day/route
  const dedupedFlights: FlightRecord[] = [];
  for (const fl of flights) {
    const exists = dedupedFlights.some(
      (f) => f.origin === fl.origin && f.destination === fl.destination && diffDays(f.date, fl.date) <= 1
    );
    if (!exists) dedupedFlights.push(fl);
  }

  return {
    flights: dedupedFlights,
    airportVisits,
    segmentsFound,
    dateRange,
  };
}

/**
 * Cross-verifies existing booked flights against parsed Google Maps Timeline data.
 * - Marks matching flights as `locationVerification: 'verified'`
 * - Flags flights inside the timeline's date span with no matching jump or airport visit as `unflown_warning`
 * - Surfaces unlogged flights discovered in Timeline as `maps_discovered`
 */
export function crossVerifyWithTimeline(
  existingFlights: FlightRecord[],
  timelineResults: ParsedTimelineResult[],
  filename = 'Timeline.json'
): { updatedFlights: FlightRecord[]; summary: TimelineVerifySummary } {
  const allTimelineFlights = timelineResults.flatMap((r) => r.flights);
  const allVisits = timelineResults.flatMap((r) => r.airportVisits);
  const totalSegments = timelineResults.reduce((acc, r) => acc + r.segmentsFound, 0);

  let minDate: string | undefined;
  let maxDate: string | undefined;
  for (const r of timelineResults) {
    if (r.dateRange) {
      if (!minDate || r.dateRange.start < minDate) minDate = r.dateRange.start;
      if (!maxDate || r.dateRange.end > maxDate) maxDate = r.dateRange.end;
    }
  }

  const matchedTimelineIdx = new Set<number>();
  const verifiedFlightIds: string[] = [];
  const unflownWarningIds: string[] = [];

  const updatedExisting = existingFlights.map((flight) => {
    if (flight.status !== 'confirmed') return flight;

    const tlIdx = allTimelineFlights.findIndex(
      (tf, idx) =>
        !matchedTimelineIdx.has(idx) &&
        tf.origin === flight.origin &&
        tf.destination === flight.destination &&
        diffDays(tf.date, flight.date) <= 1
    );

    const hasAirportVisit =
      allVisits.some((v) => v.iata === flight.origin && diffDays(v.date, flight.date) <= 1) &&
      allVisits.some((v) => v.iata === flight.destination && diffDays(v.date, flight.date) <= 1);

    if (tlIdx >= 0 || hasAirportVisit) {
      if (tlIdx >= 0) matchedTimelineIdx.add(tlIdx);
      verifiedFlightIds.push(flight.id);
      const hasSource = flight.sources.some((s) => s.type === 'maps_timeline');
      return {
        ...flight,
        locationVerification: 'verified' as const,
        locationNote:
          tlIdx >= 0
            ? 'Confirmed by Google Maps Timeline flight segment'
            : 'Confirmed by Google Maps airport visits at origin & destination',
        sources: hasSource
          ? flight.sources
          : [...flight.sources, { type: 'maps_timeline' as const, filename }],
      };
    }

    if (minDate && maxDate && flight.date >= minDate && flight.date <= maxDate) {
      unflownWarningIds.push(flight.id);
      return {
        ...flight,
        locationVerification: 'unflown_warning' as const,
        locationNote: 'No matching GPS flight segment or airport visit found in Timeline for this date',
      };
    }

    return flight;
  });

  const discoveredFlights = allTimelineFlights.filter((_, idx) => !matchedTimelineIdx.has(idx));
  const merged = [...updatedExisting, ...discoveredFlights].sort((a, b) =>
    `${a.date} ${a.departureTime || ''}`.localeCompare(`${b.date} ${b.departureTime || ''}`)
  );

  return {
    updatedFlights: merged,
    summary: {
      segmentsFound: totalSegments,
      verifiedFlightIds,
      unflownWarningIds,
      discoveredFlights,
      dateRange: minDate && maxDate ? { start: minDate, end: maxDate } : undefined,
    },
  };
}
