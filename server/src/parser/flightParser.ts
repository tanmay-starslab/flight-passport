import crypto from 'node:crypto';
import type { FlightRecord, FlightSource } from '../../../shared/types';
import {
  enrichFlight,
  findAirportByCityOrName,
  getAirline,
  getAirport,
} from '../../../shared/airports';

export interface ParseFlightInput {
  html?: string;
  text?: string;
  subject?: string;
  emailDate?: string;
  source: FlightSource;
  defaultTitle?: string;
}

export interface ParseFlightOptions {
  passengerNames: string[];
  filterByPassenger: boolean;
  startDate: string;
}

export interface ParseFlightResult {
  flights: FlightRecord[];
  cancelledPnrs: string[];
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }>;
  skippedOtherPassenger: boolean;
}

export const KNOWN_AIRLINE_CODES = new Set<string>([
  '6E', 'AI', 'IX', 'UK', 'QP', 'SG', 'I5', 'G8', '9I', 'S5',
  'EK', 'QR', 'EY', 'FZ', 'G9', 'WY', 'SV', 'SQ', 'TR', 'TG',
  'FD', 'MH', 'AK', 'CX', 'JL', 'NH', 'KE', 'OZ', 'VN', 'VJ',
  'GA', 'UL', 'BA', 'VS', 'LH', 'LX', 'OS', 'AF', 'KL', 'AZ',
  'IB', 'TP', 'SK', 'AY', 'TK', 'LO', 'EI', 'FR', 'U2', 'UA',
  'AA', 'DL', 'B6', 'WN', 'AS', 'AC', 'QF', 'NZ', 'ET', 'KQ',
  'MS', 'AT',
]);

export const IATA_DENYLIST = new Set<string>([
  'THE', 'FOR', 'AND', 'MAY', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN',
  'INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'PNR', 'TAX', 'GST', 'IST', 'GMT',
  'UTC', 'PDF', 'SMS', 'OTP', 'ALL', 'NEW', 'AIR', 'FLY', 'WAY', 'ONE', 'TWO',
  'DAY', 'HRS', 'MIN', 'SEC', 'BAG', 'NON', 'YES', 'NOT', 'YOU', 'OUR', 'OUT',
  'VIA', 'PER', 'FEE', 'PAY', 'NET', 'WEB', 'APP', 'KEY', 'IDN', 'DOB', 'END',
  'MAP', 'GET', 'SET', 'REF', 'RES', 'DEP', 'ARR', 'ETA', 'ETD', 'STD', 'STA',
  'PAX', 'ADT', 'CHD', 'INF', 'ECO', 'BIZ', 'MAX', 'LOW', 'TOP', 'NOW', 'DUE',
  'SEE', 'USE', 'ADD', 'RUN', 'CAR', 'BUS', 'CAB', 'HOT', 'HTL', 'OWN', 'AVG',
  'EXT', 'TEL', 'FAX', 'URL', 'FAQ', 'TOS', 'VIP', 'AGE', 'SEX', 'MRS', 'MR',
  'MS', 'DR', 'JAN', 'FEB', 'MAR', 'APR', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT',
  'NOV', 'DEC', 'AM', 'PM', 'NO', 'ID', 'TO', 'FROM', 'AT', 'ON', 'BY', 'IN',
]);

