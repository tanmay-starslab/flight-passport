import { getAirline, getAirport } from './airports';
import {
  DEFAULT_BASE_PACE_SECONDS,
  computeLegDurationSeconds,
  computeLegPacingWeight,
} from './pacing';
import type {
  CumulativePoint,
  FlightRecord,
  PassportStats,
  RankedAirline,
  RankedAirport,
  RankedCountry,
  RankedRoute,
  TripGroup,
} from './types';

function compareFlightsChronologically(a: FlightRecord, b: FlightRecord): number {
  const dateDiff = a.date.localeCompare(b.date);
  if (dateDiff !== 0) return dateDiff;
  const timeA = a.departureTime ?? '00:00';
  const timeB = b.departureTime ?? '00:00';
  const timeDiff = timeA.localeCompare(timeB);
  if (timeDiff !== 0) return timeDiff;
  return a.id.localeCompare(b.id);
}

function daysBetweenDates(dateA: string, dateB: string): number {
  const [y1, m1, d1] = dateA.split('-').map(Number);
  const [y2, m2, d2] = dateB.split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 999;
  const utcA = Date.UTC(y1, m1 - 1, d1);
  const utcB = Date.UTC(y2, m2 - 1, d2);
  return Math.round((utcB - utcA) / 86_400_000);
}

function pickTripDestination(tripFlights: FlightRecord[]): string {
  const first = tripFlights[0];
  const last = tripFlights[tripFlights.length - 1];
  if (tripFlights.length === 1 || last.destination !== first.origin) {
    return last.destination;
  }

  let furthest = first.destination;
  let maxDist = -1;
  for (const leg of tripFlights) {
    if (leg.destination !== first.origin && leg.distanceKm > maxDist) {
      maxDist = leg.distanceKm;
      furthest = leg.destination;
    }
  }
  return furthest;
}

/**
 * Groups confirmed flights (sorted chronologically) into Flighty-style trips.
 *
 * Rule:
 * - A previous leg that arrived back at the trip's starting airport closes the trip.
 * - Otherwise, consecutive legs stay in the same trip when the gap is <= 3 days,
 *   when returning to the trip's origin within 10 days (round trip),
 *   or when continuing directly from the previous arrival airport within 7 days.
 */
export function groupFlightsIntoTrips(flights: FlightRecord[]): TripGroup[] {
  const confirmed = flights
    .filter((f) => f.status === 'confirmed')
    .slice()
    .sort(compareFlightsChronologically);

  if (confirmed.length === 0) return [];

  const buckets: FlightRecord[][] = [];
  let current: FlightRecord[] = [confirmed[0]];

  for (let i = 1; i < confirmed.length; i++) {
    const next = confirmed[i];
    const prev = current[current.length - 1];
    const tripOrigin = current[0].origin;
    const gapDays = daysBetweenDates(prev.date, next.date);

    const returnedToOrigin = prev.destination === tripOrigin;
    const sameTrip =
      !returnedToOrigin &&
      (gapDays <= 3 ||
        (gapDays <= 10 && next.destination === tripOrigin) ||
        (gapDays <= 7 && next.origin === prev.destination));

    if (sameTrip) {
      current.push(next);
    } else {
      buckets.push(current);
      current = [next];
    }
  }
  buckets.push(current);

  return buckets.map((tripFlights, index) => {
    const totalKm = tripFlights.reduce((sum, f) => sum + f.distanceKm, 0);
    const totalMiles = tripFlights.reduce((sum, f) => sum + f.distanceMiles, 0);
    const totalDurationMinutes = tripFlights.reduce(
      (sum, f) => sum + f.durationMinutes,
      0,
    );
    return {
      id: `trip-${index + 1}-${tripFlights[0].date}-${tripFlights[0].origin}`,
      startDate: tripFlights[0].date,
      endDate: tripFlights[tripFlights.length - 1].date,
      flights: tripFlights,
      origin: tripFlights[0].origin,
      destination: pickTripDestination(tripFlights),
      totalKm,
      totalMiles,
      totalDurationMinutes,
    };
  });
}

