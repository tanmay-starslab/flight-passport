import crypto from 'node:crypto';
import { simpleParser } from 'mailparser';
import { extractText } from 'unpdf';
import type {
  AppSettings,
  FlightRecord,
  FlightSource,
} from '../../../shared/types';
import { enrichFlight, getAirport } from '../../../shared/airports';
import { deduplicateAndApplyCancellations } from './dedup';
import { parseFlightDocument, type ParseFlightOptions } from './flightParser';
import { isMapsTimelineJson, parseMapsTimeline } from './mapsTimeline';

export interface UploadedFileInput {
  originalname: string;
  buffer: Buffer;
  mimetype: string;
}

export interface FileImportResult {
  flights: FlightRecord[];
  cancelledPnrs: string[];
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }>;
  duplicatesMerged: number;
  skippedCancelled: number;
  skippedOtherPassenger: number;
  filesProcessed: number;
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  const result = await extractText(new Uint8Array(buffer), { mergePages: true });
  const raw = result.text as unknown;
  if (Array.isArray(raw)) {
    return raw.join('\n');
  }
  return typeof raw === 'string' ? raw : '';
}

function parseIcsTimestamp(val?: string): {
  date?: string;
  time?: string;
  epochMs?: number;
} {
  if (!val) return {};
  const cleaned = val.trim();
  // YYYYMMDDTHHMMSSZ or YYYYMMDDTHHMMSS
  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(cleaned);
  if (dtMatch) {
    const [, y, mo, d, h, mi, s = '00', z] = dtMatch;
    if (z) {
      const epoch = Date.UTC(
        Number(y),
        Number(mo) - 1,
        Number(d),
        Number(h),
        Number(mi),
        Number(s)
      );
      const iso = new Date(epoch).toISOString();
      return {
        date: iso.slice(0, 10),
        time: iso.slice(11, 16),
        epochMs: epoch,
      };
    }
    const epoch = Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(s)
    );
    return {
      date: `${y}-${mo}-${d}`,
      time: `${h}:${mi}`,
      epochMs: epoch,
    };
  }
  // YYYYMMDD
  const dMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(cleaned);
  if (dMatch) {
    return { date: `${dMatch[1]}-${dMatch[2]}-${dMatch[3]}` };
  }
  return {};
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