const PNR_DENYLIST = new Set<string>([
  'DETAIL', 'FLIGHT', 'STATUS', 'TICKET', 'ONLINE', 'RETURN', 'CANCEL',
  'NUMBER', 'BOOKED', 'AMOUNT', 'SEARCH', 'CHANGE', 'DEPART', 'ARRIVE',
  'TRAVEL', 'DIRECT', 'INDIGO', 'BOARDING', 'CHECKIN', 'REFUND', 'MANAGE',
  'EMAILS', 'POLICY', 'CHARGES',
]);

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function makeFlightId(
  date: string,
  origin: string,
  destination: string,
  flightNumber?: string,
  pnr?: string
): string {
  const seed = `${date}|${origin}|${destination}|${flightNumber || ''}|${pnr || ''}`;
  return `fp_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 14)}`;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rarr;|&#8594;|&#x2192;/gi, '→')
    .replace(/&ndash;|&#8211;/gi, '-')
    .replace(/&mdash;|&#8212;/gi, '-')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));
}

function htmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
      .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/section|\/article)\b[^>]*>/gi, '\n')
      .replace(/<(?:td|th)\b[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\r?\n\s*\r?\n+/g, '\n')
    .trim();
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function toIsoDate(year: number, month: number, day: number): string | undefined {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseIsoTimestamp(val?: string): {
  date?: string;
  time?: string;
  epochMs?: number;
} {
  if (!val || typeof val !== 'string') return {};
  const trimmed = val.trim();
  const m =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/.exec(trimmed);
  if (m) {
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    const time = m[4] && m[5] ? `${m[4]}:${m[5]}` : undefined;
    const parsed = Date.parse(trimmed);
    return {
      date,
      time,
      epochMs: Number.isNaN(parsed) ? undefined : parsed,
    };
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    return {
      date: d.toISOString().slice(0, 10),
      time: d.toISOString().slice(11, 16),
      epochMs: parsed,
    };
  }
  return {};
}

function normalizeTime24(raw: string): string | undefined {
  const m = /\b(\d{1,2}):(\d{2})\s*(AM|PM)?\b/i.exec(raw.trim());
  if (!m) return undefined;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  if (mm < 0 || mm > 59) return undefined;
  const ampm = m[3]?.toUpperCase();
  if (ampm === 'PM' && hh < 12) hh += 12;
  if (ampm === 'AM' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23) return undefined;
  return `${pad2(hh)}:${pad2(mm)}`;
}

function computeMinutesBetween(depTime?: string, arrTime?: string): number | undefined {
  if (!depTime || !arrTime) return undefined;
  const [dh, dm] = depTime.split(':').map(Number);
  const [ah, am] = arrTime.split(':').map(Number);
  if ([dh, dm, ah, am].some(Number.isNaN)) return undefined;
  let diff = ah * 60 + am - (dh * 60 + dm);
  if (diff < 0) diff += 1440;
  if (diff >= 25 && diff <= 1200) return diff;
  return undefined;
}

function isValidIata(code: string, explicitContext: boolean): boolean {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{3}$/.test(upper)) return false;
  if (!explicitContext && IATA_DENYLIST.has(upper)) return false;
  return Boolean(getAirport(upper));
}

function extractPnrs(text: string): string[] {
  const pnrs: string[] = [];
  const pnrRegex =
    /\b(?:PNR|Booking\s*(?:Reference|Ref|ID)|Confirmation\s*(?:Code|Number|No\.?)|Record\s*Locator|Itinerary\s*Ref(?:erence)?|Airline\s*PNR)\b(?:\s*\([^)]{1,12}\))?(?:\s*[:#\-]\s*|\s+)([A-Z0-9]{6})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = pnrRegex.exec(text)) !== null) {
    const candidate = m[1].toUpperCase();
    if (!PNR_DENYLIST.has(candidate) && /[A-Z]/.test(candidate)) {
      if (!pnrs.includes(candidate)) pnrs.push(candidate);
    }
  }
  return pnrs;
}

const TITLE_WORDS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'master', 'mstr', 'prof']);

function tokenizeName(raw: string): string[] {
  let s = raw.trim();
  // Convert LAST/FIRST or LAST, FIRST into ordered words
  if (/^[A-Za-z]+\/[A-Za-z]+/.test(s)) {
    const [last, rest] = s.split('/', 2);
    s = `${rest} ${last}`;
  } else if (s.includes(',')) {
    const [last, rest] = s.split(',', 2);
    s = `${rest} ${last}`;
  }

  return s
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !TITLE_WORDS.has(tok));
}

export function matchesPassengerName(
  candidateRaw: string,
  configuredNames: string[]
): boolean {
  const candTokens = tokenizeName(candidateRaw);
  if (candTokens.length === 0) return false;

  for (const cfg of configuredNames) {
    const cfgTokens = tokenizeName(cfg);
    if (cfgTokens.length === 0) continue;

    // Exact token set match (in any order)
    if (
      cfgTokens.every((t) => candTokens.includes(t)) ||
      candTokens.every((t) => cfgTokens.includes(t))
    ) {
      return true;
    }

    // Initial + surname match: e.g. "T. Singh" vs "Tanmay Singh"
    if (candTokens.length >= 2 && cfgTokens.length >= 2) {
      const candLast = candTokens[candTokens.length - 1];
      const cfgLast = cfgTokens[cfgTokens.length - 1];
      const candFirst = candTokens[0];
      const cfgFirst = cfgTokens[0];
      if (candLast === cfgLast) {
        if (
          (candFirst.length === 1 && cfgFirst.startsWith(candFirst)) ||
          (cfgFirst.length === 1 && candFirst.startsWith(cfgFirst))
        ) {
          return true;
        }
      }
      // Also handle LAST/FIRST where tokens might still be reversed if not caught
      if (
        candTokens[0] === cfgLast &&
        candTokens[candTokens.length - 1].startsWith(cfgFirst[0])
      ) {
        return true;
      }
    }
  }
  return false;
}