export function computePassportStats(
  flights: FlightRecord[],
  yearFilter: number | 'all' = 'all',
): PassportStats {
  const confirmedAll = flights
    .filter((f) => f.status === 'confirmed')
    .slice()
    .sort(compareFlightsChronologically);

  const yearsSet = new Set<number>();
  for (const flight of confirmedAll) {
    const year = Number(flight.date.slice(0, 4));
    if (Number.isFinite(year) && year > 0) {
      yearsSet.add(year);
    }
  }
  const yearsAvailable = Array.from(yearsSet).sort((a, b) => b - a);

  const filtered =
    yearFilter === 'all'
      ? confirmedAll
      : confirmedAll.filter((f) => Number(f.date.slice(0, 4)) === yearFilter);

  const trips = groupFlightsIntoTrips(filtered);
  const flightTripNumber = new Map<string, number>();
  trips.forEach((trip, idx) => {
    for (const f of trip.flights) {
      flightTripNumber.set(f.id, idx + 1);
    }
  });

  let totalKm = 0;
  let totalMiles = 0;
  let totalDurationMinutes = 0;
  let domesticFlights = 0;
  let internationalFlights = 0;

  let longestFlight: FlightRecord | undefined;
  let shortestFlight: FlightRecord | undefined;

  const airportStats = new Map<string, RankedAirport>();
  const countryStats = new Map<string, RankedCountry>();
  const routeStats = new Map<string, RankedRoute>();
  const airlineStats = new Map<string, RankedAirline>();
  const cityKeys = new Set<string>();
  const yearBuckets = new Map<number, { year: number; flights: number; km: number }>();
  const monthBuckets = new Map<string, { month: string; flights: number; km: number }>();

  const seenAirports = new Set<string>();
  const seenCountries = new Set<string>();
  const seenTrips = new Set<number>();
  const timeline: CumulativePoint[] = [];
  let recommendedPlaybackSeconds = 0;

  for (let i = 0; i < filtered.length; i++) {
    const flight = filtered[i];
    totalKm += flight.distanceKm;
    totalMiles += flight.distanceMiles;
    totalDurationMinutes += flight.durationMinutes;

    if (!longestFlight || flight.distanceKm > longestFlight.distanceKm) {
      longestFlight = flight;
    }
    if (
      !shortestFlight ||
      (flight.distanceKm > 0 &&
        (shortestFlight.distanceKm === 0 ||
          flight.distanceKm < shortestFlight.distanceKm))
    ) {
      shortestFlight = flight;
    }

    const origAirport = getAirport(flight.origin);
    const destAirport = getAirport(flight.destination);

    if (origAirport && destAirport) {
      if (origAirport.countryCode === destAirport.countryCode) {
        domesticFlights += 1;
      } else {
        internationalFlights += 1;
      }
    }

    const endpoints =
      flight.origin === flight.destination
        ? [flight.origin]
        : [flight.origin, flight.destination];

    for (const code of endpoints) {
      seenAirports.add(code);
      const airport = getAirport(code);
      if (airport) {
        cityKeys.add(`${airport.city.toLowerCase()}|${airport.countryCode}`);
        const existing = airportStats.get(code);
        if (existing) {
          existing.visits += 1;
          if (flight.date < existing.firstDate) {
            existing.firstDate = flight.date;
          }
        } else {
          airportStats.set(code, {
            airport,
            visits: 1,
            firstDate: flight.date,
          });
        }
      } else {
        cityKeys.add(code);
      }
    }

    const flightCountries = new Map<string, { country: string; countryCode: string }>();
    if (origAirport) {
      flightCountries.set(origAirport.countryCode, {
        country: origAirport.country,
        countryCode: origAirport.countryCode,
      });
    }
    if (destAirport) {
      flightCountries.set(destAirport.countryCode, {
        country: destAirport.country,
        countryCode: destAirport.countryCode,
      });
    }

    for (const [countryCode, info] of flightCountries.entries()) {
      seenCountries.add(countryCode);
      const existing = countryStats.get(countryCode);
      if (existing) {
        existing.visits += 1;
        if (flight.date < existing.firstDate) {
          existing.firstDate = flight.date;
        }
      } else {
        countryStats.set(countryCode, {
          country: info.country,
          countryCode,
          visits: 1,
          firstDate: flight.date,
        });
      }
    }

    const routeKey = [flight.origin, flight.destination].sort().join('-');
    const existingRoute = routeStats.get(routeKey);
    if (existingRoute) {
      existingRoute.count += 1;
    } else {
      routeStats.set(routeKey, {
        origin: flight.origin,
        destination: flight.destination,
        count: 1,
        distanceKm: flight.distanceKm,
      });
    }

    const airlineCode = (
      flight.airlineCode ||
      flight.airlineName ||
      'OTHER'
    ).toUpperCase();
    const airlineMeta = getAirline(airlineCode);
    const existingAirline = airlineStats.get(airlineCode);
    if (existingAirline) {
      existingAirline.count += 1;
      existingAirline.km += flight.distanceKm;
    } else {
      airlineStats.set(airlineCode, {
        code: airlineCode,
        name: airlineMeta?.name || flight.airlineName || airlineCode,
        color: airlineMeta?.color || '#64748B',
        count: 1,
        km: flight.distanceKm,
      });
    }

    const yearNum = Number(flight.date.slice(0, 4));
    if (Number.isFinite(yearNum) && yearNum > 0) {
      const yb = yearBuckets.get(yearNum);
      if (yb) {
        yb.flights += 1;
        yb.km += flight.distanceKm;
      } else {
        yearBuckets.set(yearNum, {
          year: yearNum,
          flights: 1,
          km: flight.distanceKm,
        });
      }
    }

    const monthKey = flight.date.slice(0, 7);
    if (monthKey.length === 7) {
      const mb = monthBuckets.get(monthKey);
      if (mb) {
        mb.flights += 1;
        mb.km += flight.distanceKm;
      } else {
        monthBuckets.set(monthKey, {
          month: monthKey,
          flights: 1,
          km: flight.distanceKm,
        });
      }
    }

    const tripNum = flightTripNumber.get(flight.id);
    if (tripNum !== undefined) {
      seenTrips.add(tripNum);
    }

    const pacingWeight = computeLegPacingWeight(flight.distanceKm);
    const recommendedDurationSec = computeLegDurationSeconds(
      flight.distanceKm,
      DEFAULT_BASE_PACE_SECONDS
    );
    recommendedPlaybackSeconds += recommendedDurationSec;

    timeline.push({
      flightIndex: i,
      flight,
      date: flight.date,
      cumulativeKm: totalKm,
      cumulativeMiles: totalMiles,
      cumulativeDurationMinutes: totalDurationMinutes,
      cumulativeFlights: i + 1,
      cumulativeTrips: seenTrips.size,
      cumulativeAirports: seenAirports.size,
      cumulativeCountries: seenCountries.size,
      pacingWeight,
      recommendedDurationSec,
    });
  }

  const airportsRanked = Array.from(airportStats.values()).sort((a, b) => {
    if (b.visits !== a.visits) return b.visits - a.visits;
    return a.airport.iata.localeCompare(b.airport.iata);
  });

  const countriesRanked = Array.from(countryStats.values()).sort((a, b) => {
    if (b.visits !== a.visits) return b.visits - a.visits;
    return a.country.localeCompare(b.country);
  });

  const routesRanked = Array.from(routeStats.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (b.distanceKm !== a.distanceKm) return b.distanceKm - a.distanceKm;
    return `${a.origin}-${a.destination}`.localeCompare(
      `${b.origin}-${b.destination}`,
    );
  });

  const airlinesRanked = Array.from(airlineStats.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (b.km !== a.km) return b.km - a.km;
    return a.code.localeCompare(b.code);
  });

  const busiestYear = Array.from(yearBuckets.values()).sort((a, b) => {
    if (b.flights !== a.flights) return b.flights - a.flights;
    return b.km - a.km;
  })[0];

  const busiestMonth = Array.from(monthBuckets.values()).sort((a, b) => {
    if (b.flights !== a.flights) return b.flights - a.flights;
    return b.km - a.km;
  })[0];

  return {
    totalFlights: filtered.length,
    totalTrips: trips.length,
    totalKm,
    totalMiles,
    totalDurationMinutes,
    uniqueAirports: seenAirports.size,
    uniqueCities: cityKeys.size,
    uniqueCountries: seenCountries.size,
    uniqueAirlines: airlinesRanked.length,
    uniqueRoutes: routesRanked.length,
    earthCircumnavigations: Number((totalKm / 40075).toFixed(2)),
    percentToMoon: Number(((totalKm / 384400) * 100).toFixed(2)),
    domesticFlights,
    internationalFlights,
    longestFlight,
    shortestFlight,
    mostFlownRoute: routesRanked[0],
    mostVisitedAirport: airportsRanked[0],
    topAirline: airlinesRanked[0],
    busiestYear,
    busiestMonth,
    airportsRanked,
    countriesRanked,
    routesRanked,
    airlinesRanked,
    yearsAvailable,
    timeline,
    recommendedPlaybackSeconds: Number(recommendedPlaybackSeconds.toFixed(2)),
  };
}
