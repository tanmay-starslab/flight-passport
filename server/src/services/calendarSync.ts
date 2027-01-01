import { google } from 'googleapis';
import type { AppSettings, FlightRecord } from '../../../shared/types';
import { enrichFlight } from '../../../shared/airports';
import { KNOWN_AIRLINE_CODES, parseFlightDocument } from '../parser/flightParser';
import { getAuthorizedClientForAccount } from './googleAuth';

export interface CalendarSyncResult {
  flights: FlightRecord[];
  cancelledPnrs: string[];
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }>;
  scannedEvents: number;
  skippedOtherPassenger: number;
}

export interface CalendarSyncCallbacks {
  onProgress?: (delta: { scannedEvents?: number; log?: string }) => void;
}

function looksLikeFlightEvent(text: string): boolean {
  if (!text) return false;
  if (
    /\b(?:flight|boarding|e-ticket|eticket|pnr|airport|airlines|airways|indigo|air\s*india|vistara|akasa|spicejet|emirates|lufthansa|qatar|singapore\s*air|etihad|british\s*airways)\b/i.test(
      text
    )
  ) {
    return true;
  }
  if (/\b[A-Z]{3}\s*(?:→|➔|➜|->|-|to)\s*[A-Z]{3}\b/.test(text)) {
    return true;
  }
  const fnMatch = /\b([A-Z0-9]{2})\s*-?\s*(\d{2,4})\b/.exec(text);
  if (fnMatch && KNOWN_AIRLINE_CODES.has(fnMatch[1])) {
    return true;
  }
  return false;
}

function extractDateAndTime(dt?: string | null): {
  date?: string;
  time?: string;
  epochMs?: number;
} {
  if (!dt) return {};
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(dt.trim());
  if (!m) return {};
  const epochMs = Date.parse(dt);
  return {
    date: m[1],
    time: m[2],
    epochMs: Number.isNaN(epochMs) ? undefined : epochMs,
  };
}

export async function syncCalendarAccount(
  accountId: string,
  settings: AppSettings,
  callbacks?: CalendarSyncCallbacks
): Promise<CalendarSyncResult> {
  const { client, account } = getAuthorizedClientForAccount(accountId);
  const calendar = google.calendar({ version: 'v3', auth: client });

  const calendars: string[] = [];
  try {
    const calList = await calendar.calendarList.list({ minAccessRole: 'reader' });
    for (const item of calList.data.items || []) {
      if (item.id) calendars.push(item.id);
    }
  } catch {
    calendars.push('primary');
  }
  if (calendars.length === 0) calendars.push('primary');

  const timeMin = `${settings.startDate || '2022-05-01'}T00:00:00Z`;
  const timeMax = new Date().toISOString();

  const flights: FlightRecord[] = [];
  const cancelledPnrs: string[] = [];
  const cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];
  let scannedEvents = 0;
  let skippedOtherPassenger = 0;

  const parseOptions = {
    passengerNames: settings.passengerNames,
    filterByPassenger: settings.filterByPassenger,
    startDate: settings.startDate,
  };

  for (const calendarId of calendars) {
    let pageToken: string | undefined;
    do {
      try {
        const res = await calendar.events.list({
          calendarId,
          timeMin,
          timeMax,
          singleEvents: true,
          orderBy: 'startTime',
          maxResults: 250,
          pageToken,
        });

        const items = res.data.items || [];
        scannedEvents += items.length;
        callbacks?.onProgress?.({ scannedEvents: items.length });

        for (const ev of items) {
          if (ev.status === 'cancelled') continue;
          const summary = ev.summary || '';
          const description = ev.description || '';
          const location = ev.location || '';
          const combined = [summary, location, description].filter(Boolean).join('\n');

          if (!looksLikeFlightEvent(combined)) continue;

          const startInfo = extractDateAndTime(ev.start?.dateTime || ev.start?.date);
          const endInfo = extractDateAndTime(ev.end?.dateTime || ev.end?.date);

          let eventDuration: number | undefined;
          if (
            startInfo.epochMs !== undefined &&
            endInfo.epochMs !== undefined
          ) {
            const mins = Math.round((endInfo.epochMs - startInfo.epochMs) / 60000);
            if (mins >= 25 && mins <= 1200) {
              eventDuration = mins;
            }
          }

          const parsed = parseFlightDocument(
            {
              text: combined,
              subject: summary,
              emailDate: startInfo.date,
              source: {
                type: 'calendar',
                accountEmail: account.email,
                messageId: ev.id || undefined,
              },
              defaultTitle: summary,
            },
            parseOptions
          );

          if (parsed.skippedOtherPassenger) {
            skippedOtherPassenger += 1;
          }
          cancelledPnrs.push(...parsed.cancelledPnrs);
          cancelledRoutes.push(...parsed.cancelledRoutes);

          for (const f of parsed.flights) {
            const merged = enrichFlight({
              ...f,
              date: startInfo.date || f.date,
              departureTime: f.departureTime || startInfo.time,
              arrivalTime: f.arrivalTime || endInfo.time,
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
            flights.push(merged);
          }
        }

        pageToken = res.data.nextPageToken || undefined;
      } catch (err) {
        callbacks?.onProgress?.({
          log: `Calendar (${account.email}, ${calendarId}) warning: ${(err as Error).message}`,
        });
        pageToken = undefined;
      }
    } while (pageToken);
  }

  return {
    flights,
    cancelledPnrs,
    cancelledRoutes,
    scannedEvents,
    skippedOtherPassenger,
  };
}