const PASSENGER_JUNK_WORDS = new Set([
  'details', 'information', 'adult', 'adults', 'child', 'infant', 'name',
  'type', 'seat', 'meal', 'baggage', 'status', 'pnr', 'flight', 'booking',
  'summary', 'receipt', 'invoice', 'tax', 'gst', 'fare',
]);

function extractExplicitPassengerNames(text: string): string[] {
  const found: string[] = [];

  const labelRegex =
    /(?:Passenger\s*Name|Name\s*of\s*Passenger|Traveller\s*Name|Traveler\s*Name|Passenger|Traveller|Traveler|Guest\s*Name|Guest|Pax\s*Name|Pax|Booked\s*for)\s*[:\-]\s*([A-Za-z][A-Za-z\s.,/'-]{2,60}?)(?=\r?\n|\s{2,}|Seat|PNR|Meal|Baggage|Age|Gender|Ticket|$)/gim;

  let m: RegExpExecArray | null;
  while ((m = labelRegex.exec(text)) !== null) {
    const raw = m[1].trim();
    const tokens = tokenizeName(raw);
    if (
      tokens.length >= 1 &&
      tokens.length <= 5 &&
      !tokens.every((t) => PASSENGER_JUNK_WORDS.has(t))
    ) {
      if (!found.includes(raw)) found.push(raw);
    }
  }

  // GDS format: LAST/FIRST or LAST/FIRST MR
  const slashRegex = /\b([A-Z]{2,20})\/([A-Z]{2,20})(?:\s+(MR|MRS|MS|MISS|DR|MSTR))?\b/g;
  while ((m = slashRegex.exec(text)) !== null) {
    const left = m[1];
    const right = m[2];
    const hasTitle = Boolean(m[3]);
    // Avoid airport/airport like DEL/BLR or common pairs unless title is present
    if (
      !hasTitle &&
      ((left.length === 3 && getAirport(left)) ||
        (right.length === 3 && getAirport(right)))
    ) {
      continue;
    }
    const candidate = `${left}/${right}${m[3] ? ` ${m[3]}` : ''}`;
    if (!found.includes(candidate)) found.push(candidate);
  }

  return found;
}

function detectCancellation(text: string): boolean {
  const cancelRegex =
    /\b(?:booking\s+(?:has\s+been\s+)?cancell?ed|flight\s+(?:has\s+been\s+)?cancell?ed|ticket\s+(?:has\s+been\s+)?cancell?ed|itinerary\s+(?:has\s+been\s+)?cancell?ed|reservation\s+(?:has\s+been\s+)?cancell?ed|cancellation\s+confirmation|refund\s+(?:has\s+been\s+)?initiated|successfully\s+cancell?ed)\b/i;
  return cancelRegex.test(text);
}

interface JsonLdExtraction {
  flights: FlightRecord[];
  cancelledPnrs: string[];
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }>;
  passengerNames: string[];
}

function extractJsonLdFlights(
  html: string,
  source: FlightSource,
  startDate: string
): JsonLdExtraction {
  const flights: FlightRecord[] = [];
  const cancelledPnrs: string[] = [];
  const cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];
  const passengerNames: string[] = [];

  const scriptRegex =
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  const visitNode = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visitNode(item);
      return;
    }

    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      visitNode(obj['@graph']);
    }

    const rawType = obj['@type'];
    const types = Array.isArray(rawType) ? rawType : [rawType];
    const isFlightReservation = types.some(
      (t) => typeof t === 'string' && t.toLowerCase().includes('flightreservation')
    );

    if (isFlightReservation) {
      const pnr =
        typeof obj.reservationNumber === 'string'
          ? obj.reservationNumber.trim().toUpperCase()
          : undefined;
      const statusStr =
        typeof obj.reservationStatus === 'string' ? obj.reservationStatus : '';
      const isCancelled = /cancel/i.test(statusStr);

      const underName = obj.underName as Record<string, unknown> | undefined;
      const paxName =
        typeof underName?.name === 'string' ? underName.name.trim() : undefined;
      if (paxName && !passengerNames.includes(paxName)) {
        passengerNames.push(paxName);
      }

      const resForRaw = obj.reservationFor;
      const legs = Array.isArray(resForRaw) ? resForRaw : resForRaw ? [resForRaw] : [];

      for (const legRaw of legs) {
        if (!legRaw || typeof legRaw !== 'object') continue;
        const leg = legRaw as Record<string, unknown>;
        const depAirport = leg.departureAirport as Record<string, unknown> | undefined;
        const arrAirport = leg.arrivalAirport as Record<string, unknown> | undefined;
        const origin =
          typeof depAirport?.iataCode === 'string'
            ? depAirport.iataCode.trim().toUpperCase()
            : '';
        const destination =
          typeof arrAirport?.iataCode === 'string'
            ? arrAirport.iataCode.trim().toUpperCase()
            : '';

        if (!isValidIata(origin, true) || !isValidIata(destination, true)) continue;
        if (origin === destination) continue;

        const depParsed = parseIsoTimestamp(
          typeof leg.departureTime === 'string' ? leg.departureTime : undefined
        );
        const arrParsed = parseIsoTimestamp(
          typeof leg.arrivalTime === 'string' ? leg.arrivalTime : undefined
        );
        const date = depParsed.date;
        if (!date) continue;

        if (isCancelled) {
          if (pnr && !cancelledPnrs.includes(pnr)) cancelledPnrs.push(pnr);
          cancelledRoutes.push({ origin, destination, date });
          continue;
        }

        if (startDate && date < startDate) continue;

        const airlineObj = leg.airline as Record<string, unknown> | undefined;
        let airlineCode =
          typeof airlineObj?.iataCode === 'string'
            ? airlineObj.iataCode.trim().toUpperCase()
            : undefined;
        const rawFlightNum =
          typeof leg.flightNumber === 'string' ? leg.flightNumber.trim().toUpperCase() : undefined;
        let flightNumber = rawFlightNum;
        if (airlineCode && rawFlightNum && !rawFlightNum.startsWith(airlineCode)) {
          flightNumber = `${airlineCode} ${rawFlightNum}`;
        } else if (!airlineCode && rawFlightNum) {
          const fnMatch = /^([A-Z0-9]{2})\s*-?\s*(\d{1,4})$/.exec(rawFlightNum);
          if (fnMatch && KNOWN_AIRLINE_CODES.has(fnMatch[1])) {
            airlineCode = fnMatch[1];
            flightNumber = `${fnMatch[1]} ${fnMatch[2]}`;
          }
        }

        let durationMinutes: number | undefined;
        if (depParsed.epochMs !== undefined && arrParsed.epochMs !== undefined) {
          const mins = Math.round((arrParsed.epochMs - depParsed.epochMs) / 60000);
          if (mins >= 25 && mins <= 1200) {
            durationMinutes = mins;
          }
        }
        if (!durationMinutes) {
          durationMinutes = computeMinutesBetween(depParsed.time, arrParsed.time);
        }

        const flight = enrichFlight({
          id: makeFlightId(date, origin, destination, flightNumber, pnr),
          date,
          departureTime: depParsed.time,
          arrivalTime: arrParsed.time,
          origin,
          destination,
          airlineCode,
          flightNumber,
          pnr,
          passengerName: paxName,
          durationMinutes: durationMinutes ?? 0,
          durationEstimated: durationMinutes ? false : true,
          status: 'confirmed',
          confidence: 'high',
          isDemo: false,
          sources: [source],
        });
        flights.push(flight);
      }

      if (isCancelled && pnr && !cancelledPnrs.includes(pnr)) {
        cancelledPnrs.push(pnr);
      }
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object' && val !== obj['@graph']) {
        visitNode(val);
      }
    }
  };

  while ((match = scriptRegex.exec(html)) !== null) {
    const rawJson = match[1].trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      visitNode(parsed);
    } catch {
      // Ignore malformed JSON-LD block
    }
  }

  return { flights, cancelledPnrs, cancelledRoutes, passengerNames };
}

