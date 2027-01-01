import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { extractText } from 'unpdf';
import type { AppSettings, FlightRecord } from '../../../shared/types';
import { parseFlightDocument } from '../parser/flightParser';
import { getStoredAccount } from '../store';

export interface ImapServerSpec {
  host: string;
  port: number;
  secure: boolean;
}

const KNOWN_IMAP_HOSTS: Record<string, ImapServerSpec> = {
  'gmail.com': { host: 'imap.gmail.com', port: 993, secure: true },
  'googlemail.com': { host: 'imap.gmail.com', port: 993, secure: true },
  'icloud.com': { host: 'imap.mail.me.com', port: 993, secure: true },
  'me.com': { host: 'imap.mail.me.com', port: 993, secure: true },
  'mac.com': { host: 'imap.mail.me.com', port: 993, secure: true },
  'outlook.com': { host: 'outlook.office365.com', port: 993, secure: true },
  'hotmail.com': { host: 'outlook.office365.com', port: 993, secure: true },
  'live.com': { host: 'outlook.office365.com', port: 993, secure: true },
  'msn.com': { host: 'outlook.office365.com', port: 993, secure: true },
  'yahoo.com': { host: 'imap.mail.yahoo.com', port: 993, secure: true },
  'yahoo.co.in': { host: 'imap.mail.yahoo.com', port: 993, secure: true },
  'ymail.com': { host: 'imap.mail.yahoo.com', port: 993, secure: true },
  'fastmail.com': { host: 'imap.fastmail.com', port: 993, secure: true },
  'zoho.com': { host: 'imap.zoho.com', port: 993, secure: true },
  'zoho.in': { host: 'imap.zoho.in', port: 993, secure: true },
};

export function detectImapServer(
  email: string,
  customHost?: string,
  customPort?: number
): ImapServerSpec {
  if (customHost?.trim()) {
    const port = customPort && customPort > 0 ? customPort : 993;
    return { host: customHost.trim(), port, secure: port !== 143 };
  }
  const domain = email.trim().toLowerCase().split('@')[1] || '';
  if (KNOWN_IMAP_HOSTS[domain]) {
    return KNOWN_IMAP_HOSTS[domain];
  }
  return {
    host: domain ? `imap.${domain}` : 'imap.gmail.com',
    port: customPort && customPort > 0 ? customPort : 993,
    secure: true,
  };
}

export async function testImapConnection(config: {
  email: string;
  password: string;
  host: string;
  port: number;
  secure: boolean;
}): Promise<void> {
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.email.trim().toLowerCase(),
      pass: config.password,
    },
    logger: false,
  });

  try {
    await client.connect();
    await client.logout();
  } catch (err) {
    const raw = (err as Error).message || 'IMAP login failed';
    if (/auth|login|invalid credentials|password|app/i.test(raw)) {
      throw new Error(
        'Login rejected by mail server. For Gmail, iCloud, Outlook, or Yahoo, use an App Password (not your regular password).'
      );
    }
    throw new Error(`Could not connect to ${config.host}:${config.port} — ${raw}`);
  }
}

const FLIGHT_KEYWORDS = [
  'itinerary',
  'boarding pass',
  'e-ticket',
  'eticket',
  'flight booking',
  'booking confirmation',
  'pnr',
  'indigo',
  'air india',
  'vistara',
  'akasa',
  'spicejet',
  'makemytrip',
  'cleartrip',
  'goibibo',
  'easemytrip',
  'emirates',
  'singapore airlines',
  'qatar airways',
  'lufthansa',
  'flight cancelled',
];

async function extractPdfText(buffer: Buffer): Promise<string> {
  const res = await extractText(new Uint8Array(buffer), { mergePages: true });
  const raw = res.text as unknown;
  return Array.isArray(raw) ? raw.join('\n') : typeof raw === 'string' ? raw : '';
}

