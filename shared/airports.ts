import airportsData from './data/airports.json';
import airlinesData from './data/airlines.json';
import type { Airline, Airport, FlightRecord } from './types';

export const AIRPORTS: Airport[] = airportsData as Airport[];
export const AIRLINES: Airline[] = airlinesData as Airline[];

const AIRPORT_MAP = new Map<string, Airport>();
for (const airport of AIRPORTS) {
  AIRPORT_MAP.set(airport.iata.toUpperCase(), airport);
}

const AIRLINE_MAP = new Map<string, Airline>();
for (const airline of AIRLINES) {
  AIRLINE_MAP.set(airline.iata.toUpperCase(), airline);
}

// Ordered / longest-first matching is applied at lookup time so specific names
// like "north goa" or "navi mumbai" win over shorter substrings like "goa" or "mumbai".
const CITY_ALIASES: Record<string, string> = {
  'new delhi': 'DEL',
  'delhi': 'DEL',
  'igi': 'DEL',
  'indira gandhi': 'DEL',
  'indira gandhi international': 'DEL',
  'bangalore': 'BLR',
  'bengaluru': 'BLR',
  'kempegowda': 'BLR',
  'navi mumbai': 'NMI',
  'mumbai': 'BOM',
  'bombay': 'BOM',
  'chhatrapati shivaji': 'BOM',
  'sahar': 'BOM',
  'chennai': 'MAA',
  'madras': 'MAA',
  'kolkata': 'CCU',
  'calcutta': 'CCU',
  'netaji subhas': 'CCU',
  'hyderabad': 'HYD',
  'rajiv gandhi': 'HYD',
  'shamshabad': 'HYD',
  'north goa': 'GOX',
  'manohar': 'GOX',
  'mopa': 'GOX',
  'dabolim': 'GOI',
  'south goa': 'GOI',
  'goa': 'GOI',
  'kochi': 'COK',
  'cochin': 'COK',
  'nedumbassery': 'COK',
  'trivandrum': 'TRV',
  'thiruvananthapuram': 'TRV',
  'varanasi': 'VNS',
  'benares': 'VNS',
  'kashi': 'VNS',
  'prayagraj': 'IXD',
  'allahabad': 'IXD',
  'ayodhya': 'AYJ',
  'maharishi valmiki': 'AYJ',
  'srinagar': 'SXR',
  'leh': 'IXL',
  'ladakh': 'IXL',
  'chandigarh': 'IXC',
  'pune': 'PNQ',
  'poona': 'PNQ',
  'jaipur': 'JAI',
  'lucknow': 'LKO',
  'ahmedabad': 'AMD',
  'guwahati': 'GAU',
  'bagdogra': 'IXB',
  'siliguri': 'IXB',
  'darjeeling': 'IXB',
  'visakhapatnam': 'VTZ',
  'vizag': 'VTZ',
  'coimbatore': 'CJB',
  'calicut': 'CCJ',
  'kozhikode': 'CCJ',
  'mangalore': 'IXE',
  'mangaluru': 'IXE',
  'trichy': 'TRZ',
  'tiruchirappalli': 'TRZ',
  'mysore': 'MYQ',
  'mysuru': 'MYQ',
  'belgaum': 'IXG',
  'belagavi': 'IXG',
  'hubli': 'HBX',
  'hubballi': 'HBX',
  'shimoga': 'RQY',
  'shivamogga': 'RQY',
  'chhatrapati sambhajinagar': 'IXU',
  'aurangabad': 'IXU',
  'durgapur': 'RDP',
  'andal': 'RDP',
  'port blair': 'IXZ',
  'andaman': 'IXZ',
  'dehradun': 'DED',
  'amritsar': 'ATQ',
  'udaipur': 'UDR',
  'jodhpur': 'JDH',
  'bhopal': 'BHO',
  'indore': 'IDR',
  'nagpur': 'NAG',
  'patna': 'PAT',
  'ranchi': 'IXR',
  'raipur': 'RPR',
  'bhubaneswar': 'BBI',
  'madurai': 'IXM',
  'surat': 'STV',
  'vadodara': 'BDQ',
  'baroda': 'BDQ',
  'jammu': 'IXJ',
  'dharamshala': 'DHM',
  'kangra': 'DHM',
  'kullu': 'KUU',
  'manali': 'KUU',
  'bhuntar': 'KUU',
  'shimla': 'SLV',
  'rajkot': 'HSR',
  'hirasar': 'HSR',
  'tuticorin': 'TCR',
  'thoothukudi': 'TCR',
  'itanagar': 'HGI',
  'donyi polo': 'HGI',
  'pakyong': 'PYG',
  'gangtok': 'PYG',
  'dubai': 'DXB',
  'al maktoum': 'DWC',
  'abu dhabi': 'AUH',
  'doha': 'DOH',
  'hamad': 'DOH',
  'muscat': 'MCT',
  'singapore': 'SIN',
  'changi': 'SIN',
  'london heathrow': 'LHR',
  'heathrow': 'LHR',
  'gatwick': 'LGW',
  'stansted': 'STN',
  'luton': 'LTN',
  'london': 'LHR',
  'new york': 'JFK',
  'jfk': 'JFK',
  'newark': 'EWR',
  'laguardia': 'LGA',
  'san francisco': 'SFO',
  'los angeles': 'LAX',
  'chicago': 'ORD',
  'ohare': 'ORD',
  "o'hare": 'ORD',
  'amsterdam': 'AMS',
  'schiphol': 'AMS',
  'paris': 'CDG',
  'charles de gaulle': 'CDG',
  'orly': 'ORY',
  'frankfurt': 'FRA',
  'munich': 'MUC',
  'zurich': 'ZRH',
  'bali': 'DPS',
  'denpasar': 'DPS',
  'bangkok': 'BKK',
  'suvarnabhumi': 'BKK',
  'don mueang': 'DMK',
  'kuala lumpur': 'KUL',
  'hong kong': 'HKG',
  'tokyo narita': 'NRT',
  'narita': 'NRT',
  'haneda': 'HND',
  'tokyo': 'HND',
  'seoul': 'ICN',
  'incheon': 'ICN',
  'sydney': 'SYD',
  'melbourne': 'MEL',
  'toronto': 'YYZ',
  'istanbul': 'IST',
};