interface LineDate {
  lineIdx: number;
  date: string;
}

function extractLineDates(lines: string[], fallbackEmailDate?: string): LineDate[] {
  const results: LineDate[] = [];
  const fallbackYear =
    fallbackEmailDate && /^\d{4}/.test(fallbackEmailDate)
      ? Number(fallbackEmailDate.slice(0, 4))
      : undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // YYYY-MM-DD
    const isoRegex = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
    let m: RegExpExecArray | null;
    while ((m = isoRegex.exec(line)) !== null) {
      const d = toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
      if (d) results.push({ lineIdx: i, date: d });
    }

    // DD MMM YYYY or DD MMMM YYYY (with optional st/nd/rd/th)
    const dmyTextRegex =
      /\b(\d{1,2})(?:st|nd|rd|th)?[\s,/-]+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s*,?\s*'?(\d{2,4})\b/gi;
    while ((m = dmyTextRegex.exec(line)) !== null) {
      const day = Number(m[1]);
      const month = MONTH_MAP[m[2].toLowerCase()];
      let year = Number(m[3]);
      if (year < 100) year += 2000;
      const d = month ? toIsoDate(year, month, day) : undefined;
      if (d) results.push({ lineIdx: i, date: d });
    }

    // MMM DD, YYYY
    const mdyTextRegex =
      /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\s*,\s*(\d{4})\b/gi;
    while ((m = mdyTextRegex.exec(line)) !== null) {
      const month = MONTH_MAP[m[1].toLowerCase()];
      const day = Number(m[2]);
      const year = Number(m[3]);
      const d = month ? toIsoDate(year, month, day) : undefined;
      if (d) results.push({ lineIdx: i, date: d });
    }

    // DD/MM/YYYY or DD-MM-YYYY
    const numericDmyRegex = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g;
    while ((m = numericDmyRegex.exec(line)) !== null) {
      const first = Number(m[1]);
      const second = Number(m[2]);
      const year = Number(m[3]);
      // Prefer DD/MM/YYYY unless second > 12 (MM/DD/YYYY)
      const d =
        second <= 12
          ? toIsoDate(year, second, first)
          : toIsoDate(year, first, second);
      if (d) results.push({ lineIdx: i, date: d });
    }

    // DD MMM without year (when emailDate exists)
    if (fallbackYear && !/\b\d{4}\b/.test(line)) {
      const shortDmRegex =
        /\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/gi;
      while ((m = shortDmRegex.exec(line)) !== null) {
        const day = Number(m[1]);
        const month = MONTH_MAP[m[2].toLowerCase()];
        const d = month ? toIsoDate(fallbackYear, month, day) : undefined;
        if (d) results.push({ lineIdx: i, date: d });
      }
    }
  }

  return results;
}