export async function syncImapAccount(
  accountId: string,
  settings: AppSettings,
  callbacks?: {
    onProgress?: (delta: { scannedMessages?: number; log?: string }) => void;
  }
): Promise<{
  flights: FlightRecord[];
  cancelledPnrs: string[];
  cancelledRoutes: Array<{ origin: string; destination: string; date?: string }>;
  scannedMessages: number;
  skippedOtherPassenger: number;
}> {
  const stored = getStoredAccount(accountId);
  if (!stored?.imapConfig) {
    throw new Error('IMAP credentials missing for account.');
  }

  const cfg = stored.imapConfig;
  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.password },
    logger: false,
  });

  const flights: FlightRecord[] = [];
  const cancelledPnrs: string[] = [];
  const cancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];
  let scannedMessages = 0;
  let skippedOtherPassenger = 0;

  const sinceDate = new Date(`${settings.startDate || '2022-05-01'}T00:00:00Z`);
  sinceDate.setUTCDate(sinceDate.getUTCDate() - 45);

  const parseOpts = {
    passengerNames: settings.passengerNames,
    filterByPassenger: settings.filterByPassenger,
    startDate: settings.startDate,
  };

  await client.connect();
  try {
    // Prefer Gmail All Mail so archived tickets are included
    let mailbox = 'INBOX';
    try {
      const boxes = await client.list();
      const allMail = boxes.find(
        (b) => b.specialUse === '\\All' || b.path.toLowerCase().includes('all mail')
      );
      if (allMail) mailbox = allMail.path;
    } catch {
      // fall back to INBOX
    }

    callbacks?.onProgress?.({ log: `IMAP (${stored.email}): opening ${mailbox}...` });
    const lock = await client.getMailboxLock(mailbox);
    try {
      const uidSet = new Set<number>();
      for (const kw of FLIGHT_KEYWORDS) {
        try {
          const hits = await client.search({ since: sinceDate, text: kw }, { uid: true });
          if (Array.isArray(hits)) {
            for (const uid of hits) uidSet.add(uid);
          }
        } catch {
          // ignore unsupported search term
        }
      }

      const uids = Array.from(uidSet).sort((a, b) => b - a).slice(0, 400);
      callbacks?.onProgress?.({
        log: `IMAP (${stored.email}): matched ${uids.length} candidate email(s)`,
      });

      for (const uid of uids) {
        const msg = await client.fetchOne(uid, { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        scannedMessages += 1;
        callbacks?.onProgress?.({ scannedMessages: 1 });

        const parsedMail = await simpleParser(msg.source);
        const res = parseFlightDocument(
          {
            html: typeof parsedMail.html === 'string' ? parsedMail.html : undefined,
            text: parsedMail.text || undefined,
            subject: parsedMail.subject || undefined,
            emailDate: parsedMail.date ? parsedMail.date.toISOString() : undefined,
            source: {
              type: 'imap',
              accountEmail: stored.email,
              messageId: String(uid),
            },
          },
          parseOpts
        );
        flights.push(...res.flights);
        cancelledPnrs.push(...res.cancelledPnrs);
        cancelledRoutes.push(...res.cancelledRoutes);
        if (res.skippedOtherPassenger) skippedOtherPassenger += 1;

        if (Array.isArray(parsedMail.attachments)) {
          for (const att of parsedMail.attachments) {
            const isPdf =
              att.contentType === 'application/pdf' ||
              att.filename?.toLowerCase().endsWith('.pdf');
            if (isPdf && Buffer.isBuffer(att.content) && att.content.length < 5 * 1024 * 1024) {
              try {
                const pdfText = await extractPdfText(att.content);
                const pdfRes = parseFlightDocument(
                  {
                    text: pdfText,
                    subject: parsedMail.subject || undefined,
                    emailDate: parsedMail.date ? parsedMail.date.toISOString() : undefined,
                    source: {
                      type: 'imap',
                      accountEmail: stored.email,
                      messageId: String(uid),
                      filename: att.filename,
                    },
                  },
                  parseOpts
                );
                flights.push(...pdfRes.flights);
                cancelledPnrs.push(...pdfRes.cancelledPnrs);
                cancelledRoutes.push(...pdfRes.cancelledRoutes);
                if (pdfRes.skippedOtherPassenger) skippedOtherPassenger += 1;
              } catch {
                // Skip unreadable PDF attachment
              }
            }
          }
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  return {
    flights,
    cancelledPnrs,
    cancelledRoutes,
    scannedMessages,
    skippedOtherPassenger,
  };
}
