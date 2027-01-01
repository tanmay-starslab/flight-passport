import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowsClockwise,
  Check,
  CloudArrowUp,
  Copy,
  DownloadSimple,
  EnvelopeSimple,
  GearSix,
  GoogleLogo,
  MagnifyingGlass,
  MapPin,
  NotePencil,
  PencilSimple,
  Plus,
  ShieldCheck,
  Trash,
  UploadSimple,
  Warning,
  X,
} from '@phosphor-icons/react';
import {
  clearFlights,
  deleteAccount,
  deleteFlight,
  getExportFlightsUrl,
  getGoogleAuthStartUrl,
  getSyncStatus,
  importFlightFiles,
  parseSmartText,
  runSync,
  saveOAuthConfig,
  updateAccount,
  updateSettings,
  verifyMapsTimeline,
} from '../api';
import { AIRPORTS, formatDuration, getAirline, getAirport, haversineDistanceKm } from '@shared/airports';
import type {
  AppSettings,
  ConnectedAccount,
  FlightRecord,
  ImportSummary,
  OAuthStatus,
  SyncProgress,
  TimelineVerifySummary,
} from '@shared/types';

interface AccountsFlightsViewProps {
  flights: FlightRecord[];
  settings: AppSettings;
  accounts: ConnectedAccount[];
  oauthStatus: OAuthStatus;
  onRefreshAll: () => Promise<void>;
  onOpenAddFlight: () => void;
  onOpenEditFlight: (flight: FlightRecord) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function AccountsFlightsView({
  flights,
  settings,
  accounts,
  oauthStatus,
  onRefreshAll,
  onOpenAddFlight,
  onOpenEditFlight,
  onToast,
}: AccountsFlightsViewProps) {
  // Connect account inline options
  const [newLabel, setNewLabel] = useState('Personal');
  const [newSyncGmail, setNewSyncGmail] = useState(true);
  const [newSyncCalendar, setNewSyncCalendar] = useState(true);

  // OAuth Setup Drawer
  const [setupOpen, setSetupOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [savingOAuth, setSavingOAuth] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  // Sync progress polling
  const [syncProgress, setSyncProgress] = useState<SyncProgress | null>(null);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const wasRunningRef = useRef(false);

  // Sync rules form
  const [passengerNames, setPassengerNames] = useState<string[]>(settings.passengerNames);
  const [aliasInput, setAliasInput] = useState('');
  const [filterByPassenger, setFilterByPassenger] = useState(settings.filterByPassenger);
  const [startDate, setStartDate] = useState(settings.startDate);
  const [homeAirport, setHomeAirport] = useState(settings.homeAirport);
  const [savingRules, setSavingRules] = useState(false);

  // File importer & Smart Paste
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [importerTab, setImporterTab] = useState<'files' | 'paste'>('files');
  const [pasteText, setPasteText] = useState('');
  const [parsingPaste, setParsingPaste] = useState(false);

  // Google Maps Timeline cross-verification
  const timelineInputRef = useRef<HTMLInputElement>(null);
  const [verifyingTimeline, setVerifyingTimeline] = useState(false);
  const [timelineSummary, setTimelineSummary] = useState<TimelineVerifySummary | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);

  // Flight log table filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'confirmed' | 'cancelled'>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    setPassengerNames(settings.passengerNames);
    setFilterByPassenger(settings.filterByPassenger);
    setStartDate(settings.startDate);
    setHomeAirport(settings.homeAirport);
  }, [settings]);

  // Poll /api/sync/status on mount and while running
  useEffect(() => {
    let active = true;
    let timerId: number | undefined;

    const poll = async () => {
      try {
        const status = await getSyncStatus();
        if (!active) return;
        setSyncProgress(status);

        if (wasRunningRef.current && !status.running) {
          wasRunningRef.current = false;
          await onRefreshAll();
          if (status.error) {
            onToast(status.error, 'error');
          } else {
            onToast(`Sync finished — ${status.importedFlights} flights imported.`, 'success');
          }
        } else if (status.running) {
          wasRunningRef.current = true;
        }

        if (status.running && active) {
          timerId = window.setTimeout(poll, 700);
        }
      } catch {
        // ignore transient poll errors
      }
    };

    poll();
    return () => {
      active = false;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [onRefreshAll, onToast]);

  async function handleStartSync(accountIds?: string[]) {
    try {
      wasRunningRef.current = true;
      await runSync(accountIds);
      const pollLoop = async () => {
        const s = await getSyncStatus();
        setSyncProgress(s);
        if (s.running) {
          window.setTimeout(pollLoop, 700);
        } else {
          wasRunningRef.current = false;
          await onRefreshAll();
          if (s.error) onToast(s.error, 'error');
          else onToast(`Sync complete — ${s.importedFlights} flights imported.`, 'success');
        }
      };
      window.setTimeout(pollLoop, 300);
    } catch (err) {
      wasRunningRef.current = false;
      onToast(err instanceof Error ? err.message : 'Failed to start sync', 'error');
    }
  }

  async function handleSaveOAuth(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId.trim() || !clientSecret.trim()) {
      onToast('Both Client ID and Client Secret are required.', 'error');
      return;
    }
    setSavingOAuth(true);
    try {
      await saveOAuthConfig({
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim(),
        redirectUri: oauthStatus.redirectUri,
      });
      await onRefreshAll();
      setClientSecret('');
      setSetupOpen(false);
      onToast('Google OAuth credentials saved locally!', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save OAuth config', 'error');
    } finally {
      setSavingOAuth(false);
    }
  }

  async function handleCopyRedirectUri() {
    try {
      await navigator.clipboard.writeText(oauthStatus.redirectUri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      onToast('Could not copy to clipboard', 'error');
    }
  }

  async function handleToggleAccountScope(
    acc: ConnectedAccount,
    field: 'syncGmail' | 'syncCalendar'
  ) {
    try {
      await updateAccount(acc.id, { [field]: !acc[field] });
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update account', 'error');
    }
  }

  async function handleDisconnect(acc: ConnectedAccount) {
    try {
      await deleteAccount(acc.id, false);
      await onRefreshAll();
      onToast(`Disconnected ${acc.email}`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to disconnect account', 'error');
    }
  }

  function handleAddAlias() {
    const trimmed = aliasInput.trim();
    if (!trimmed) return;
    if (!passengerNames.includes(trimmed)) {
      setPassengerNames((prev) => [...prev, trimmed]);
    }
    setAliasInput('');
  }

  async function handleSaveRules(e: React.FormEvent) {
    e.preventDefault();
    setSavingRules(true);
    try {
      await updateSettings({
        passengerNames: passengerNames.length > 0 ? passengerNames : ['Tanmay Singh'],
        filterByPassenger,
        startDate,
        homeAirport: homeAirport.trim().toUpperCase() || 'DEL',
      });
      await onRefreshAll();
      onToast('Automated sync rules saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save rules', 'error');
    } finally {
      setSavingRules(false);
    }
  }

  async function handleUploadFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    try {
      const summary = await importFlightFiles(Array.from(fileList));
      setImportSummary(summary);
      await onRefreshAll();
      onToast(
        `Processed ${summary.filesProcessed} file(s): ${summary.imported} flights imported.`,
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'File import failed', 'error');
    } finally {
      setImporting(false);
    }
  }

  async function handleSmartPaste() {
    if (!pasteText.trim()) {
      onToast('Paste an email confirmation or flight itinerary first.', 'info');
      return;
    }
    setParsingPaste(true);
    try {
      const summary = await parseSmartText(pasteText);
      setImportSummary(summary);
      setPasteText('');
      await onRefreshAll();
      if (summary.imported > 0) {
        onToast(`Smart Paste extracted ${summary.imported} flight(s)!`, 'success');
      } else if (summary.skippedOtherPassenger > 0) {
        onToast('Skipped — ticket passenger did not match your configured name filter.', 'info');
      } else {
        onToast('No new confirmed flights found in pasted text.', 'info');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Smart Paste failed', 'error');
    } finally {
      setParsingPaste(false);
    }
  }

  async function handleTimelineFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setVerifyingTimeline(true);
    try {
      const summary = await verifyMapsTimeline(Array.from(fileList));
      setTimelineSummary(summary);
      await onRefreshAll();
      onToast(
        `Timeline verified ${summary.verifiedFlightIds.length} flight(s), found ${summary.discoveredFlights.length} unlogged.`,
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Timeline verification failed', 'error');
    } finally {
      setVerifyingTimeline(false);
    }
  }

  function handleDetectHomeAirport() {
    if (!navigator.geolocation) {
      onToast('Browser geolocation is not available.', 'error');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        let best = AIRPORTS[0];
        let bestDist = Infinity;
        for (const ap of AIRPORTS) {
          const d = haversineDistanceKm(latitude, longitude, ap.lat, ap.lon);
          if (d < bestDist) {
            bestDist = d;
            best = ap;
          }
        }
        setHomeAirport(best.iata);
        setLocatingGps(false);
        onToast(`Nearest airport detected: ${best.iata} (${best.city}, ${Math.round(bestDist)} km away)`, 'success');
      },
      (err) => {
        setLocatingGps(false);
        onToast(`Location access denied or unavailable: ${err.message}`, 'error');
      },
      { timeout: 10000 }
    );
  }

  async function handleDeleteFlight(id: string) {
    try {
      await deleteFlight(id);
      await onRefreshAll();
      onToast('Flight removed.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete flight', 'error');
    }
  }

  async function handleClearFlights(revertToDemo: boolean) {
    try {
      await clearFlights(revertToDemo);
      setConfirmClear(false);
      await onRefreshAll();
      onToast(
        revertToDemo ? 'Reverted to sample demo flights.' : 'Cleared real flights.',
        'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to clear flights', 'error');
    }
  }

  const filteredFlights = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...flights]
      .sort((a, b) => b.date.localeCompare(a.date))
      .filter((f) => {
        if (statusFilter !== 'all' && f.status !== statusFilter) return false;
        if (!q) return true;
        const orig = getAirport(f.origin);
        const dest = getAirport(f.destination);
        const haystack = [
          f.origin,
          f.destination,
          orig?.city,
          dest?.city,
          f.airlineName,
          f.airlineCode,
          f.flightNumber,
          f.pnr,
          f.passengerName,
          f.date,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
  }, [flights, search, statusFilter]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 pb-16 pt-4 sm:px-6">
      {/* SECTION 1: Connected Google Accounts */}
      <div className="bezel-outer">
        <div className="bezel-inner p-6">
          <div className="flex flex-col justify-between gap-4 border-b border-white/[0.08] pb-5 lg:flex-row lg:items-center">
            <div>
              <div className="flex items-center gap-2">
                <GoogleLogo size={20} weight="bold" className="text-[#F5B041]" />
                <h2 className="font-display text-xl font-bold text-white">
                  Connected Google Accounts
                </h2>
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 font-mono-telemetry text-[11px] text-[#38BDF8]">
                  {accounts.length} linked
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Link multiple Gmail &amp; Google Calendar accounts (Personal, College, Work) for
                one-click automated flight discovery.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSetupOpen((o) => !o)}
                className="flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.08]"
              >
                <GearSix size={15} weight="light" />
                OAuth Setup
              </button>

              {accounts.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleStartSync()}
                  disabled={syncProgress?.running}
                  className="flex items-center gap-1.5 rounded-full bg-[#38BDF8] px-4 py-2 text-xs font-bold text-[#06090F] shadow-lg transition hover:brightness-110 disabled:opacity-50"
                >
                  <ArrowsClockwise
                    size={15}
                    weight="bold"
                    className={syncProgress?.running ? 'animate-spin' : ''}
                  />
                  {syncProgress?.running ? 'Syncing Accounts...' : 'Sync All Accounts Now'}
                </button>
              )}
            </div>
          </div>

          {/* Unconfigured OAuth Banner */}
          {!oauthStatus.configured && (
            <div className="mt-5 flex flex-col justify-between gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3.5 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <Warning size={20} weight="fill" className="mt-0.5 shrink-0 text-amber-300" />
                <div>
                  <div className="text-xs font-semibold text-amber-100">
                    Google OAuth isn&apos;t configured yet
                  </div>
                  <p className="mt-0.5 text-xs text-amber-200/80">
                    Add your own Google Cloud Client ID &amp; Secret in 2 minutes so all ticket
                    parsing stays 100% local on your machine.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSetupOpen(true)}
                className="shrink-0 rounded-full bg-[#F5B041] px-4 py-2 text-xs font-bold text-[#06090F] transition hover:brightness-110"
              >
                Open 2-Min OAuth Setup
              </button>
            </div>
          )}

          {/* 2-Minute Google OAuth Setup Drawer */}
          {setupOpen && (
            <div className="mt-5 rounded-2xl border border-[#38BDF8]/30 bg-[#06090F]/90 p-5">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-bold text-white">
                    2-Minute Google OAuth Setup
                  </h3>
                  <p className="text-xs text-slate-400">
                    Credentials are saved locally on your server and never committed to git.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSetupOpen(false)}
                  className="rounded-full p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <ol className="space-y-2 text-xs text-slate-300">
                  <li className="flex gap-2">
                    <span className="font-mono-telemetry text-[#F5B041]">01</span>
                    <span>Create a Google Cloud project at console.cloud.google.com.</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-mono-telemetry text-[#F5B041]">02</span>
                    <span>
                      Enable <strong>Gmail API</strong> and <strong>Google Calendar API</strong>.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-mono-telemetry text-[#F5B041]">03</span>
                    <span>
                      Configure OAuth Consent Screen (External) &amp; add your Gmail addresses as
                      Test Users.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-mono-telemetry text-[#F5B041]">04</span>
                    <span>
                      Create an <strong>OAuth 2.0 Web Client ID</strong> with this exact Redirect URI:
                    </span>
                  </li>
                </ol>

                <div className="space-y-3">
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Authorized Redirect URI
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <code className="truncate font-mono-telemetry text-xs text-[#38BDF8]">
                        {oauthStatus.redirectUri}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyRedirectUri}
                        className="flex shrink-0 items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/[0.14]"
                      >
                        {copiedUri ? <Check size={13} /> : <Copy size={13} />}
                        {copiedUri ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleSaveOAuth} className="space-y-2.5">
                    <input
                      type="text"
                      placeholder={
                        oauthStatus.clientIdPreview
                          ? `Current: ${oauthStatus.clientIdPreview}`
                          : 'Google OAuth Client ID'
                      }
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-[#0B101B] px-3.5 py-2 font-mono-telemetry text-xs text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                    />
                    <input
                      type="password"
                      placeholder="Google OAuth Client Secret"
                      value={clientSecret}
                      onChange={(e) => setClientSecret(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-[#0B101B] px-3.5 py-2 font-mono-telemetry text-xs text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingOAuth}
                      className="rounded-full bg-[#38BDF8] px-5 py-2 text-xs font-bold text-[#06090F] transition hover:brightness-110 disabled:opacity-50"
                    >
                      {savingOAuth ? 'Saving...' : 'Save OAuth Credentials'}
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}

          {/* Connect New Account Controls */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Label (Personal, College, Work)"
                className="w-48 rounded-xl border border-white/10 bg-[#06090F] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
              />
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={newSyncGmail}
                  onChange={(e) => setNewSyncGmail(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#F5B041]"
                />
                Gmail
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={newSyncCalendar}
                  onChange={(e) => setNewSyncCalendar(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#38BDF8]"
                />
                Calendar
              </label>
            </div>

            <button
              type="button"
              onClick={() => {
                if (!oauthStatus.configured) {
                  setSetupOpen(true);
                  onToast('Configure your Google OAuth Client ID & Secret first.', 'info');
                  return;
                }
                window.location.href = getGoogleAuthStartUrl({
                  label: newLabel,
                  gmail: newSyncGmail,
                  calendar: newSyncCalendar,
                });
              }}
              className="flex items-center gap-2 rounded-full bg-[#F5B041] px-5 py-2 text-xs font-bold text-[#06090F] shadow-md transition hover:brightness-110"
            >
              <Plus size={15} weight="bold" />
              Connect Google Account
            </button>
          </div>

          {/* Live Sync Progress Panel */}
          {syncProgress && (syncProgress.running || syncProgress.stage !== 'idle') && (
            <div className="mt-4 rounded-2xl border border-[#38BDF8]/25 bg-[#06090F]/80 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      syncProgress.running
                        ? 'animate-pulse bg-[#38BDF8]'
                        : syncProgress.stage === 'error'
                        ? 'bg-rose-400'
                        : 'bg-emerald-400'
                    }`}
                  />
                  <span className="font-mono-telemetry text-xs font-semibold uppercase tracking-wider text-white">
                    Sync Stage: {syncProgress.stage}
                  </span>
                  {syncProgress.currentAccount && (
                    <span className="font-mono-telemetry text-xs text-[#38BDF8]">
                      ({syncProgress.currentAccount})
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 font-mono-telemetry text-[11px] text-slate-300">
                  <span>Msgs: {syncProgress.scannedMessages}</span>
                  <span>Events: {syncProgress.scannedEvents}</span>
                  <span className="text-emerald-300">Imported: {syncProgress.importedFlights}</span>
                  <span className="text-slate-400">
                    Skipped cancelled: {syncProgress.skippedCancelled}
                  </span>
                  <span className="text-slate-400">
                    Other pax: {syncProgress.skippedOtherPassenger}
                  </span>
                </div>
              </div>

              {syncProgress.totalAccounts > 0 && (
                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#F5B041] to-[#38BDF8] transition-all duration-300"
                    style={{
                      width: `${
                        syncProgress.running
                          ? Math.max(
                              12,
                              Math.round(
                                (syncProgress.processedAccounts / syncProgress.totalAccounts) * 100
                              )
                            )
                          : 100
                      }%`,
                    }}
                  />
                </div>
              )}

              {syncProgress.logs.length > 0 && (
                <div className="mt-2.5">
                  <button
                    type="button"
                    onClick={() => setLogsExpanded((x) => !x)}
                    className="font-mono-telemetry text-[11px] text-slate-400 hover:text-white"
                  >
                    {logsExpanded ? 'Hide' : 'Show'} live sync logs ({syncProgress.logs.length})
                  </button>
                  {logsExpanded && (
                    <div className="mt-2 max-h-36 overflow-y-auto rounded-xl border border-white/10 bg-black/50 p-2.5 font-mono-telemetry text-[11px] text-slate-300">
                      {syncProgress.logs.slice(-40).map((line, i) => (
                        <div key={i} className="leading-relaxed">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Connected Accounts Grid */}
          {accounts.length > 0 && (
            <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.03] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      {acc.picture ? (
                        <img
                          src={acc.picture}
                          alt={acc.name}
                          className="h-10 w-10 shrink-0 rounded-full border border-white/15 object-cover"
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 font-display text-sm font-bold text-[#F5B041]">
                          {(acc.name || acc.email).slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-white">
                            {acc.name}
                          </span>
                          <span className="rounded-full bg-[#F5B041]/15 px-2 py-0.5 font-mono-telemetry text-[10px] font-semibold text-[#F5B041]">
                            {acc.label}
                          </span>
                        </div>
                        <div className="truncate font-mono-telemetry text-xs text-slate-400">
                          {acc.email}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDisconnect(acc)}
                      className="rounded-full p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                      title="Disconnect account"
                    >
                      <Trash size={15} weight="light" />
                    </button>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleAccountScope(acc, 'syncGmail')}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          acc.syncGmail
                            ? 'bg-[#F5B041]/20 text-[#F5B041] ring-1 ring-[#F5B041]/40'
                            : 'bg-white/[0.04] text-slate-500'
                        }`}
                      >
                        Gmail
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleAccountScope(acc, 'syncCalendar')}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          acc.syncCalendar
                            ? 'bg-[#38BDF8]/20 text-[#38BDF8] ring-1 ring-[#38BDF8]/40'
                            : 'bg-white/[0.04] text-slate-500'
                        }`}
                      >
                        Calendar
                      </button>
                    </div>

                    <div className="font-mono-telemetry text-[10px] text-slate-400">
                      {acc.lastFlightCount !== undefined ? `${acc.lastFlightCount} flights · ` : ''}
                      {acc.lastSyncedAt
                        ? new Date(acc.lastSyncedAt).toLocaleDateString()
                        : 'Never synced'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* SECTION 2 & 3: Automated Sync Rules + Drag & Drop Importer */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Sync Rules */}
        <div className="bezel-outer lg:col-span-6">
          <form onSubmit={handleSaveRules} className="bezel-inner flex h-full flex-col justify-between p-6">
            <div>
              <h2 className="font-display text-lg font-bold text-white">Automated Sync Rules</h2>
              <p className="mt-1 text-xs text-slate-400">
                Keep bookings booked for friends/family out of your passport while capturing your
                aliases automatically.
              </p>

              <div className="mt-4 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Passenger Name(s) / Aliases
                  </label>
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {passengerNames.map((name) => (
                      <span
                        key={name}
                        className="flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.05] px-3 py-1 text-xs text-white"
                      >
                        {name}
                        <button
                          type="button"
                          onClick={() =>
                            setPassengerNames((prev) => prev.filter((item) => item !== name))
                          }
                          className="text-slate-400 hover:text-rose-300"
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Add alias (e.g. T. Singh)"
                      value={aliasInput}
                      onChange={(e) => setAliasInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddAlias();
                        }
                      }}
                      className="flex-1 rounded-xl border border-white/10 bg-[#06090F] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddAlias}
                      className="rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.1]"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={filterByPassenger}
                    onChange={(e) => setFilterByPassenger(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#F5B041]"
                  />
                  Filter tickets by passenger name (skip bookings solely for other travelers)
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Sync Start Date
                    </label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Home Airport (IATA)
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        maxLength={3}
                        value={homeAirport}
                        onChange={(e) => setHomeAirport(e.target.value.toUpperCase())}
                        className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2 font-mono-telemetry text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleDetectHomeAirport}
                        disabled={locatingGps}
                        title="Detect nearest airport via GPS"
                        className="flex shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] px-2.5 text-[#38BDF8] transition hover:bg-white/[0.1] disabled:opacity-50"
                      >
                        <MapPin size={15} weight={locatingGps ? 'fill' : 'light'} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end border-t border-white/[0.06] pt-4">
              <button
                type="submit"
                disabled={savingRules}
                className="rounded-full bg-[#F5B041] px-5 py-2 text-xs font-bold text-[#06090F] transition hover:brightness-110 disabled:opacity-50"
              >
                {savingRules ? 'Saving...' : 'Save Sync Rules'}
              </button>
            </div>
          </form>
        </div>

        {/* Universal Importer + Smart Paste */}
        <div className="bezel-outer lg:col-span-6">
          <div className="bezel-inner flex h-full flex-col justify-between p-6">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <EnvelopeSimple size={19} weight="light" className="text-[#38BDF8]" />
                  <h2 className="font-display text-lg font-bold text-white">
                    Universal Importer &amp; Smart Paste
                  </h2>
                </div>
                <div className="flex rounded-full bg-white/[0.05] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setImporterTab('files')}
                    className={`rounded-full px-3 py-1 font-semibold transition ${
                      importerTab === 'files'
                        ? 'bg-[#38BDF8] text-[#06090F]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Drop Files
                  </button>
                  <button
                    type="button"
                    onClick={() => setImporterTab('paste')}
                    className={`flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition ${
                      importerTab === 'paste'
                        ? 'bg-[#F5B041] text-[#06090F]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <NotePencil size={12} weight="regular" />
                    Smart Paste
                  </button>
                </div>
              </div>

              {importerTab === 'files' ? (
                <>
                  <p className="mt-1.5 text-xs text-slate-400">
                    Supports PDF e-tickets, <code className="text-slate-300">.eml</code> /{' '}
                    <code className="text-slate-300">.mbox</code>, calendar{' '}
                    <code className="text-slate-300">.ics</code>, Google Maps{' '}
                    <code className="text-slate-300">Timeline.json</code>, plus{' '}
                    <strong>Flighty, AirTrail, MyFlightRadar24 &amp; OpenFlights</strong> CSV/JSON.
                  </p>

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      handleUploadFiles(e.dataTransfer.files);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-7 text-center transition ${
                      dragging
                        ? 'border-[#38BDF8] bg-[#38BDF8]/10'
                        : 'border-white/15 bg-white/[0.02] hover:border-white/30 hover:bg-white/[0.04]'
                    }`}
                  >
                    <CloudArrowUp size={32} weight="light" className="text-[#38BDF8]" />
                    <div className="mt-2 text-sm font-semibold text-white">
                      {importing ? 'Parsing uploaded files...' : 'Drag & drop tickets or exports'}
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      .pdf · .eml · .mbox · .ics · .csv · .json
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.eml,.mbox,.ics,.csv,.json"
                      onChange={(e) => handleUploadFiles(e.target.files)}
                      className="hidden"
                    />
                    <span className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.05] px-4 py-1.5 text-xs font-medium text-slate-200">
                      <UploadSimple size={14} weight="light" />
                      Browse Files
                    </span>
                  </div>
                </>
              ) : (
                <div className="mt-3 space-y-3">
                  <p className="text-xs text-slate-400">
                    Inspired by <strong>fly-log</strong>: paste any raw booking confirmation, SMS,
                    or email snippet and FlightPassport extracts legs automatically.
                  </p>
                  <textarea
                    rows={5}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder="Example: IndiGo 6E 2134 | 14 May 2022 | New Delhi (DEL) 06:15 → Bengaluru (BLR) 09:00 | PNR: AB12CD | Passenger: Tanmay Singh"
                    className="w-full rounded-2xl border border-white/10 bg-[#06090F] p-3 font-mono-telemetry text-xs text-white placeholder:text-slate-500 focus:border-[#F5B041]/60 focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSmartPaste}
                      disabled={parsingPaste}
                      className="rounded-full bg-[#F5B041] px-5 py-2 text-xs font-bold text-[#06090F] transition hover:brightness-110 disabled:opacity-50"
                    >
                      {parsingPaste ? 'Extracting...' : 'Extract Flights'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {importSummary && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-4 py-2.5 font-mono-telemetry text-xs text-emerald-200">
                <span>{importSummary.imported} imported</span>
                <span>{importSummary.duplicatesMerged} duplicates merged</span>
                <span>{importSummary.skippedCancelled} cancelled skipped</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 3B: Google Maps Timeline Cross-Verification */}
      <div className="bezel-outer">
        <div className="bezel-inner flex flex-col justify-between gap-4 p-6 lg:flex-row lg:items-center">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <MapPin size={20} weight="fill" className="text-emerald-400" />
              <h2 className="font-display text-lg font-bold text-white">
                Google Maps Timeline Cross-Verification
              </h2>
              <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 font-mono-telemetry text-[10px] font-semibold text-emerald-300">
                ON-DEVICE JSON
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              Google moved Maps Timeline on-device and does not expose a cloud OAuth API for
              location history. Export your phone&apos;s <strong className="text-slate-200">Timeline.json</strong>{' '}
              (<em>Settings → Location → Location Services → Timeline → Export Timeline data</em>)
              or legacy <strong className="text-slate-200">Records.json</strong> to verify flown
              tickets, flag unflown bookings, and discover flights missing from email.
            </p>
            {timelineSummary && (
              <div className="mt-3 flex flex-wrap gap-2 font-mono-telemetry text-[11px]">
                <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-emerald-200">
                  {timelineSummary.verifiedFlightIds.length} verified by GPS
                </span>
                <span className="rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-1 text-[#38BDF8]">
                  {timelineSummary.discoveredFlights.length} discovered flights
                </span>
                {timelineSummary.unflownWarningIds.length > 0 && (
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-amber-200">
                    {timelineSummary.unflownWarningIds.length} unverified in span
                  </span>
                )}
                {timelineSummary.dateRange && (
                  <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-slate-300">
                    Span: {timelineSummary.dateRange.start} → {timelineSummary.dateRange.end}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <input
              ref={timelineInputRef}
              type="file"
              multiple
              accept=".json"
              onChange={(e) => handleTimelineFiles(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => timelineInputRef.current?.click()}
              disabled={verifyingTimeline}
              className="flex items-center gap-2 rounded-full bg-emerald-400 px-5 py-2.5 text-xs font-bold text-[#06090F] shadow-lg transition hover:brightness-110 disabled:opacity-50"
            >
              <ShieldCheck size={16} weight="bold" />
              {verifyingTimeline ? 'Cross-Verifying...' : 'Upload Timeline.json'}
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 4: Chronological Flight Log */}
      <div className="bezel-outer">
        <div className="bezel-inner p-6">
          <div className="mb-5 flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div>
              <h2 className="font-display text-xl font-bold text-white">Chronological Flight Log</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                {filteredFlights.length} of {flights.length} flight records shown
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <MagnifyingGlass
                  size={15}
                  weight="light"
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  placeholder="Search route, city, airline, PNR..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-56 rounded-full border border-white/10 bg-[#06090F] py-2 pl-9 pr-3.5 text-xs text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none sm:w-64"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | 'confirmed' | 'cancelled')
                }
                className="rounded-full border border-white/10 bg-[#06090F] px-3.5 py-2 text-xs text-white focus:outline-none"
              >
                <option value="all">All Status</option>
                <option value="confirmed">Confirmed</option>
                <option value="cancelled">Cancelled</option>
              </select>

              <button
                type="button"
                onClick={onOpenAddFlight}
                className="flex items-center gap-1.5 rounded-full bg-[#F5B041] px-4 py-2 text-xs font-bold text-[#06090F] transition hover:brightness-110"
              >
                <Plus size={14} weight="bold" />
                Add Flight
              </button>

              <a
                href={getExportFlightsUrl('json')}
                download
                className="flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08]"
              >
                <DownloadSimple size={14} weight="light" />
                JSON
              </a>
              <a
                href={getExportFlightsUrl('csv')}
                download
                className="flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08]"
              >
                <DownloadSimple size={14} weight="light" />
                CSV
              </a>

              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="rounded-full border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
                >
                  Clear Real Flights
                </button>
              ) : (
                <div className="flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-1">
                  <button
                    type="button"
                    onClick={() => handleClearFlights(false)}
                    className="rounded-full bg-rose-500 px-2.5 py-1 text-[11px] font-bold text-white"
                  >
                    Clear All
                  </button>
                  <button
                    type="button"
                    onClick={() => handleClearFlights(true)}
                    className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white"
                  >
                    Revert Demo
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="p-1 text-slate-300 hover:text-white"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] font-mono-telemetry text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-3 pr-4">Date</th>
                  <th className="py-3 pr-4">Route</th>
                  <th className="py-3 pr-4">Airline &amp; Flight</th>
                  <th className="py-3 pr-4">Time &amp; Duration</th>
                  <th className="py-3 pr-4">Distance</th>
                  <th className="py-3 pr-4">PNR / Pax</th>
                  <th className="py-3 pr-4">Sources</th>
                  <th className="py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredFlights.map((f) => {
                  const orig = getAirport(f.origin);
                  const dest = getAirport(f.destination);
                  const airline = f.airlineCode ? getAirline(f.airlineCode) : undefined;
                  return (
                    <tr
                      key={f.id}
                      className={`transition hover:bg-white/[0.025] ${
                        f.status === 'cancelled' ? 'opacity-50' : ''
                      }`}
                    >
                      <td className="whitespace-nowrap py-3 pr-4 font-mono-telemetry text-slate-200">
                        {f.date}
                      </td>
                      <td className="py-3 pr-4">
                        <div className="font-mono-telemetry font-semibold text-white">
                          <span className="text-[#F5B041]">{f.origin}</span> →{' '}
                          <span className="text-[#38BDF8]">{f.destination}</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {orig?.city ?? f.origin} → {dest?.city ?? f.destination}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2 text-slate-200">
                          {airline && (
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: airline.color }}
                            />
                          )}
                          <span>{f.airlineName || airline?.name || f.airlineCode || '—'}</span>
                        </div>
                        <div className="font-mono-telemetry text-[11px] text-slate-400">
                          {f.flightNumber || f.aircraft || ''}
                        </div>
                      </td>
                      <td className="whitespace-nowrap py-3 pr-4 font-mono-telemetry text-slate-300">
                        <div>{formatDuration(f.durationMinutes)}</div>
                        {(f.departureTime || f.arrivalTime) && (
                          <div className="text-[11px] text-slate-500">
                            {f.departureTime || '--:--'} → {f.arrivalTime || '--:--'}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-3 pr-4 font-mono-telemetry text-slate-200">
                        <div>{f.distanceKm.toLocaleString()} km</div>
                        <div className="text-[11px] text-slate-500">
                          {f.distanceMiles.toLocaleString()} mi
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="font-mono-telemetry text-slate-200">{f.pnr || '—'}</div>
                        <div className="truncate text-[11px] text-slate-400">
                          {f.passengerName || '—'}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-wrap gap-1">
                          {f.sources.map((src, idx) => (
                            <span
                              key={idx}
                              className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono-telemetry text-[10px] uppercase text-slate-300"
                            >
                              {src.type === 'maps_timeline' ? 'maps' : src.type}
                            </span>
                          ))}
                          {f.locationVerification === 'verified' && (
                            <span
                              title={f.locationNote || 'Verified by Google Maps Timeline'}
                              className="inline-flex items-center gap-0.5 rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2 py-0.5 font-mono-telemetry text-[10px] font-semibold text-emerald-300"
                            >
                              <ShieldCheck size={10} weight="fill" />
                              GPS
                            </span>
                          )}
                          {f.locationVerification === 'maps_discovered' && (
                            <span
                              title={f.locationNote || 'Discovered via Google Maps Timeline'}
                              className="inline-flex items-center gap-0.5 rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/15 px-2 py-0.5 font-mono-telemetry text-[10px] font-semibold text-[#38BDF8]"
                            >
                              <MapPin size={10} weight="fill" />
                              MAPS
                            </span>
                          )}
                          {f.locationVerification === 'unflown_warning' && (
                            <span
                              title={f.locationNote || 'Check Timeline — no GPS match'}
                              className="inline-flex items-center gap-0.5 rounded-full border border-amber-400/30 bg-amber-400/15 px-2 py-0.5 font-mono-telemetry text-[10px] font-semibold text-amber-300"
                            >
                              <Warning size={10} weight="fill" />
                              CHECK
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenEditFlight(f)}
                          className="mr-1 rounded-full p-1.5 text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
                          title="Edit flight"
                        >
                          <PencilSimple size={15} weight="light" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFlight(f.id)}
                          className="rounded-full p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                          title="Delete flight"
                        >
                          <Trash size={15} weight="light" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card Collapse */}
          <div className="space-y-3 md:hidden">
            {filteredFlights.map((f) => (
              <div
                key={f.id}
                className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-telemetry text-xs text-slate-400">{f.date}</span>
                  <div className="flex gap-1">
                    {f.sources.map((s, i) => (
                      <span
                        key={i}
                        className="rounded-full bg-white/[0.06] px-2 py-0.5 font-mono-telemetry text-[10px] uppercase text-slate-300"
                      >
                        {s.type}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-mono-telemetry text-lg font-bold text-white">
                    <span className="text-[#F5B041]">{f.origin}</span> →{' '}
                    <span className="text-[#38BDF8]">{f.destination}</span>
                  </span>
                  <span className="font-mono-telemetry text-xs text-slate-300">
                    {f.distanceKm.toLocaleString()} km
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    {f.airlineName || f.airlineCode || 'Flight'} {f.flightNumber || ''}
                  </span>
                  <span>{formatDuration(f.durationMinutes)}</span>
                </div>
                <div className="mt-3 flex items-center justify-end gap-2 border-t border-white/[0.06] pt-2.5">
                  <button
                    type="button"
                    onClick={() => onOpenEditFlight(f)}
                    className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-200"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteFlight(f.id)}
                    className="rounded-full border border-rose-500/30 px-3 py-1 text-xs text-rose-300"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>

          {filteredFlights.length === 0 && (
            <div className="py-12 text-center text-sm text-slate-400">
              No flights match your search filter.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