function findNearestDate(
  lineIdx: number,
  lineDates: LineDate[],
  fallbackDate?: string
): string | undefined {
  if (lineDates.length === 0) return fallbackDate;
  // Prefer same line or earlier lines within 6 lines, else closest within 8 lines, else first doc date
  let best: LineDate | undefined;
  let bestScore = Infinity;
  for (const ld of lineDates) {
    const diff = lineIdx - ld.lineIdx;
    const dist = Math.abs(diff);
    // Slightly prefer date on or before the leg line
    const score = diff >= 0 ? dist : dist + 0.5;
    if (score < bestScore) {
      bestScore = score;
      best = ld;
    }
  }
  return best?.date || fallbackDate;
}

function extractFlightNumberNear(
  lines: string[],
  lineIdx: number
): { airlineCode?: string; flightNumber?: string } {
  const offsets = [0, -1, 1, -2, 2, 3];
  const fnRegex = /\b([A-Z0-9]{2})\s*-?\s*(\d{2,4})\b/g;

  for (const offset of offsets) {
    const idx = lineIdx + offset;
    if (idx < 0 || idx >= lines.length) continue;
    // Exclude aircraft codes like A320, A321, B737, B787
    const cleaned = lines[idx].replace(/\b(?:A3[123458]\d|B7[345678]\d)\b/gi, ' ');
    fnRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = fnRegex.exec(cleaned)) !== null) {
      const prefix = m[1].toUpperCase();
      const num = m[2];
      if (KNOWN_AIRLINE_CODES.has(prefix)) {
        return {
          airlineCode: prefix,
          flightNumber: `${prefix} ${num}`,
        };
      }
    }
  }
  return {};
}

