import type { AppSettings, FlightRecord } from '../../../shared/types';
import { parseIcsContent } from '../parser/fileImport';
import { getStoredAccount } from '../store';

export function normalizeIcalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Calendar link is required.');
  }
  const normalized = trimmed.replace(/^webcal:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Invalid calendar URL. Paste a valid https:// or webcal:// .ics link.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Calendar URL must start with https://, http://, or webcal://');
  }
  return parsed.toString();
}

export async function fetchAndValidateIcal(rawUrl: string): Promise<string> {
  const url = normalizeIcalUrl(rawUrl);
  const res = await fetch(url, {
    headers: {
      Accept: 'text/calendar, text/plain, */*',
      'User-Agent': 'FlightPassport/2.0',
    },
  });
  if (!res.ok) {
    throw new Error(`Calendar feed returned HTTP ${res.status}. Make sure you copied the secret/private .ics URL.`);
  }
  const text = await res.text();
  if (!text.includes('BEGIN:VCALENDAR')) {
    throw new Error('That link did not return a valid iCal (.ics) feed. Check that it is the secret iCal address.');
  }
  return text;
}

export async function syncIcalAccount(
  accountId: string,
  settings: AppSettings,
  callbacks?: {
    onProgress?: (delta: { scannedEvents?: number; log?: string }) => void;
  }
): Promise<{
  flights: FlightRecord[];
  cancelledPnrs: string[];
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }>;
  scannedEvents: number;
  skippedOtherPassenger: number;
}> {
  const stored = getStoredAccount(accountId);
  if (!stored?.icalUrl) {
    throw new Error('Calendar URL missing for account.');
  }

  callbacks?.onProgress?.({ log: `Calendar (${stored.label}): fetching .ics feed...` });
  const icsText = await fetchAndValidateIcal(stored.icalUrl);
  const eventCount = (icsText.match(/BEGIN:VEVENT/g) || []).length;
  callbacks?.onProgress?.({ scannedEvents: eventCount });

  const parsed = parseIcsContent(
    icsText,
    { type: 'ical_url', accountEmail: stored.label, filename: 'calendar.ics' },
    {
      passengerNames: settings.passengerNames,
      filterByPassenger: settings.filterByPassenger,
      startDate: settings.startDate,
    }
  );

  return {
    flights: parsed.flights,
    cancelledPnrs: parsed.cancelledPnrs,
    cancelledRoutes: parsed.cancelledRoutes,
    scannedEvents: eventCount,
    skippedOtherPassenger: parsed.skippedOtherPassenger,
  };
}
