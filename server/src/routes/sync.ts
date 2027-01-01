import { Router } from 'express';
import { z } from 'zod';
import type { FlightRecord, SyncProgress } from '../../../shared/types';
import { deduplicateAndApplyCancellations } from '../parser/dedup';
import { syncCalendarAccount } from '../services/calendarSync';
import { syncGmailAccount } from '../services/gmailSync';
import { syncIcalAccount } from '../services/icalSync';
import { syncImapAccount } from '../services/imapSync';
import {
  getAccounts,
  getFlights,
  getStore,
  setFlights,
  updateAccount,
  updateSettings,
} from '../store';

const runSyncSchema = z.object({
  accountIds: z.array(z.string()).optional(),
});

let syncProgress: SyncProgress = {
  running: false,
  stage: 'idle',
  processedAccounts: 0,
  totalAccounts: 0,
  scannedMessages: 0,
  scannedEvents: 0,
  importedFlights: 0,
  skippedCancelled: 0,
  skippedOtherPassenger: 0,
  logs: [],
};

function pushLog(msg: string): void {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
  syncProgress.logs = [...syncProgress.logs.slice(-99), line];
}

async function runSyncJob(accountIds?: string[]): Promise<void> {
  const store = getStore();
  const allAccounts = getAccounts();
  const targets =
    accountIds && accountIds.length > 0
      ? allAccounts.filter((a) => accountIds.includes(a.id))
      : allAccounts;

  if (targets.length === 0) {
    syncProgress = {
      running: false,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      stage: 'error',
      processedAccounts: 0,
      totalAccounts: 0,
      scannedMessages: 0,
      scannedEvents: 0,
      importedFlights: 0,
      skippedCancelled: 0,
      skippedOtherPassenger: 0,
      logs: ['No connected Google accounts selected for sync.'],
      error: 'No connected Google accounts found.',
    };
    return;
  }

  syncProgress = {
    running: true,
    startedAt: new Date().toISOString(),
    stage: 'searching',
    processedAccounts: 0,
    totalAccounts: targets.length,
    scannedMessages: 0,
    scannedEvents: 0,
    importedFlights: 0,
    skippedCancelled: 0,
    skippedOtherPassenger: 0,
    logs: [],
  };

  pushLog(`Starting sync across ${targets.length} account(s)...`);

  const allIncoming: FlightRecord[] = [];
  const allCancelledPnrs: string[] = [];
  const allCancelledRoutes: Array<{ origin: string; destination: string; date?: string }> = [];

  try {
    for (const acc of targets) {
      syncProgress.currentAccount = acc.email;
      syncProgress.stage = 'searching';
      pushLog(`Syncing ${acc.email} (${acc.label})...`);

      const accFlights: FlightRecord[] = [];

      if (acc.provider === 'imap') {
        const imapRes = await syncImapAccount(acc.id, store.settings, {
          onProgress: (delta) => {
            if (delta.scannedMessages) {
              syncProgress.scannedMessages += delta.scannedMessages;
              syncProgress.stage = 'parsing';
            }
            if (delta.log) pushLog(delta.log);
          },
        });
        accFlights.push(...imapRes.flights);
        allCancelledPnrs.push(...imapRes.cancelledPnrs);
        allCancelledRoutes.push(...imapRes.cancelledRoutes);
        syncProgress.skippedOtherPassenger += imapRes.skippedOtherPassenger;
        pushLog(
          `Inbox (${acc.email}): ${imapRes.flights.length} flight leg(s) extracted from ${imapRes.scannedMessages} message(s)`
        );
      } else if (acc.provider === 'ical') {
        const icalRes = await syncIcalAccount(acc.id, store.settings, {
          onProgress: (delta) => {
            if (delta.scannedEvents) {
              syncProgress.scannedEvents += delta.scannedEvents;
              syncProgress.stage = 'parsing';
            }
            if (delta.log) pushLog(delta.log);
          },
        });
        accFlights.push(...icalRes.flights);
        allCancelledPnrs.push(...icalRes.cancelledPnrs);
        allCancelledRoutes.push(...icalRes.cancelledRoutes);
        syncProgress.skippedOtherPassenger += icalRes.skippedOtherPassenger;
        pushLog(
          `Calendar Link (${acc.label}): ${icalRes.flights.length} flight event(s) extracted from ${icalRes.scannedEvents} event(s)`
        );
      } else {
        if (acc.syncGmail) {
          const gmailRes = await syncGmailAccount(acc.id, store.settings, {
            onProgress: (delta) => {
              if (delta.scannedMessages) {
                syncProgress.scannedMessages += delta.scannedMessages;
                syncProgress.stage = 'parsing';
              }
              if (delta.log) pushLog(delta.log);
            },
          });
          accFlights.push(...gmailRes.flights);
          allCancelledPnrs.push(...gmailRes.cancelledPnrs);
          allCancelledRoutes.push(...gmailRes.cancelledRoutes);
          syncProgress.skippedOtherPassenger += gmailRes.skippedOtherPassenger;
          pushLog(
            `Gmail (${acc.email}): ${gmailRes.flights.length} flight leg(s) extracted from ${gmailRes.scannedMessages} message(s)`
          );
        }

        if (acc.syncCalendar) {
          const calRes = await syncCalendarAccount(acc.id, store.settings, {
            onProgress: (delta) => {
              if (delta.scannedEvents) {
                syncProgress.scannedEvents += delta.scannedEvents;
                syncProgress.stage = 'parsing';
              }
              if (delta.log) pushLog(delta.log);
            },
          });
          accFlights.push(...calRes.flights);
          allCancelledPnrs.push(...calRes.cancelledPnrs);
          allCancelledRoutes.push(...calRes.cancelledRoutes);
          syncProgress.skippedOtherPassenger += calRes.skippedOtherPassenger;
          pushLog(
            `Calendar (${acc.email}): ${calRes.flights.length} flight event(s) extracted from ${calRes.scannedEvents} event(s)`
          );
        }
      }

      allIncoming.push(...accFlights);
      syncProgress.processedAccounts += 1;

      updateAccount(acc.id, {
        lastSyncedAt: new Date().toISOString(),
        lastFlightCount: accFlights.length,
      });
    }

    syncProgress.stage = 'deduplicating';
    pushLog('Deduplicating flights and applying cancellations...');

    const existingReal = getFlights().filter((f) => !f.isDemo);
    const dedup = deduplicateAndApplyCancellations(
      existingReal,
      allIncoming,
      allCancelledPnrs,
      allCancelledRoutes
    );

    setFlights(dedup.flights);
    if (dedup.flights.length > 0 && store.settings.useDemoData) {
      updateSettings({ useDemoData: false });
    }

    syncProgress.importedFlights = dedup.addedCount + dedup.mergedCount;
    syncProgress.skippedCancelled = dedup.cancelledCount;
    syncProgress.stage = 'done';
    syncProgress.running = false;
    syncProgress.currentAccount = undefined;
    syncProgress.finishedAt = new Date().toISOString();
    pushLog(
      `Done! ${dedup.flights.length} total flight(s) (${dedup.addedCount} added, ${dedup.mergedCount} merged, ${dedup.cancelledCount} cancelled removed).`
    );
  } catch (err) {
    syncProgress.running = false;
    syncProgress.stage = 'error';
    syncProgress.currentAccount = undefined;
    syncProgress.finishedAt = new Date().toISOString();
    syncProgress.error = (err as Error).message;
    pushLog(`Sync error: ${(err as Error).message}`);
  }
}

export function createSyncRouter(): Router {
  const router = Router();

  router.post('/run', (req, res) => {
    if (syncProgress.running) {
      res.status(409).json({
        started: false,
        error: 'A sync job is already running.',
        progress: syncProgress,
      });
      return;
    }

    const parsed = runSyncSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid sync request body' });
      return;
    }

    void runSyncJob(parsed.data.accountIds);
    res.json({ started: true });
  });

  router.get('/status', (_req, res) => {
    res.json(syncProgress);
  });

  return router;
}