function extractTimesNear(
  lines: string[],
  lineIdx: number
): { departureTime?: string; arrivalTime?: string } {
  const offsets = [0, 1, -1, 2, 3];
  const timeRegex = /\b(\d{1,2}:\d{2}(?:\s*(?:AM|PM))?)\b/gi;
  const times: string[] = [];

  for (const offset of offsets) {
    const idx = lineIdx + offset;
    if (idx < 0 || idx >= lines.length) continue;
    timeRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = timeRegex.exec(lines[idx])) !== null) {
      const norm = normalizeTime24(m[1]);
      if (norm && !times.includes(norm)) {
        times.push(norm);
        if (times.length >= 2) {
          return { departureTime: times[0], arrivalTime: times[1] };
        }
      }
    }
  }
  return {
    departureTime: times[0],
    arrivalTime: times[1],
  };
}

function extractMetadataNear(
  lines: string[],
  lineIdx: number
): { aircraft?: string; seat?: string; cabin?: string } {
  const start = Math.max(0, lineIdx - 2);
  const end = Math.min(lines.length - 1, lineIdx + 4);
  const slice = lines.slice(start, end + 1).join(' ');

  const acMatch =
    /\b((?:Airbus\s*)?A3(?:18|19|20|21|30|40|50|80)(?:\s*neo)?|(?:Boeing\s*)?B?7(?:37|47|57|67|77|87)(?:-\d{3}|MAX\s*\d?)?|ATR\s*72(?:-\d{3})?|Embraer\s*E?\d{3})\b/i.exec(
      slice
    );
  const seatMatch = /\bSeat(?:\s*No\.?)?\s*[:\-]?\s*(\d{1,2}[A-F])\b/i.exec(slice);
  const cabinMatch = /\b(Premium\s+Economy|Business\s+Class|First\s+Class|Economy|Business|First)\b/i.exec(
    slice
  );

  return {
    aircraft: acMatch ? acMatch[1].replace(/\s+/g, ' ').trim() : undefined,
    seat: seatMatch ? seatMatch[1].toUpperCase() : undefined,
    cabin: cabinMatch ? cabinMatch[1].replace(/\s+Class$/i, '').trim() : undefined,
  };
}

interface ExtractedRouteLeg {
  lineIdx: number;
  origin: string;
  destination: string;
}

