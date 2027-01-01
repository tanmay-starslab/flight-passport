import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { enrichFlight, getAirport } from '../../../shared/airports';
import { DEMO_FLIGHTS } from '../../../shared/demoData';
import { computePassportStats } from '../../../shared/stats';
import type {
  FlightRecord,
  FlightsApiResponse,
  ImportSummary,
  TimelineVerifySummary,
} from '../../../shared/types';
import { deduplicateAndApplyCancellations } from '../parser/dedup';
import { importUploadedFiles } from '../parser/fileImport';
import { parseFlightDocument } from '../parser/flightParser';
import { crossVerifyWithTimeline, parseMapsTimeline } from '../parser/mapsTimeline';
import {
  clearFlights,
  deleteFlight,
  getFlights,
  getStore,
  setFlights,
  updateSettings,
  upsertFlight,
} from '../store';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const manualFlightSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  departureTime: z.string().optional(),
  arrivalTime: z.string().optional(),
  origin: z
    .string()
    .trim()
    .toUpperCase()
    .length(3)
    .refine((c) => Boolean(getAirport(c)), 'Unknown origin IATA code'),
  destination: z
    .string()
    .trim()
    .toUpperCase()
    .length(3)
    .refine((c) => Boolean(getAirport(c)), 'Unknown destination IATA code'),
  airlineCode: z.string().trim().toUpperCase().optional(),
  flightNumber: z.string().trim().optional(),
  aircraft: z.string().trim().optional(),
  seat: z.string().trim().optional(),
  cabin: z.string().trim().optional(),
  pnr: z.string().trim().toUpperCase().optional(),
  passengerName: z.string().trim().optional(),
  durationMinutes: z.number().min(0).max(1500).optional(),
  notes: z.string().trim().optional(),
});

export const settingsSchema = z.object({
  passengerNames: z.array(z.string().trim().min(1)).optional(),
  filterByPassenger: z.boolean().optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  homeAirport: z
    .string()
    .trim()
    .toUpperCase()
    .length(3)
    .refine((c) => Boolean(getAirport(c)), 'Unknown home airport IATA code')
    .optional(),
  unitPreference: z.enum(['both', 'km', 'miles']).optional(),
  useDemoData: z.boolean().optional(),
});

function getActiveFlightsState(): {
  flights: FlightRecord[];
  isDemoActive: boolean;
} {
  const store = getStore();
  const realFlights = store.flights.filter((f) => !f.isDemo);
  if (store.settings.useDemoData && realFlights.length === 0) {
    return {
      flights: DEMO_FLIGHTS.map((f) => ({ ...f, isDemo: true })),
      isDemoActive: true,
    };
  }
  return {
    flights: realFlights,
    isDemoActive: false,
  };
}