export function parseIcsContent(
  icsContent: string,
  source: FlightSource,
  options: ParseFlightOptions
) {
  const unfolded = icsContent.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const flights: FlightRecord[] = [];
  const cancelledPnrs: string[] = [];
  const cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];
  let skippedOtherPassenger = 0;

  let inEvent = false;
  let props: Record<string, string> = {};

  const flushEvent = () => {
    const summary = unescapeIcsText(props.SUMMARY || '');
    const description = unescapeIcsText(props.DESCRIPTION || '');
    const location = unescapeIcsText(props.LOCATION || '');
    const start = parseIcsTimestamp(props.DTSTART);
    const end = parseIcsTimestamp(props.DTEND);

    if (!summary && !description) return;

    const combinedText = [summary, location, description].filter(Boolean).join('\n');
    const parsed = parseFlightDocument(
      {
        text: combinedText,
        subject: summary,
        emailDate: start.date,
        source,
        defaultTitle: summary,
      },
      options
    );

    if (parsed.skippedOtherPassenger) {
      skippedOtherPassenger += 1;
    }
    cancelledPnrs.push(...parsed.cancelledPnrs);
    cancelledRoutes.push(...parsed.cancelledRoutes);

    let eventDuration: number | undefined;
    if (start.epochMs !== undefined && end.epochMs !== undefined) {
      const mins = Math.round((end.epochMs - start.epochMs) / 60000);
      if (mins >= 25 && mins <= 1200) {
        eventDuration = mins;
      }
    }

    for (const f of parsed.flights) {
      const merged = enrichFlight({
        ...f,
        date: start.date || f.date,
        departureTime: f.departureTime || start.time,
        arrivalTime: f.arrivalTime || end.time,
        durationMinutes:
          !f.durationEstimated && f.durationMinutes > 0
            ? f.durationMinutes
            : eventDuration ?? f.durationMinutes,
        durationEstimated:
          !f.durationEstimated && f.durationMinutes > 0
            ? false
            : eventDuration
              ? false
              : f.durationEstimated,
      });
      if (!options.startDate || merged.date >= options.startDate) {
        flights.push(merged);
      }
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === 'BEGIN:VEVENT') {
      inEvent = true;
      props = {};
      continue;
    }
    if (trimmed === 'END:VEVENT') {
      if (inEvent) flushEvent();
      inEvent = false;
      props = {};
      continue;
    }
    if (!inEvent) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawKey = line.slice(0, colonIdx).split(';')[0].toUpperCase();
    const val = line.slice(colonIdx + 1);
    props[rawKey] = props[rawKey] ? `${props[rawKey]}\n${val}` : val;
  }

  return { flights, cancelledPnrs, cancelledRoutes, skippedOtherPassenger };
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r') {
        // ignore CR
      } else if (ch === '\n') {
        row.push(field.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function extractIataCode(rawVal: string): string {
  const s = (rawVal || '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(s)) return s;
  // Support Flighty / MyFlightRadar24 cells like "Indira Gandhi Intl (DEL)" or "DEL / VIDP"
  const parenMatch = s.match(/\(([A-Z]{3})\)/);
  if (parenMatch && getAirport(parenMatch[1])) return parenMatch[1];
  const slashMatch = s.match(/^([A-Z]{3})\s*[/\-–]/);
  if (slashMatch && getAirport(slashMatch[1])) return slashMatch[1];
  return s.slice(0, 3);
}

function parseDurationCell(rawVal: string): number {
  const s = (rawVal || '').trim();
  if (!s) return 0;
  const num = Number(s);
  if (Number.isFinite(num) && num > 0) return Math.round(num);
  // HH:MM or HH:MM:SS (MyFlightRadar24 / Flighty)
  const colon = s.match(/^(\d+):(\d{2})(?::\d{2})?$/);
  if (colon) return Number(colon[1]) * 60 + Number(colon[2]);
  // "2h 45m"
  const hm = s.match(/(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i);
  if (hm && (hm[1] || hm[2])) {
    return (Number(hm[1] || 0) * 60) + Number(hm[2] || 0);
  }
  return 0;
}

function normalizeDateCell(rawVal: string): string {
  const s = (rawVal || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const slash = s.match(/^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$/);
  if (slash) {
    return `${slash[3]}-${slash[2].padStart(2, '0')}-${slash[1].padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return '';
}

function parseCsvFlights(
  csvText: string,
  source: FlightSource,
  startDate: string
): FlightRecord[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const colIdx = (...names: string[]) =>
    headers.findIndex((h) => names.includes(h));

  const idxDate = colIdx(
    'date',
    'flightdate',
    'departuredate',
    'depdate',
    'departdate'
  );
  const idxOrigin = colIdx(
    'origin',
    'from',
    'departureairport',
    'orig',
    'dep',
    'depiata',
    'fromiata',
    'departure',
    'originairport'
  );
  const idxDest = colIdx(
    'destination',
    'to',
    'arrivalairport',
    'dest',
    'arr',
    'arriata',
    'toiata',
    'arrival',
    'destinationairport'
  );
  const idxAirline = colIdx('airlinecode', 'airline', 'carrier', 'airlineiata', 'operator');
  const idxFlightNum = colIdx(
    'flightnumber',
    'flightno',
    'flight',
    'flightnum',
    'callsign'
  );
  const idxDepTime = colIdx(
    'departuretime',
    'deptime',
    'std',
    'gateout',
    'departtime',
    'scheduleddeparture'
  );
  const idxArrTime = colIdx(
    'arrivaltime',
    'arrtime',
    'sta',
    'gatein',
    'scheduledarrival'
  );
  const idxDur = colIdx(
    'durationminutes',
    'duration',
    'flighttime',
    'blocktime',
    'airtime'
  );
  const idxPnr = colIdx(
    'pnr',
    'bookingref',
    'confirmation',
    'bookingreference',
    'recordlocator',
    'confirmationcode'
  );
  const idxAircraft = colIdx(
    'aircraft',
    'equipment',
    'plane',
    'aircrafttype',
    'model'
  );
  const idxSeat = colIdx('seat', 'seatnumber', 'seatno');
  const idxCabin = colIdx('cabin', 'class', 'seatclass', 'cabinclass');
  const idxPax = colIdx('passengername', 'passenger', 'pax', 'traveler', 'traveller');
  const idxNotes = colIdx('notes', 'note', 'comment', 'comments', 'reason', 'remarks');

  if (idxDate < 0 || idxOrigin < 0 || idxDest < 0) return [];

  const flights: FlightRecord[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const date = normalizeDateCell(row[idxDate] || '');
    const origin = extractIataCode(row[idxOrigin] || '');
    const destination = extractIataCode(row[idxDest] || '');

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (startDate && date < startDate) continue;
    if (!getAirport(origin) || !getAirport(destination) || origin === destination) {
      continue;
    }

    const durNum = idxDur >= 0 ? parseDurationCell(row[idxDur] || '') : 0;
    const hasDur = Number.isFinite(durNum) && durNum > 0;
    const flightNumber = idxFlightNum >= 0 ? row[idxFlightNum] || undefined : undefined;
    const pnr = idxPnr >= 0 ? row[idxPnr] || undefined : undefined;
    const rawAirline = idxAirline >= 0 ? (row[idxAirline] || '').trim() : '';
    const airlineCode = rawAirline
      ? rawAirline.match(/^([A-Z0-9]{2})$/i)?.[1]?.toUpperCase() ||
        rawAirline.match(/\(([A-Z0-9]{2})\)/i)?.[1]?.toUpperCase() ||
        undefined
      : undefined;

    const idSeed = `${date}|${origin}|${destination}|${flightNumber || ''}|${pnr || r}`;
    flights.push(
      enrichFlight({
        id: `fp_${crypto.createHash('sha256').update(idSeed).digest('hex').slice(0, 14)}`,
        date,
        origin,
        destination,
        airlineCode,
        flightNumber,
        departureTime: idxDepTime >= 0 ? row[idxDepTime] || undefined : undefined,
        arrivalTime: idxArrTime >= 0 ? row[idxArrTime] || undefined : undefined,
        durationMinutes: hasDur ? durNum : 0,
        durationEstimated: !hasDur,
        pnr,
        aircraft: idxAircraft >= 0 ? row[idxAircraft] || undefined : undefined,
        seat: idxSeat >= 0 ? row[idxSeat] || undefined : undefined,
        cabin: idxCabin >= 0 ? row[idxCabin] || undefined : undefined,
        passengerName: idxPax >= 0 ? row[idxPax] || undefined : undefined,
        notes: idxNotes >= 0 ? row[idxNotes] || undefined : undefined,
        status: 'confirmed',
        confidence: 'high',
        isDemo: false,
        sources: [source],
      })
    );
  }
  return flights;
}

function parseJsonFlights(
  jsonText: string,
  source: FlightSource,
  startDate: string
): FlightRecord[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const items = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { flights?: unknown[] }).flights)
      ? (raw as { flights: unknown[] }).flights
      : [];

  const flights: FlightRecord[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<FlightRecord>;
    const date = typeof obj.date === 'string' ? obj.date.slice(0, 10) : '';
    const origin = typeof obj.origin === 'string' ? obj.origin.toUpperCase() : '';
    const destination =
      typeof obj.destination === 'string' ? obj.destination.toUpperCase() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (startDate && date < startDate) continue;
    if (!getAirport(origin) || !getAirport(destination) || origin === destination) {
      continue;
    }
    const id =
      obj.id ||
      `fp_${crypto
        .createHash('sha256')
        .update(`${date}|${origin}|${destination}|${obj.flightNumber || ''}`)
        .digest('hex')
        .slice(0, 14)}`;
    flights.push(
      enrichFlight({
        ...obj,
        id,
        date,
        origin,
        destination,
        durationMinutes: obj.durationMinutes ?? 0,
        durationEstimated: obj.durationMinutes ? obj.durationEstimated : true,
        status: obj.status === 'cancelled' ? 'cancelled' : 'confirmed',
        confidence: obj.confidence || 'high',
        isDemo: false,
        sources: Array.isArray(obj.sources) && obj.sources.length > 0 ? obj.sources : [source],
      })
    );
  }
  return flights;
}

async function parseEmlBuffer(
  buffer: Buffer,
  source: FlightSource,
  options: ParseFlightOptions
) {
  const parsed = await simpleParser(buffer);
  const res = parseFlightDocument(
    {
      html: typeof parsed.html === 'string' ? parsed.html : undefined,
      text: parsed.text || undefined,
      subject: parsed.subject || undefined,
      emailDate: parsed.date ? parsed.date.toISOString() : undefined,
      source,
    },
    options
  );

  const allFlights = [...res.flights];
  const cancelledPnrs = [...res.cancelledPnrs];
  const cancelledRoutes = [...res.cancelledRoutes];
  let skippedOtherPassenger = res.skippedOtherPassenger ? 1 : 0;

  if (Array.isArray(parsed.attachments)) {
    for (const att of parsed.attachments) {
      const isPdf =
        att.contentType === 'application/pdf' ||
        att.filename?.toLowerCase().endsWith('.pdf');
      if (isPdf && Buffer.isBuffer(att.content)) {
        try {
          const pdfText = await extractPdfText(att.content);
          const pdfParsed = parseFlightDocument(
            {
              text: pdfText,
              subject: parsed.subject || undefined,
              emailDate: parsed.date ? parsed.date.toISOString() : undefined,
              source: {
                ...source,
                filename: att.filename || source.filename,
              },
            },
            options
          );
          allFlights.push(...pdfParsed.flights);
          cancelledPnrs.push(...pdfParsed.cancelledPnrs);
          cancelledRoutes.push(...pdfParsed.cancelledRoutes);
          if (pdfParsed.skippedOtherPassenger) skippedOtherPassenger += 1;
        } catch {
          // Skip unreadable PDF attachment
        }
      }
    }
  }

  return {
    flights: allFlights,
    cancelledPnrs,
    cancelledRoutes,
    skippedOtherPassenger,
  };
}

export async function importUploadedFiles(
  files: UploadedFileInput[],
  settings: AppSettings
): Promise<FileImportResult> {
  const options: ParseFlightOptions = {
    passengerNames: settings.passengerNames,
    filterByPassenger: settings.filterByPassenger,
    startDate: settings.startDate,
  };

  const rawFlights: FlightRecord[] = [];
  const cancelledPnrs: string[] = [];
  const cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];
  let skippedOtherPassenger = 0;
  let filesProcessed = 0;

  for (const file of files) {
    const ext = file.originalname.split('.').pop()?.toLowerCase() || '';
    filesProcessed += 1;

    if (ext === 'pdf') {
      const text = await extractPdfText(file.buffer);
      const parsed = parseFlightDocument(
        {
          text,
          source: { type: 'pdf', filename: file.originalname },
          defaultTitle: file.originalname,
        },
        options
      );
      rawFlights.push(...parsed.flights);
      cancelledPnrs.push(...parsed.cancelledPnrs);
      cancelledRoutes.push(...parsed.cancelledRoutes);
      if (parsed.skippedOtherPassenger) skippedOtherPassenger += 1;
    } else if (ext === 'eml') {
      const parsed = await parseEmlBuffer(
        file.buffer,
        { type: 'eml', filename: file.originalname },
        options
      );
      rawFlights.push(...parsed.flights);
      cancelledPnrs.push(...parsed.cancelledPnrs);
      cancelledRoutes.push(...parsed.cancelledRoutes);
      skippedOtherPassenger += parsed.skippedOtherPassenger;
    } else if (ext === 'mbox') {
      const content = file.buffer.toString('utf8');
      const chunks = content
        .split(/\r?\nFrom [^\r\n]+\r?\n/)
        .slice(0, 500);
      for (const chunk of chunks) {
        const cleaned = chunk.replace(/^From [^\r\n]+\r?\n/, '');
        if (!cleaned.trim()) continue;
        try {
          const parsed = await parseEmlBuffer(
            Buffer.from(cleaned, 'utf8'),
            { type: 'eml', filename: file.originalname },
            options
          );
          rawFlights.push(...parsed.flights);
          cancelledPnrs.push(...parsed.cancelledPnrs);
          cancelledRoutes.push(...parsed.cancelledRoutes);
          skippedOtherPassenger += parsed.skippedOtherPassenger;
        } catch {
          // Skip malformed message inside mbox
        }
      }
    } else if (ext === 'ics') {
      const parsed = parseIcsContent(
        file.buffer.toString('utf8'),
        { type: 'ics', filename: file.originalname },
        options
      );
      rawFlights.push(...parsed.flights);
      cancelledPnrs.push(...parsed.cancelledPnrs);
      cancelledRoutes.push(...parsed.cancelledRoutes);
      skippedOtherPassenger += parsed.skippedOtherPassenger;
    } else if (ext === 'csv') {
      const csvFlights = parseCsvFlights(
        file.buffer.toString('utf8'),
        { type: 'csv', filename: file.originalname },
        settings.startDate
      );
      rawFlights.push(...csvFlights);
    } else if (ext === 'json') {
      const jsonText = file.buffer.toString('utf8');
      let parsedRaw: unknown;
      try {
        parsedRaw = JSON.parse(jsonText);
      } catch {
        parsedRaw = null;
      }
      if (parsedRaw && isMapsTimelineJson(parsedRaw)) {
        const tl = parseMapsTimeline(parsedRaw, file.originalname, settings.startDate);
        rawFlights.push(...tl.flights);
      } else {
        const jsonFlights = parseJsonFlights(
          jsonText,
          { type: 'json', filename: file.originalname },
          settings.startDate
        );
        rawFlights.push(...jsonFlights);
      }
    }
  }

  const dedup = deduplicateAndApplyCancellations(
    [],
    rawFlights,
    cancelledPnrs,
    cancelledRoutes
  );

  return {
    flights: dedup.flights,
    cancelledPnrs,
    cancelledRoutes,
    duplicatesMerged: dedup.mergedCount,
    skippedCancelled: dedup.cancelledCount,
    skippedOtherPassenger,
    filesProcessed,
  };
}