function extractRouteLegs(lines: string[]): ExtractedRouteLeg[] {
  const legs: ExtractedRouteLeg[] = [];
  const seenAtLine = new Set<string>();

  const addLeg = (lineIdx: number, origin: string, destination: string) => {
    const o = origin.toUpperCase();
    const d = destination.toUpperCase();
    if (o === d) return;
    const key = `${lineIdx}|${o}|${d}`;
    if (!seenAtLine.has(key)) {
      seenAtLine.add(key);
      legs.push({ lineIdx, origin: o, destination: d });
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Pattern 1: Parenthesized airports with arrow/to/dash: "New Delhi (DEL) → Bengaluru (BLR)"
    const parenPairRegex =
      /\(([A-Z]{3})\)\s*[^()]{0,45}?(?:→|➔|➜|➝|➞|->|-->|—|–|-|\bto\b)\s*[^()]{0,45}?\(([A-Z]{3})\)/g;
    let m: RegExpExecArray | null;
    let matchedParenOnLine = false;
    while ((m = parenPairRegex.exec(line)) !== null) {
      if (isValidIata(m[1], true) && isValidIata(m[2], true)) {
        addLeg(i, m[1], m[2]);
        matchedParenOnLine = true;
      }
    }

    // Pattern 2: Explicit flight-leg pattern: "DEL → BLR", "DEL - BLR", "DEL to BLR"
    if (!matchedParenOnLine) {
      const explicitLegRegex =
        /\b([A-Z]{3})\s*(?:→|➔|➜|➝|➞|->|-->|—|–|-|\bto\b)\s*([A-Z]{3})\b/g;
      while ((m = explicitLegRegex.exec(line)) !== null) {
        if (isValidIata(m[1], true) && isValidIata(m[2], true)) {
          addLeg(i, m[1], m[2]);
        }
      }
    }

    // Pattern 3: "From: ... DEL ... To: ... BLR" on same line or next 2 lines
    const windowText = lines.slice(i, Math.min(lines.length, i + 3)).join(' ');
    const fromToRegex =
      /\bFrom\s*[:\-]\s*([^\n]{2,40}?)\bTo\s*[:\-]\s*([^\n]{2,40})/i;
    const ft = fromToRegex.exec(windowText);
    if (ft) {
      const origCode =
        /\(([A-Z]{3})\)|\b([A-Z]{3})\b/.exec(ft[1])?.[1] ||
        /\b([A-Z]{3})\b/.exec(ft[1])?.[1] ||
        findAirportByCityOrName(ft[1])?.iata;
      const destCode =
        /\(([A-Z]{3})\)|\b([A-Z]{3})\b/.exec(ft[2])?.[1] ||
        /\b([A-Z]{3})\b/.exec(ft[2])?.[1] ||
        findAirportByCityOrName(ft[2])?.iata;
      if (
        origCode &&
        destCode &&
        isValidIata(origCode, true) &&
        isValidIata(destCode, true)
      ) {
        addLeg(i, origCode, destCode);
      }
    }

    // Pattern 4: Two adjacent lines with single parenthesized airport each: "Delhi (DEL)" then "Mumbai (BOM)"
    if (!matchedParenOnLine && i + 1 < lines.length) {
      const singleParen1 = /\(([A-Z]{3})\)/.exec(line);
      const singleParen2 = /\(([A-Z]{3})\)/.exec(lines[i + 1]);
      if (
        singleParen1 &&
        singleParen2 &&
        isValidIata(singleParen1[1], true) &&
        isValidIata(singleParen2[1], true) &&
        singleParen1[1] !== singleParen2[1]
      ) {
        // Ensure neither line already has a second paren code
        const all1 = line.match(/\([A-Z]{3}\)/g) || [];
        const all2 = lines[i + 1].match(/\([A-Z]{3}\)/g) || [];
        if (all1.length === 1 && all2.length === 1) {
          addLeg(i, singleParen1[1], singleParen2[1]);
        }
      }
    }

    // Pattern 5: City-name phrase like "Flight from Delhi to Bengaluru"
    const cityPhrase =
      /\b(?:flight\s+(?:from\s+)?)?([A-Za-z][A-Za-z\s]{2,24}?)\s+(?:to|→|->)\s+([A-Za-z][A-Za-z\s]{2,24}?)(?:\s*\(|\s*,|\s*$)/i.exec(
        line
      );
    if (cityPhrase) {
      const origAp = findAirportByCityOrName(cityPhrase[1].trim());
      const destAp = findAirportByCityOrName(cityPhrase[2].trim());
      if (origAp && destAp && origAp.iata !== destAp.iata) {
        addLeg(i, origAp.iata, destAp.iata);
      }
    }
  }

  // Filter out overlapping duplicates at nearby lines with same route & date context
  return legs;
}

export function parseFlightDocument(
  input: ParseFlightInput,
  options: ParseFlightOptions
): ParseFlightResult {
  const emailIso = parseIsoTimestamp(input.emailDate).date;
  const cancelledPnrs: string[] = [];
  const cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];

  // Layer 1: Schema.org JSON-LD
  const jsonLd = input.html
    ? extractJsonLdFlights(input.html, input.source, options.startDate)
    : { flights: [], cancelledPnrs: [], cancelledRoutes: [], passengerNames: [] };

  for (const pnr of jsonLd.cancelledPnrs) {
    if (!cancelledPnrs.includes(pnr)) cancelledPnrs.push(pnr);
  }
  cancelledRoutes.push(...jsonLd.cancelledRoutes);

  // Build normalized text
  const htmlText = input.html ? htmlToText(input.html) : '';
  const plainText = input.text ? decodeHtmlEntities(input.text).trim() : '';
  const bodyText =
    plainText.length >= 40
      ? plainText
      : htmlText.length > plainText.length
        ? htmlText
        : plainText;

  const combinedText = [input.subject, input.defaultTitle, bodyText]
    .filter(Boolean)
    .join('\n')
    .trim();

  const pnrs = extractPnrs(combinedText);

  // Layer 2: Cancellation Detection
  const isCancelledDoc = detectCancellation(combinedText);
  if (isCancelledDoc) {
    for (const pnr of pnrs) {
      if (!cancelledPnrs.includes(pnr)) cancelledPnrs.push(pnr);
    }
    const cancelLines = combinedText.split(/\r?\n/);
    const cancelDates = extractLineDates(cancelLines, emailIso);
    const cancelLegs = extractRouteLegs(cancelLines);
    for (const leg of cancelLegs) {
      const date = findNearestDate(leg.lineIdx, cancelDates, emailIso);
      cancelledRoutes.push({
        origin: leg.origin,
        destination: leg.destination,
        date,
      });
    }
    return {
      flights: [],
      cancelledPnrs,
      cancelledRoutes,
      skippedOtherPassenger: false,
    };
  }

  // Layer 3: Passenger Name Filter
  const explicitPassengers = [
    ...jsonLd.passengerNames,
    ...extractExplicitPassengerNames(combinedText),
  ];
  let matchedPassenger: string | undefined;

  if (options.filterByPassenger && options.passengerNames.length > 0) {
    if (explicitPassengers.length > 0) {
      matchedPassenger = explicitPassengers.find((p) =>
        matchesPassengerName(p, options.passengerNames)
      );
      if (!matchedPassenger) {
        return {
          flights: [],
          cancelledPnrs,
          cancelledRoutes,
          skippedOtherPassenger: true,
        };
      }
    }
  } else if (explicitPassengers.length > 0) {
    matchedPassenger = explicitPassengers[0];
  }

  if (jsonLd.flights.length > 0) {
    const filteredJsonLd = jsonLd.flights.map((f) => ({
      ...f,
      passengerName: f.passengerName || matchedPassenger,
      pnr: f.pnr || pnrs[0],
    }));
    return {
      flights: filteredJsonLd,
      cancelledPnrs,
      cancelledRoutes,
      skippedOtherPassenger: false,
    };
  }

  // Layer 4: Structured Text / PDF / Email / Calendar Itinerary Extractor
  const extractFromText = (textSource: string): FlightRecord[] => {
    const lines = textSource
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    const lineDates = extractLineDates(lines, emailIso);
    const legs = extractRouteLegs(lines);
    const extracted: FlightRecord[] = [];
    const seenLegKeys = new Set<string>();

    for (const leg of legs) {
      const date = findNearestDate(leg.lineIdx, lineDates, emailIso);
      if (!date) continue;
      if (options.startDate && date < options.startDate) continue;

      const { airlineCode, flightNumber } = extractFlightNumberNear(lines, leg.lineIdx);
      const { departureTime, arrivalTime } = extractTimesNear(lines, leg.lineIdx);
      const { aircraft, seat, cabin } = extractMetadataNear(lines, leg.lineIdx);

      const dedupKey = `${date}|${leg.origin}|${leg.destination}|${flightNumber || ''}`;
      if (seenLegKeys.has(dedupKey)) continue;
      seenLegKeys.add(dedupKey);

      const durationMinutes = computeMinutesBetween(departureTime, arrivalTime);
      const pnr = pnrs[0];
      const airline = airlineCode ? getAirline(airlineCode) : undefined;

      const confidence: FlightRecord['confidence'] =
        flightNumber && (pnr || departureTime)
          ? 'high'
          : flightNumber || pnr || departureTime
            ? 'medium'
            : 'low';

      const record = enrichFlight({
        id: makeFlightId(date, leg.origin, leg.destination, flightNumber, pnr),
        date,
        departureTime,
        arrivalTime,
        origin: leg.origin,
        destination: leg.destination,
        airlineCode,
        airlineName: airline?.name,
        flightNumber,
        aircraft,
        seat,
        cabin,
        pnr,
        passengerName: matchedPassenger,
        durationMinutes: durationMinutes ?? 0,
        durationEstimated: durationMinutes ? false : true,
        status: 'confirmed',
        confidence,
        isDemo: false,
        sources: [input.source],
      });

      extracted.push(record);
    }

    // If a summary leg (e.g. from subject) has no flightNumber on the same (date, origin, destination)
    // as a detailed leg that does have a flightNumber, keep only the detailed leg(s).
    const detailedKeys = new Set(
      extracted
        .filter((f) => Boolean(f.flightNumber))
        .map((f) => `${f.date}|${f.origin}|${f.destination}`)
    );
    return extracted.filter(
      (f) => f.flightNumber || !detailedKeys.has(`${f.date}|${f.origin}|${f.destination}`)
    );
  };

  let flights = extractFromText(combinedText);
  if (flights.length === 0 && htmlText && bodyText !== htmlText) {
    const htmlCombined = [input.subject, input.defaultTitle, htmlText]
      .filter(Boolean)
      .join('\n');
    flights = extractFromText(htmlCombined);
  }

  return {
    flights,
    cancelledPnrs,
    cancelledRoutes,
    skippedOtherPassenger: false,
  };
}
