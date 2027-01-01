import { google, type gmail_v1 } from 'googleapis';
import { extractText } from 'unpdf';
import type { AppSettings, FlightRecord } from '../../../shared/types';
import { enrichFlight } from '../../../shared/airports';
import { parseFlightDocument } from '../parser/flightParser';
import { getAuthorizedClientForAccount } from './googleAuth';

export interface GmailSyncResult {
  flights: FlightRecord[];
  cancelledPnrs: string[];
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }>;
  scannedMessages: number;
  skippedOtherPassenger: number;
}

export interface GmailSyncCallbacks {
  onProgress?: (delta: { scannedMessages?: number; log?: string }) => void;
}

function formatGmailAfterDate(startDate: string): string {
  const parsed = Date.parse(`${startDate}T00:00:00Z`);
  const baseMs = Number.isNaN(parsed) ? Date.now() : parsed;
  const anchor = new Date(baseMs - 45 * 24 * 60 * 60 * 1000);
  const y = anchor.getUTCFullYear();
  const m = String(anchor.getUTCMonth() + 1).padStart(2, '0');
  const d = String(anchor.getUTCDate()).padStart(2, '0');
  return `${y}/${m}/${d}`;
}

function decodeBase64Url(data?: string | null): string {
  if (!data) return '';
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function decodeBase64UrlBuffer(data?: string | null): Buffer {
  if (!data) return Buffer.alloc(0);
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

interface ExtractedMimeData {
  htmlParts: string[];
  textParts: string[];
  pdfAttachments: Array<{ filename: string; attachmentId: string; size: number }>;
}

function collectMimeParts(
  part: gmail_v1.Schema$MessagePart | undefined,
  acc: ExtractedMimeData
): void {
  if (!part) return;
  const mime = (part.mimeType || '').toLowerCase();
  const filename = part.filename || '';

  if (
    (filename.toLowerCase().endsWith('.pdf') || mime === 'application/pdf') &&
    part.body?.attachmentId
  ) {
    const size = part.body.size ?? 0;
    if (size <= 5 * 1024 * 1024) {
      acc.pdfAttachments.push({
        filename: filename || 'attachment.pdf',
        attachmentId: part.body.attachmentId,
        size,
      });
    }
  } else if (mime === 'text/html' && part.body?.data) {
    acc.htmlParts.push(decodeBase64Url(part.body.data));
  } else if (mime === 'text/plain' && part.body?.data) {
    acc.textParts.push(decodeBase64Url(part.body.data));
  }

  if (Array.isArray(part.parts)) {
    for (const child of part.parts) {
      collectMimeParts(child, acc);
    }
  }
}

function getHeader(
  headers: gmail_v1.Schema$MessagePartHeader[] | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  return headers.find((h) => h.name?.toLowerCase() === target)?.value || undefined;
}

async function listAllMessageIds(
  gmail: gmail_v1.Gmail,
  q: string,
  maxTotal = 400
): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;

  do {
    const res = await gmail.users.messages.list({
      userId: 'me',
      q,
      maxResults: 100,
      pageToken,
    });
    for (const msg of res.data.messages || []) {
      if (msg.id) ids.push(msg.id);
      if (ids.length >= maxTotal) break;
    }
    pageToken = res.data.nextPageToken || undefined;
  } while (pageToken && ids.length < maxTotal);

  return ids;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

export async function syncGmailAccount(
  accountId: string,
  settings: AppSettings,
  callbacks?: GmailSyncCallbacks
): Promise<GmailSyncResult> {
  const { client, account } = getAuthorizedClientForAccount(accountId);
  const gmail = google.gmail({ version: 'v1', auth: client });

  const afterDate = formatGmailAfterDate(settings.startDate);
  const queries = [
    `after:${afterDate} from:(indigo OR goindigo OR airindia OR vistara OR akasaair OR spicejet OR makemytrip OR cleartrip OR goibibo OR easemytrip OR ixigo OR yatra OR expedia OR booking.com OR kayak OR trip.com OR emirates OR qatarairways OR singaporeair OR lufthansa OR britishairways OR klm OR airfrance OR etihad OR turkishairlines OR united OR delta OR aa.com)`,
    `after:${afterDate} subject:(itinerary OR "boarding pass" OR "e-ticket" OR "eticket" OR "flight booking" OR "booking confirmation" OR "flight confirmation" OR "web check-in" OR "travel ticket" OR "pnr" OR "flight cancelled" OR "cancellation confirmation")`,
    `after:${afterDate} has:attachment filename:pdf (flight OR ticket OR boarding OR pnr OR itinerary OR indigo OR airindia OR makemytrip OR vistara)`,
  ];

  const uniqueIds = new Set<string>();
  for (const q of queries) {
    try {
      const ids = await listAllMessageIds(gmail, q, 300);
      for (const id of ids) uniqueIds.add(id);
    } catch (err) {
      callbacks?.onProgress?.({
        log: `Gmail search warning (${account.email}): ${(err as Error).message}`,
      });
    }
  }

  const messageIds = Array.from(uniqueIds);
  callbacks?.onProgress?.({
    log: `Gmail (${account.email}): found ${messageIds.length} candidate messages`,
  });

  const flights: FlightRecord[] = [];
  const cancelledPnrs: string[] = [];
  const cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];
  let scannedMessages = 0;
  let skippedOtherPassenger = 0;

  const parseOptions = {
    passengerNames: settings.passengerNames,
    filterByPassenger: settings.filterByPassenger,
    startDate: settings.startDate,
  };

  await runWithConcurrency(messageIds, 5, async (msgId) => {
    try {
      const msgRes = await gmail.users.messages.get({
        userId: 'me',
        id: msgId,
        format: 'full',
      });
      scannedMessages += 1;
      callbacks?.onProgress?.({ scannedMessages: 1 });

      const payload = msgRes.data.payload;
      if (!payload) return;

      const subject = getHeader(payload.headers, 'Subject');
      const dateHeader = getHeader(payload.headers, 'Date');
      let emailIso: string | undefined;
      if (dateHeader) {
        const parsedDate = Date.parse(dateHeader);
        if (!Number.isNaN(parsedDate)) {
          emailIso = new Date(parsedDate).toISOString();
        }
      }

      const mimeData: ExtractedMimeData = {
        htmlParts: [],
        textParts: [],
        pdfAttachments: [],
      };
      collectMimeParts(payload, mimeData);

      const baseSource = {
        type: 'gmail' as const,
        accountEmail: account.email,
        messageId: msgId,
      };

      const parsedBody = parseFlightDocument(
        {
          html: mimeData.htmlParts.join('\n') || undefined,
          text: mimeData.textParts.join('\n') || undefined,
          subject,
          emailDate: emailIso,
          source: baseSource,
        },
        parseOptions
      );

      if (parsedBody.skippedOtherPassenger) {
        skippedOtherPassenger += 1;
      }
      cancelledPnrs.push(...parsedBody.cancelledPnrs);
      cancelledRoutes.push(...parsedBody.cancelledRoutes);
      flights.push(...parsedBody.flights.map((f) => enrichFlight(f)));

      // Process PDF attachments
      for (const att of mimeData.pdfAttachments) {
        try {
          const attRes = await gmail.users.messages.attachments.get({
            userId: 'me',
            messageId: msgId,
            id: att.attachmentId,
          });
          const pdfBuf = decodeBase64UrlBuffer(attRes.data.data);
          if (pdfBuf.length === 0) continue;

          const extracted = await extractText(new Uint8Array(pdfBuf), {
            mergePages: true,
          });
          const rawText = extracted.text as unknown;
          const pdfText = Array.isArray(rawText)
            ? rawText.join('\n')
            : typeof rawText === 'string'
              ? rawText
              : '';
          if (!pdfText.trim()) continue;

          const parsedPdf = parseFlightDocument(
            {
              text: pdfText,
              subject,
              emailDate: emailIso,
              source: {
                ...baseSource,
                filename: att.filename,
              },
            },
            parseOptions
          );

          if (parsedPdf.skippedOtherPassenger) {
            skippedOtherPassenger += 1;
          }
          cancelledPnrs.push(...parsedPdf.cancelledPnrs);
          cancelledRoutes.push(...parsedPdf.cancelledRoutes);
          flights.push(...parsedPdf.flights.map((f) => enrichFlight(f)));
        } catch {
          // Ignore individual unreadable PDF attachment
        }
      }
    } catch {
      // Skip individual failed message fetch
    }
  });

  return {
    flights,
    cancelledPnrs,
    cancelledRoutes,
    scannedMessages,
    skippedOtherPassenger,
  };
}