function escapeCsvCell(val: unknown): string {
  const str = val === undefined || val === null ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function createFlightsRouter(): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const store = getStore();
    const { flights, isDemoActive } = getActiveFlightsState();

    const yearRaw = typeof req.query.year === 'string' ? req.query.year : 'all';
    const yearFilter =
      yearRaw !== 'all' && /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : undefined;

    const filteredFlights = yearFilter
      ? flights.filter((f) => f.date.startsWith(String(yearFilter)))
      : flights;

    const stats = computePassportStats(flights, yearFilter);
    const payload: FlightsApiResponse = {
      flights: filteredFlights,
      settings: store.settings,
      stats,
      isDemoActive,
    };
    res.json(payload);
  });

  router.post('/', (req, res) => {
    const parsed = manualFlightSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid flight payload',
        details: parsed.error.flatten(),
      });
      return;
    }

    const d = parsed.data;
    if (d.origin === d.destination) {
      res.status(400).json({ error: 'Origin and destination cannot be identical' });
      return;
    }

    const id = `fp_${crypto.randomBytes(7).toString('hex')}`;
    const hasDuration = Boolean(d.durationMinutes && d.durationMinutes > 0);
    const enriched = enrichFlight({
      id,
      date: d.date,
      departureTime: d.departureTime || undefined,
      arrivalTime: d.arrivalTime || undefined,
      origin: d.origin,
      destination: d.destination,
      airlineCode: d.airlineCode || undefined,
      flightNumber: d.flightNumber || undefined,
      aircraft: d.aircraft || undefined,
      seat: d.seat || undefined,
      cabin: d.cabin || undefined,
      pnr: d.pnr || undefined,
      passengerName: d.passengerName || undefined,
      durationMinutes: hasDuration ? d.durationMinutes! : 0,
      durationEstimated: !hasDuration,
      status: 'confirmed',
      confidence: 'high',
      notes: d.notes || undefined,
      isDemo: false,
      sources: [{ type: 'manual' }],
    });

    const saved = upsertFlight(enriched);
    res.status(201).json({ flight: saved });
  });

  router.put('/settings', (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid settings payload',
        details: parsed.error.flatten(),
      });
      return;
    }
    const updated = updateSettings(parsed.data);
    res.json({ settings: updated });
  });

  router.post('/parse-text', (req, res) => {
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'Paste an itinerary or booking confirmation text first.' });
      return;
    }

    const store = getStore();
    const parsed = parseFlightDocument(
      {
        text: rawText,
        source: { type: 'manual', filename: 'Smart Paste' },
      },
      {
        passengerNames: store.settings.passengerNames,
        filterByPassenger: store.settings.filterByPassenger,
        startDate: store.settings.startDate,
      }
    );

    const existingReal = getFlights().filter((f) => !f.isDemo);
    const dedup = deduplicateAndApplyCancellations(
      existingReal,
      parsed.flights,
      parsed.cancelledPnrs,
      parsed.cancelledRoutes
    );

    if (parsed.flights.length > 0 || dedup.cancelledCount > 0) {
      setFlights(dedup.flights);
      if (store.settings.useDemoData) {
        updateSettings({ useDemoData: false });
      }
    }

    const summary: ImportSummary = {
      imported: dedup.addedCount,
      duplicatesMerged: dedup.mergedCount,
      skippedCancelled: dedup.cancelledCount,
      skippedOtherPassenger: parsed.skippedOtherPassenger ? 1 : 0,
      filesProcessed: 1,
      flights: parsed.flights,
    };
    res.json(summary);
  });

  router.post('/inbound-email', async (req, res) => {
    const body = (req.body ?? {}) as {
      subject?: string;
      text?: string;
      html?: string;
      from?: string;
      rawEml?: string;
    };
    const store = getStore();

    try {
      let parsedFlights: FlightRecord[] = [];
      let cancelledPnrs: string[] = [];
      let cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];
      let skippedOtherPassenger = false;

      if (typeof body.rawEml === 'string' && body.rawEml.trim()) {
        const imported = await importUploadedFiles(
          [
            {
              originalname: 'forwarded.eml',
              buffer: Buffer.from(body.rawEml, 'utf8'),
              mimetype: 'message/rfc822',
            },
          ],
          store.settings
        );
        parsedFlights = imported.flights;
        cancelledPnrs = imported.cancelledPnrs;
        cancelledRoutes = imported.cancelledRoutes;
        skippedOtherPassenger = imported.skippedOtherPassenger > 0;
      } else {
        const parsed = parseFlightDocument(
          {
            subject: body.subject,
            text: body.text,
            html: body.html,
            source: {
              type: 'inbound_email',
              accountEmail: body.from,
              filename: 'Forwarded email',
            },
          },
          {
            passengerNames: store.settings.passengerNames,
            filterByPassenger: store.settings.filterByPassenger,
            startDate: store.settings.startDate,
          }
        );
        parsedFlights = parsed.flights;
        cancelledPnrs = parsed.cancelledPnrs;
        cancelledRoutes = parsed.cancelledRoutes;
        skippedOtherPassenger = parsed.skippedOtherPassenger;
      }

      const existingReal = getFlights().filter((f) => !f.isDemo);
      const dedup = deduplicateAndApplyCancellations(
        existingReal,
        parsedFlights,
        cancelledPnrs,
        cancelledRoutes
      );
      if (parsedFlights.length > 0 || dedup.cancelledCount > 0) {
        setFlights(dedup.flights);
        if (store.settings.useDemoData) updateSettings({ useDemoData: false });
      }
      res.json({
        imported: dedup.addedCount,
        duplicatesMerged: dedup.mergedCount,
        skippedCancelled: dedup.cancelledCount,
        skippedOtherPassenger: skippedOtherPassenger ? 1 : 0,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/verify-timeline', upload.array('files', 10), (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No Google Maps Timeline JSON files uploaded.' });
      return;
    }

    try {
      const store = getStore();
      const parsedResults = [];
      for (const file of files) {
        const json = JSON.parse(file.buffer.toString('utf8'));
        parsedResults.push(parseMapsTimeline(json, file.originalname, store.settings.startDate));
      }

      const { flights: activeFlights, isDemoActive } = getActiveFlightsState();
      const { updatedFlights, summary } = crossVerifyWithTimeline(
        activeFlights,
        parsedResults,
        files[0].originalname
      );

      // Persist updates when operating on real flights or if timeline discovered new real flights
      if (!isDemoActive) {
        setFlights(updatedFlights);
      } else if (summary.discoveredFlights.length > 0) {
        setFlights(summary.discoveredFlights);
        updateSettings({ useDemoData: false });
      }

      const payload: TimelineVerifySummary = summary;
      res.json(payload);
    } catch (err) {
      res.status(400).json({ error: `Could not parse Timeline JSON: ${(err as Error).message}` });
    }
  });

  router.post('/import', upload.array('files', 20), async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No files uploaded' });
      return;
    }

    try {
      const store = getStore();
      const importedRes = await importUploadedFiles(
        files.map((f) => ({
          originalname: f.originalname,
          buffer: f.buffer,
          mimetype: f.mimetype,
        })),
        store.settings
      );

      const existingReal = getFlights().filter((f) => !f.isDemo);
      const dedup = deduplicateAndApplyCancellations(
        existingReal,
        importedRes.flights,
        importedRes.cancelledPnrs,
        importedRes.cancelledRoutes
      );

      setFlights(dedup.flights);
      if (importedRes.flights.length > 0 && store.settings.useDemoData) {
        updateSettings({ useDemoData: false });
      }

      const summary: ImportSummary = {
        imported: dedup.addedCount,
        duplicatesMerged: importedRes.duplicatesMerged + dedup.mergedCount,
        skippedCancelled: importedRes.skippedCancelled + dedup.cancelledCount,
        skippedOtherPassenger: importedRes.skippedOtherPassenger,
        filesProcessed: importedRes.filesProcessed,
        flights: importedRes.flights,
      };
      res.json(summary);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/export', (req, res) => {
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const { flights } = getActiveFlightsState();

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="flight-passport-export.json"'
      );
      res.send(JSON.stringify({ exportedAt: new Date().toISOString(), flights }, null, 2));
      return;
    }

    const headers = [
      'date',
      'departureTime',
      'arrivalTime',
      'origin',
      'destination',
      'airlineCode',
      'airlineName',
      'flightNumber',
      'durationMinutes',
      'distanceKm',
      'distanceMiles',
      'pnr',
      'aircraft',
      'seat',
      'cabin',
      'passengerName',
      'notes',
    ];
    const lines = [headers.join(',')];
    for (const f of flights) {
      lines.push(
        [
          f.date,
          f.departureTime,
          f.arrivalTime,
          f.origin,
          f.destination,
          f.airlineCode,
          f.airlineName,
          f.flightNumber,
          f.durationMinutes,
          f.distanceKm,
          f.distanceMiles,
          f.pnr,
          f.aircraft,
          f.seat,
          f.cabin,
          f.passengerName,
          f.notes,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="flight-passport-export.csv"'
    );
    res.send(lines.join('\n'));
  });

  router.post('/clear', (req, res) => {
    const revertToDemo = Boolean(req.body?.revertToDemo);
    clearFlights(revertToDemo);
    res.json({ cleared: true, revertToDemo });
  });

  router.put('/:id', (req, res) => {
    const existing = getFlights().find((f) => f.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Flight not found' });
      return;
    }
    const parsed = manualFlightSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid flight update payload',
        details: parsed.error.flatten(),
      });
      return;
    }
    const d = parsed.data;
    const origin = d.origin || existing.origin;
    const destination = d.destination || existing.destination;
    if (origin === destination) {
      res.status(400).json({ error: 'Origin and destination cannot be identical' });
      return;
    }

    const updatedDuration =
      d.durationMinutes !== undefined
        ? d.durationMinutes
        : existing.durationMinutes;
    const durationEstimated =
      d.durationMinutes !== undefined
        ? d.durationMinutes <= 0
        : existing.durationEstimated;

    const updated = enrichFlight({
      ...existing,
      ...d,
      origin,
      destination,
      durationMinutes: updatedDuration,
      durationEstimated,
      isDemo: false,
    });
    const saved = upsertFlight(updated);
    res.json({ flight: saved });
  });

  router.delete('/:id', (req, res) => {
    const deleted = deleteFlight(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Flight not found' });
      return;
    }
    res.json({ deleted: true });
  });

  return router;
}