const SORTED_ALIAS_ENTRIES = Object.entries(CITY_ALIASES).sort(
  (a, b) => b[0].length - a[0].length,
);

function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getAirport(iata: string): Airport | undefined {
  if (!iata) return undefined;
  return AIRPORT_MAP.get(iata.trim().toUpperCase());
}

export function getAirline(code: string): Airline | undefined {
  if (!code) return undefined;
  return AIRLINE_MAP.get(code.trim().toUpperCase());
}

export function searchAirports(query: string, limit = 15): Airport[] {
  const q = query.trim().toLowerCase();
  if (!q) return AIRPORTS.slice(0, limit);

  const scored: Array<{ airport: Airport; score: number }> = [];

  for (const airport of AIRPORTS) {
    const iata = airport.iata.toLowerCase();
    const city = airport.city.toLowerCase();
    const name = airport.name.toLowerCase();
    const country = airport.country.toLowerCase();

    let score = 0;
    if (iata === q) score = 1000;
    else if (iata.startsWith(q)) score = 800;
    else if (city === q) score = 700;
    else if (city.startsWith(q)) score = 600;
    else if (city.includes(q)) score = 450;
    else if (name.includes(q)) score = 300;
    else if (country.includes(q)) score = 150;

    if (score > 0) {
      scored.push({ airport, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.airport.iata.localeCompare(b.airport.iata);
  });

  return scored.slice(0, limit).map((item) => item.airport);
}

export function findAirportByCityOrName(text: string): Airport | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  if (!trimmed) return undefined;

  if (/^[A-Za-z]{3}$/.test(trimmed)) {
    const direct = getAirport(trimmed);
    if (direct) return direct;
  }

  const parenMatch = trimmed.match(/\(([A-Za-z]{3})\)/);
  if (parenMatch) {
    const byParen = getAirport(parenMatch[1]);
    if (byParen) return byParen;
  }

  const upperTokens = trimmed.match(/\b[A-Z]{3}\b/g);
  if (upperTokens) {
    for (const tok of upperTokens) {
      const found = getAirport(tok);
      if (found) return found;
    }
  }

  const normalized = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return undefined;

  const exactAlias = CITY_ALIASES[normalized];
  if (exactAlias) {
    return getAirport(exactAlias);
  }

  for (const [alias, iata] of SORTED_ALIAS_ENTRIES) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
    if (regex.test(normalized)) {
      return getAirport(iata);
    }
  }

  for (const airport of AIRPORTS) {
    if (airport.city.toLowerCase() === normalized) {
      return airport;
    }
  }

  for (const airport of AIRPORTS) {
    const cityLower = airport.city.toLowerCase();
    if (cityLower.includes(normalized) || normalized.includes(cityLower)) {
      return airport;
    }
  }

  for (const airport of AIRPORTS) {
    if (airport.name.toLowerCase().includes(normalized)) {
      return airport;
    }
  }

  return undefined;
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  if (lat1 === lat2 && lon1 === lon2) return 0;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function kmToMiles(km: number): number {
  return Math.round(km * 0.621371);
}

export function estimateFlightDurationMinutes(distanceKm: number): number {
  if (distanceKm <= 0) return 0;
  return Math.round(32 + (distanceKm / 805) * 60);
}

export function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

function inferAirlineCode(flightNumber?: string): string | undefined {
  if (!flightNumber) return undefined;
  const match = flightNumber.trim().toUpperCase().match(/^([A-Z0-9]{2})\s*-?\s*\d+/);
  return match ? match[1] : undefined;
}

export function enrichFlight(
  partial: Partial<FlightRecord> & {
    origin: string;
    destination: string;
    date: string;
  },
): FlightRecord {
  const origin = partial.origin.trim().toUpperCase();
  const destination = partial.destination.trim().toUpperCase();
  const originAirport = getAirport(origin);
  const destAirport = getAirport(destination);

  let distanceKm =
    partial.distanceKm !== undefined && partial.distanceKm > 0
      ? Math.round(partial.distanceKm)
      : 0;

  if (distanceKm === 0 && origin !== destination && originAirport && destAirport) {
    distanceKm = haversineDistanceKm(
      originAirport.lat,
      originAirport.lon,
      destAirport.lat,
      destAirport.lon,
    );
  }

  const distanceMiles =
    partial.distanceMiles !== undefined && partial.distanceMiles > 0
      ? Math.round(partial.distanceMiles)
      : kmToMiles(distanceKm);

  const airlineCode =
    partial.airlineCode?.trim().toUpperCase() ||
    inferAirlineCode(partial.flightNumber);
  const airline = airlineCode ? getAirline(airlineCode) : undefined;
  const airlineName = partial.airlineName?.trim() || airline?.name;

  const hasExplicitDuration =
    partial.durationMinutes !== undefined && partial.durationMinutes > 0;
  const durationMinutes = hasExplicitDuration
    ? Math.round(partial.durationMinutes!)
    : estimateFlightDurationMinutes(distanceKm);
  const durationEstimated = hasExplicitDuration
    ? partial.durationEstimated ?? false
    : true;

  return {
    id: partial.id || generateUuid(),
    date: partial.date,
    departureTime: partial.departureTime,
    arrivalTime: partial.arrivalTime,
    origin,
    destination,
    airlineCode,
    airlineName,
    flightNumber: partial.flightNumber,
    aircraft: partial.aircraft,
    seat: partial.seat,
    cabin: partial.cabin,
    pnr: partial.pnr,
    passengerName: partial.passengerName,
    durationMinutes,
    durationEstimated,
    distanceKm,
    distanceMiles,
    status: partial.status ?? 'confirmed',
    confidence: partial.confidence ?? 'medium',
    notes: partial.notes,
    isDemo: partial.isDemo,
    sources: partial.sources ?? [],
  };
}
