import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowSquareOut,
  ArrowsClockwise,
  CalendarBlank,
  Check,
  Copy,
  DownloadSimple,
  EnvelopeSimple,
  MagnifyingGlass,
  MapPin,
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
  connectIcalAccount,
  connectImapAccount,
  deleteAccount,
  deleteFlight,
  getExportFlightsUrl,
  getGoogleAuthStartUrl,
  getSyncStatus,
  importFlightFiles,
  parseSmartText,
  runSync,
  saveOAuthConfig,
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

type ConnectTab = 'imap' | 'ical' | 'google';
type ImportTab = 'maps' | 'files' | 'paste';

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
  const [connectTab, setConnectTab] = useState<ConnectTab>('imap');
  const [importTab, setImportTab] = useState<ImportTab>('maps');

  // Direct Email Inbox (IMAP) form
  const [imapEmail, setImapEmail] = useState('');
  const [imapPassword, setImapPassword] = useState('');
  const [imapLabel, setImapLabel] = useState('');
  const [showAdvancedImap, setShowAdvancedImap] = useState(false);
  const [imapHost, setImapHost] = useState('');
  const [imapPort, setImapPort] = useState('993');
  const [connectingImap, setConnectingImap] = useState(false);

  // Calendar Link (.ics) form
  const [icalUrl, setIcalUrl] = useState('');
  const [icalLabel, setIcalLabel] = useState('');
  const [connectingIcal, setConnectingIcal] = useState(false);

  // Optional Google OAuth config
  const [oauthLabel, setOauthLabel] = useState('Personal');
  const [oauthSetupOpen, setOauthSetupOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [savingOAuth, setSavingOAuth] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  // Sync progress
  const [syncProgress, setSyncProgress] = useState<SyncProgress | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const wasRunningRef = useRef(false);

  // Sync preferences
  const [passengerNames, setPassengerNames] = useState<string[]>(settings.passengerNames);
  const [aliasInput, setAliasInput] = useState('');
  const [filterByPassenger, setFilterByPassenger] = useState(settings.filterByPassenger);
  const [startDate, setStartDate] = useState(settings.startDate);
  const [homeAirport, setHomeAirport] = useState(settings.homeAirport);
  const [savingRules, setSavingRules] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  // Importers
  const fileInputRef = useRef<HTMLInputElement>(null);
  const timelineInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [parsingPaste, setParsingPaste] = useState(false);
  const [verifyingTimeline, setVerifyingTimeline] = useState(false);
  const [timelineSummary, setTimelineSummary] = useState<TimelineVerifySummary | null>(null);

  // Flight log table
  const [search, setSearch] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    setPassengerNames(settings.passengerNames);
    setFilterByPassenger(settings.filterByPassenger);
    setStartDate(settings.startDate);
    setHomeAirport(settings.homeAirport);
  }, [settings]);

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
          if (status.error) onToast(status.error, 'error');
          else onToast(`Sync finished. ${status.importedFlights} flight(s) updated.`, 'success');
        } else if (status.running) {
          wasRunningRef.current = true;
        }
        if (status.running && active) {
          timerId = window.setTimeout(poll, 700);
        }
      } catch {
        // ignore transient errors
      }
    };
    poll();
    return () => {
      active = false;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [onRefreshAll, onToast]);

  const detectedProviderHint = useMemo(() => {
    const email = imapEmail.trim().toLowerCase();
    if (email.endsWith('@gmail.com') || email.endsWith('@googlemail.com')) {
      return {
        label: 'Gmail App Password',
        url: 'https://myaccount.google.com/apppasswords',
      };
    }
    if (email.endsWith('@icloud.com') || email.endsWith('@me.com') || email.endsWith('@mac.com')) {
      return {
        label: 'Apple App-Specific Password',
        url: 'https://appleid.apple.com/account/manage',
      };
    }
    if (
      email.endsWith('@outlook.com') ||
      email.endsWith('@hotmail.com') ||
      email.endsWith('@live.com')
    ) {
      return {
        label: 'Microsoft App Password',
        url: 'https://account.live.com/proofs/manage/additional',
      };
    }
    if (email.includes('@yahoo.')) {
      return {
        label: 'Yahoo App Password',
        url: 'https://login.yahoo.com/account/security/app-passwords',
      };
    }
    return {
      label: 'Get Gmail App Password',
      url: 'https://myaccount.google.com/apppasswords',
    };
  }, [imapEmail]);

  async function handleConnectImap(e: React.FormEvent) {
    e.preventDefault();
    if (!imapEmail.trim() || !imapPassword.trim()) {
      onToast('Enter your email address and App Password.', 'error');
      return;
    }
    setConnectingImap(true);
    try {
      const account = await connectImapAccount({
        email: imapEmail.trim(),
        password: imapPassword.trim(),
        label: imapLabel.trim() || undefined,
        host: imapHost.trim() || undefined,
        port: Number.parseInt(imapPort, 10) || 993,
      });
      setImapEmail('');
      setImapPassword('');
      setImapLabel('');
      await onRefreshAll();
      onToast(`Connected ${account.email}. Click "Sync All Sources" to fetch flights.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not connect inbox.', 'error');
    } finally {
      setConnectingImap(false);
    }
  }

  async function handleConnectIcal(e: React.FormEvent) {
    e.preventDefault();
    if (!icalUrl.trim()) {
      onToast('Paste your private .ics calendar URL.', 'error');
      return;
    }
    setConnectingIcal(true);
    try {
      const account = await connectIcalAccount({
        url: icalUrl.trim(),
        label: icalLabel.trim() || undefined,
      });
      setIcalUrl('');
      setIcalLabel('');
      await onRefreshAll();
      onToast(`Connected calendar "${account.label}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not connect calendar link.', 'error');
    } finally {
      setConnectingIcal(false);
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
      setOauthSetupOpen(false);
      onToast('Google OAuth saved. You can now use Continue with Google.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save OAuth settings.', 'error');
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
      onToast('Could not copy URI.', 'error');
    }
  }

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
          else onToast(`Sync complete. ${s.importedFlights} flight(s) updated.`, 'success');
        }
      };
      window.setTimeout(pollLoop, 300);
    } catch (err) {
      wasRunningRef.current = false;
      onToast(err instanceof Error ? err.message : 'Failed to start sync.', 'error');
    }
  }

  async function handleDisconnect(acc: ConnectedAccount) {
    try {
      await deleteAccount(acc.id, false);
      await onRefreshAll();
      onToast(`Disconnected ${acc.provider === 'ical' ? acc.label : acc.email}.`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not disconnect.', 'error');
    }
  }

  function handleAddAlias() {
    const trimmed = aliasInput.trim();
    if (!trimmed) return;
    if (!passengerNames.includes(trimmed)) setPassengerNames((p) => [...p, trimmed]);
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
      onToast('Sync preferences saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save preferences.', 'error');
    } finally {
      setSavingRules(false);
    }
  }

  function handleDetectHomeAirport() {
    if (!navigator.geolocation) {
      onToast('Browser geolocation is unavailable.', 'error');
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
        onToast(`Nearest airport: ${best.iata} (${best.city}, ${Math.round(bestDist)} km)`, 'success');
      },
      (err) => {
        setLocatingGps(false);
        onToast(`Location unavailable: ${err.message}`, 'error');
      },
      { timeout: 10000 }
    );
  }

  async function handleUploadFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    try {
      const summary = await importFlightFiles(Array.from(fileList));
      setImportSummary(summary);
      await onRefreshAll();
      onToast(`Imported ${summary.imported} flight(s) from ${summary.filesProcessed} file(s).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Import failed.', 'error');
    } finally {
      setImporting(false);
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
        `Verified ${summary.verifiedFlightIds.length} flight(s); discovered ${summary.discoveredFlights.length}.`,
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Timeline verification failed.', 'error');
    } finally {
      setVerifyingTimeline(false);
    }
  }

  async function handleSmartPaste() {
    if (!pasteText.trim()) {
      onToast('Paste a confirmation email or itinerary first.', 'info');
      return;
    }
    setParsingPaste(true);
    try {
      const summary = await parseSmartText(pasteText);
      setImportSummary(summary);
      setPasteText('');
      await onRefreshAll();
      onToast(`Extracted ${summary.imported} flight(s).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not parse text.', 'error');
    } finally {
      setParsingPaste(false);
    }
  }

  async function handleDeleteFlight(id: string) {
    try {
      await deleteFlight(id);
      await onRefreshAll();
      onToast('Flight removed.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete flight.', 'error');
    }
  }

  async function handleClearFlights(revertToDemo: boolean) {
    try {
      await clearFlights(revertToDemo);
      setConfirmClear(false);
      await onRefreshAll();
      onToast(revertToDemo ? 'Reverted to sample flights.' : 'Cleared real flights.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not clear flights.', 'error');
    }
  }

  const filteredFlights = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...flights]
      .sort((a, b) => b.date.localeCompare(a.date))
      .filter((f) => {
        if (!q) return true;
        const orig = getAirport(f.origin);
        const dest = getAirport(f.destination);
        const hay = [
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
        return hay.includes(q);
      });
  }, [flights, search]);

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      {/* Page Title */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-[2.6rem] leading-[1.04] text-[var(--ink)] sm:text-[3.25rem]">
            Accounts &amp; Logbook
          </h1>
          <p className="mt-1.5 max-w-2xl text-[15px] text-[var(--ink-secondary)]">
            Connect as many email inboxes and calendar feeds as you want directly below—no developer
            console required.
          </p>
        </div>

        {accounts.length > 0 && (
          <button
            type="button"
            onClick={() => handleStartSync()}
            disabled={syncProgress?.running}
            className="btn-accent shrink-0"
          >
            <ArrowsClockwise
              size={16}
              className={syncProgress?.running ? 'animate-spin' : ''}
            />
            {syncProgress?.running ? 'Syncing...' : 'Sync All Sources'}
          </button>
        )}
      </div>

      {/* SECTION 1: Simple Multi-Account Connection Hub */}
      <section className="editorial-card overflow-hidden">
        {/* Underline tabs */}
        <div className="flex flex-wrap border-b border-[var(--border)] px-6">
          {[
            { id: 'imap' as const, label: 'Email Inbox (Gmail, iCloud, Outlook)' },
            { id: 'ical' as const, label: 'Calendar Link (.ics)' },
            { id: 'google' as const, label: 'Google Sign-In (OAuth)' },
          ].map((tab) => {
            const active = connectTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setConnectTab(tab.id)}
                className={`relative mr-6 py-4 text-[14px] font-medium transition-colors ${
                  active
                    ? 'text-[var(--ink)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]" />
                )}
              </button>
            );
          })}
        </div>

        <div className="p-6">
          {connectTab === 'imap' && (
            <form onSubmit={handleConnectImap} className="max-w-3xl space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-[14px] leading-relaxed text-[var(--ink-secondary)]">
                  The fastest way to link Gmail, iCloud, Outlook, or Yahoo—no Google Cloud setup.
                  Create a 16-character App Password, paste it below, and we scan read-only for
                  flight confirmations and PDF tickets.
                </p>
                <a
                  href={detectedProviderHint.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 text-[14px] font-medium text-[var(--accent)] underline underline-offset-4 hover:opacity-80"
                >
                  {detectedProviderHint.label}
                  <ArrowSquareOut size={15} />
                </a>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                    Email address
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="tanmay@gmail.com"
                    value={imapEmail}
                    onChange={(e) => setImapEmail(e.target.value)}
                    className="editorial-input"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                    App password
                  </label>
                  <input
                    type="password"
                    required
                    placeholder="xxxx xxxx xxxx xxxx"
                    value={imapPassword}
                    onChange={(e) => setImapPassword(e.target.value)}
                    className="editorial-input font-mono-data"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                    Label (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Personal, Work..."
                    value={imapLabel}
                    onChange={(e) => setImapLabel(e.target.value)}
                    className="editorial-input"
                  />
                </div>
              </div>

              {showAdvancedImap && (
                <div className="grid grid-cols-1 gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                      Custom IMAP Host
                    </label>
                    <input
                      type="text"
                      placeholder="imap.example.com"
                      value={imapHost}
                      onChange={(e) => setImapHost(e.target.value)}
                      className="editorial-input font-mono-data"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                      Port
                    </label>
                    <input
                      type="number"
                      value={imapPort}
                      onChange={(e) => setImapPort(e.target.value)}
                      className="editorial-input font-mono-data"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAdvancedImap((v) => !v)}
                  className="text-[13px] text-[var(--ink-muted)] underline underline-offset-4 hover:text-[var(--ink)]"
                >
                  {showAdvancedImap ? 'Hide custom mail server' : 'Use a custom IMAP server'}
                </button>
                <button type="submit" disabled={connectingImap} className="btn-primary">
                  <EnvelopeSimple size={16} />
                  {connectingImap ? 'Verifying login...' : 'Connect Email Inbox'}
                </button>
              </div>
            </form>
          )}

          {connectTab === 'ical' && (
            <form onSubmit={handleConnectIcal} className="max-w-3xl space-y-4">
              <p className="text-[14px] leading-relaxed text-[var(--ink-secondary)]">
                Paste the secret <code className="font-mono-data text-[13px]">.ics</code> /{' '}
                <code className="font-mono-data text-[13px]">webcal://</code> link from Google
                Calendar (<em>Settings → Secret address in iCal format</em>), Apple Calendar, or
                Outlook. We automatically pull all flight events from it.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-8">
                  <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                    Private Calendar URL (.ics)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                    value={icalUrl}
                    onChange={(e) => setIcalUrl(e.target.value)}
                    className="editorial-input font-mono-data"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                    Calendar Name
                  </label>
                  <input
                    type="text"
                    placeholder="Personal Calendar"
                    value={icalLabel}
                    onChange={(e) => setIcalLabel(e.target.value)}
                    className="editorial-input"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-1">
                <button type="submit" disabled={connectingIcal} className="btn-primary">
                  <CalendarBlank size={16} />
                  {connectingIcal ? 'Checking link...' : 'Add Calendar Link'}
                </button>
              </div>
            </form>
          )}

          {connectTab === 'google' && (
            <div className="max-w-3xl space-y-4">
              {oauthStatus.configured ? (
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div className="space-y-2">
                    <p className="text-[14px] text-[var(--ink-secondary)]">
                      This instance has Google OAuth enabled. Sign in once per Gmail/Calendar
                      account you want to connect.
                    </p>
                    <input
                      type="text"
                      value={oauthLabel}
                      onChange={(e) => setOauthLabel(e.target.value)}
                      placeholder="Account label (Personal, College, Work)"
                      className="editorial-input max-w-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      window.location.href = getGoogleAuthStartUrl({
                        label: oauthLabel,
                        gmail: true,
                        calendar: true,
                      });
                    }}
                    className="btn-primary"
                  >
                    Continue with Google
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-[14px] leading-relaxed text-[var(--ink-secondary)]">
                    For normal personal use, we recommend the <strong>Email Inbox</strong> or{' '}
                    <strong>Calendar Link</strong> tabs—they connect in seconds with zero setup.
                    If you are deploying FlightPassport for a team or want one-click &ldquo;Sign in
                    with Google&rdquo;, add your own OAuth credentials below.
                  </p>
                  <button
                    type="button"
                    onClick={() => setOauthSetupOpen((v) => !v)}
                    className="btn-secondary"
                  >
                    {oauthSetupOpen ? 'Hide OAuth configuration' : 'Configure Google OAuth'}
                  </button>
                </div>
              )}

              {oauthSetupOpen && (
                <form
                  onSubmit={handleSaveOAuth}
                  className="space-y-3 rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                    <span className="text-[var(--ink-secondary)]">
                      Redirect URI:{' '}
                      <code className="font-mono-data text-[var(--ink)]">
                        {oauthStatus.redirectUri}
                      </code>
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyRedirectUri}
                      className="inline-flex items-center gap-1 font-medium text-[var(--accent)]"
                    >
                      {copiedUri ? <Check size={14} /> : <Copy size={14} />}
                      {copiedUri ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      placeholder="Google OAuth Client ID"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      className="editorial-input font-mono-data"
                    />
                    <input
                      type="password"
                      placeholder="Google OAuth Client Secret"
                      value={clientSecret}
                      onChange={(e) => setClientSecret(e.target.value)}
                      className="editorial-input font-mono-data"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button type="submit" disabled={savingOAuth} className="btn-primary">
                      {savingOAuth ? 'Saving...' : 'Save OAuth Credentials'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Connected Accounts List */}
          {accounts.length > 0 && (
            <div className="mt-6 border-t border-[var(--border)] pt-5">
              <div className="mb-3 text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                Connected Sources ({accounts.length})
              </div>
              <div className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)]">
                {accounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[14px]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[var(--ink)]">
                          {acc.provider === 'ical' ? acc.label : acc.email}
                        </span>
                        <span className="rounded-[3px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 font-mono-data text-[11px] uppercase text-[var(--ink-secondary)]">
                          {acc.provider}
                        </span>
                        {acc.label && acc.provider !== 'ical' && (
                          <span className="text-[13px] text-[var(--ink-muted)]">{acc.label}</span>
                        )}
                      </div>
                      <div className="font-mono-data text-[12px] text-[var(--ink-muted)]">
                        {acc.lastSyncedAt
                          ? `Synced ${new Date(acc.lastSyncedAt).toLocaleDateString()} · ${
                              acc.lastFlightCount ?? 0
                            } flights`
                          : 'Not synced yet'}
                        {acc.imapHost ? ` · ${acc.imapHost}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleStartSync([acc.id])}
                        disabled={syncProgress?.running}
                        className="btn-secondary !px-3 !py-1.5 !text-[13px]"
                      >
                        Sync
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDisconnect(acc)}
                        className="btn-secondary !px-2.5 !py-1.5 text-[var(--ink-muted)] hover:text-[var(--accent)]"
                        title="Disconnect source"
                        aria-label="Disconnect"
                      >
                        <Trash size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Inline Sync Progress */}
          {syncProgress && (syncProgress.running || syncProgress.stage !== 'idle') && (
            <div className="mt-5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span className="font-medium text-[var(--ink)]">
                  Status: <span className="font-mono-data uppercase">{syncProgress.stage}</span>
                  {syncProgress.currentAccount ? ` — ${syncProgress.currentAccount}` : ''}
                </span>
                <span className="font-mono-data text-[var(--ink-secondary)]">
                  {syncProgress.scannedMessages} emails · {syncProgress.scannedEvents} events ·{' '}
                  {syncProgress.importedFlights} flights
                </span>
              </div>
              {syncProgress.totalAccounts > 0 && (
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-sm bg-[var(--border)]">
                  <div
                    className="h-full bg-[var(--accent)] transition-all duration-200"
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
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => setShowLogs((v) => !v)}
                    className="text-[12px] text-[var(--ink-secondary)] underline underline-offset-2"
                  >
                    {showLogs ? 'Hide details' : `Show details (${syncProgress.logs.length})`}
                  </button>
                  {showLogs && (
                    <div className="mt-2 max-h-36 overflow-y-auto rounded border border-[var(--border)] bg-[var(--surface)] p-2.5 font-mono-data text-[12px] text-[var(--ink-secondary)]">
                      {syncProgress.logs.slice(-30).map((line, i) => (
                        <div key={i}>{line}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: Additional Sources (Maps Timeline, Upload Files, Smart Paste) & Sync Rules */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="editorial-card overflow-hidden lg:col-span-7">
          <div className="flex flex-wrap border-b border-[var(--border)] px-6">
            {[
              { id: 'maps' as const, label: 'Google Maps Timeline' },
              { id: 'files' as const, label: 'Upload Files' },
              { id: 'paste' as const, label: 'Paste Text' },
            ].map((tab) => {
              const active = importTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setImportTab(tab.id)}
                  className={`relative mr-6 py-3.5 text-[14px] font-medium transition-colors ${
                    active
                      ? 'text-[var(--ink)]'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="p-6">
            {importTab === 'maps' && (
              <div className="space-y-4">
                <p className="text-[14px] leading-relaxed text-[var(--ink-secondary)]">
                  Google stores Maps Timeline on your phone (no cloud API). Export{' '}
                  <strong className="font-medium text-[var(--ink)]">Timeline.json</strong> from{' '}
                  <em>Settings → Location → Timeline → Export Timeline data</em> (or legacy Takeout{' '}
                  <code className="font-mono-data text-[13px]">Records.json</code>) to verify
                  flown tickets and uncover missing flights.
                </p>

                <div className="flex flex-wrap items-center gap-3">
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
                    className="btn-primary"
                  >
                    <ShieldCheck size={16} />
                    {verifyingTimeline ? 'Verifying...' : 'Upload Timeline.json'}
                  </button>
                </div>

                {timelineSummary && (
                  <div className="flex flex-wrap gap-4 border-t border-[var(--border)] pt-3 font-mono-data text-[13px]">
                    <span className="text-[var(--ok-ink)]">
                      {timelineSummary.verifiedFlightIds.length} verified by GPS
                    </span>
                    <span className="text-[var(--info-ink)]">
                      {timelineSummary.discoveredFlights.length} discovered
                    </span>
                    {timelineSummary.unflownWarningIds.length > 0 && (
                      <span className="text-[var(--warn-ink)]">
                        {timelineSummary.unflownWarningIds.length} unverified in span
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {importTab === 'files' && (
              <div className="space-y-4">
                <p className="text-[14px] text-[var(--ink-secondary)]">
                  Drop PDF e-tickets, <code className="font-mono-data text-[13px]">.eml</code> /{' '}
                  <code className="font-mono-data text-[13px]">.mbox</code>,{' '}
                  <code className="font-mono-data text-[13px]">.ics</code>, or exports from{' '}
                  <strong>Flighty, AirTrail, MyFlightRadar24 &amp; OpenFlights</strong>.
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
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-6 py-8 text-center transition-colors ${
                    dragging
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-strong)] bg-[var(--surface-2)] hover:border-[var(--ink)]'
                  }`}
                >
                  <UploadSimple size={24} className="text-[var(--ink-secondary)]" />
                  <div className="mt-2 text-[14px] font-medium text-[var(--ink)]">
                    {importing ? 'Reading uploaded files...' : 'Click or drag files here'}
                  </div>
                  <div className="mt-1 font-mono-data text-[12px] text-[var(--ink-muted)]">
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
                </div>
              </div>
            )}

            {importTab === 'paste' && (
              <div className="space-y-3">
                <p className="text-[14px] text-[var(--ink-secondary)]">
                  Paste any booking confirmation email, SMS, or itinerary snippet to extract flight
                  legs automatically.
                </p>
                <textarea
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="IndiGo 6E 2134 | 14 May 2022 | New Delhi (DEL) 06:15 -> Bengaluru (BLR) 09:00 | PNR: AB12CD | Tanmay Singh"
                  className="editorial-input font-mono-data text-[13px]"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSmartPaste}
                    disabled={parsingPaste}
                    className="btn-primary"
                  >
                    {parsingPaste ? 'Extracting...' : 'Extract Flights'}
                  </button>
                </div>
              </div>
            )}

            {importSummary && (
              <div className="mt-4 border-t border-[var(--border)] pt-3 font-mono-data text-[13px] text-[var(--ok-ink)]">
                {importSummary.imported} imported · {importSummary.duplicatesMerged} merged ·{' '}
                {importSummary.skippedCancelled} cancelled skipped
              </div>
            )}
          </div>
        </section>

        {/* Sync Preferences */}
        <section className="editorial-card p-6 lg:col-span-5">
          <form onSubmit={handleSaveRules} className="flex h-full flex-col justify-between space-y-4">
            <div className="space-y-4">
              <h2 className="font-display text-[1.65rem] leading-none text-[var(--ink)]">
                Sync Preferences
              </h2>

              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                  Passenger name(s)
                </label>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {passengerNames.map((name) => (
                    <span
                      key={name}
                      className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface-2)] px-2.5 py-1 text-[13px] text-[var(--ink)]"
                    >
                      {name}
                      <button
                        type="button"
                        onClick={() => setPassengerNames((p) => p.filter((x) => x !== name))}
                        className="text-[var(--ink-muted)] hover:text-[var(--accent)]"
                        aria-label={`Remove ${name}`}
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
                    className="editorial-input"
                  />
                  <button type="button" onClick={handleAddAlias} className="btn-secondary shrink-0">
                    Add
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 text-[14px] text-[var(--ink-secondary)]">
                <input
                  type="checkbox"
                  checked={filterByPassenger}
                  onChange={(e) => setFilterByPassenger(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                Skip tickets booked solely for other passengers
              </label>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="editorial-input font-mono-data"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-[var(--ink-secondary)]">
                    Home Airport
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      maxLength={3}
                      value={homeAirport}
                      onChange={(e) => setHomeAirport(e.target.value.toUpperCase())}
                      className="editorial-input font-mono-data uppercase"
                    />
                    <button
                      type="button"
                      onClick={handleDetectHomeAirport}
                      disabled={locatingGps}
                      className="btn-secondary !px-2.5"
                      title="Detect nearest airport via GPS"
                      aria-label="Detect nearest airport"
                    >
                      <MapPin size={16} />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end border-t border-[var(--border)] pt-4">
              <button type="submit" disabled={savingRules} className="btn-primary">
                {savingRules ? 'Saving...' : 'Save Preferences'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* SECTION 3: Flight Log Table */}
      <section className="editorial-card overflow-hidden">
        <div className="flex flex-col justify-between gap-4 border-b border-[var(--border)] px-6 py-4 lg:flex-row lg:items-center">
          <div>
            <h2 className="font-display text-[1.85rem] leading-none text-[var(--ink)]">
              Flight Log
            </h2>
            <p className="mt-1 text-[13px] text-[var(--ink-muted)]">
              {filteredFlights.length} of {flights.length} records
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <MagnifyingGlass
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
              />
              <input
                type="text"
                placeholder="Search route, airline, PNR..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="editorial-input !w-56 !pl-9 sm:!w-64"
              />
            </div>

            <button type="button" onClick={onOpenAddFlight} className="btn-accent">
              <Plus size={15} weight="bold" />
              Add Flight
            </button>

            <a href={getExportFlightsUrl('json')} download className="btn-secondary">
              <DownloadSimple size={15} />
              JSON
            </a>
            <a href={getExportFlightsUrl('csv')} download className="btn-secondary">
              <DownloadSimple size={15} />
              CSV
            </a>

            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="btn-secondary text-[var(--accent)]"
              >
                Clear
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleClearFlights(false)}
                  className="btn-accent !px-3 !py-1.5 !text-[13px]"
                >
                  Clear All
                </button>
                <button
                  type="button"
                  onClick={() => handleClearFlights(true)}
                  className="btn-secondary !px-3 !py-1.5 !text-[13px]"
                >
                  Sample Data
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink)]"
                >
                  <X size={15} />
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[14px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-2)] font-mono-data text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                <th className="px-6 py-3">Date</th>
                <th className="py-3 pr-4">Route</th>
                <th className="py-3 pr-4">Airline &amp; Flight</th>
                <th className="py-3 pr-4">Duration</th>
                <th className="py-3 pr-4">Distance</th>
                <th className="py-3 pr-4">Source</th>
                <th className="py-3 pr-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {filteredFlights.map((f) => {
                const orig = getAirport(f.origin);
                const dest = getAirport(f.destination);
                const airline = f.airlineCode ? getAirline(f.airlineCode) : undefined;
                return (
                  <tr
                    key={f.id}
                    className={`hover:bg-[var(--surface-2)]/60 ${
                      f.status === 'cancelled' ? 'opacity-50' : ''
                    }`}
                  >
                    <td className="whitespace-nowrap px-6 py-3.5 font-mono-data text-[13px] text-[var(--ink)]">
                      {f.date}
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="font-mono-data font-semibold text-[var(--ink)]">
                        {f.origin} <span className="text-[var(--accent)]">→</span> {f.destination}
                      </div>
                      <div className="text-[12px] text-[var(--ink-secondary)]">
                        {orig?.city ?? f.origin} to {dest?.city ?? f.destination}
                      </div>
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="text-[var(--ink)]">
                        {f.airlineName || airline?.name || f.airlineCode || '—'}
                      </div>
                      <div className="font-mono-data text-[12px] text-[var(--ink-muted)]">
                        {f.flightNumber || f.aircraft || ''}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-3.5 pr-4 font-mono-data text-[13px] text-[var(--ink)]">
                      <div>{formatDuration(f.durationMinutes)}</div>
                      {(f.departureTime || f.arrivalTime) && (
                        <div className="text-[11px] text-[var(--ink-muted)]">
                          {f.departureTime || '--:--'} – {f.arrivalTime || '--:--'}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-3.5 pr-4 font-mono-data text-[13px] text-[var(--ink)]">
                      <div>{f.distanceKm.toLocaleString()} km</div>
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        {f.distanceMiles.toLocaleString()} mi
                      </div>
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="flex flex-wrap gap-1">
                        {f.sources.map((src, idx) => (
                          <span
                            key={idx}
                            className="rounded-[3px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 font-mono-data text-[11px] uppercase text-[var(--ink-secondary)]"
                          >
                            {src.type === 'maps_timeline'
                              ? 'maps'
                              : src.type === 'ical_url'
                              ? 'cal'
                              : src.type === 'inbound_email'
                              ? 'email'
                              : src.type}
                          </span>
                        ))}
                        {f.locationVerification === 'verified' && (
                          <span
                            className="inline-flex items-center gap-0.5 rounded-[3px] px-1.5 py-0.5 font-mono-data text-[11px] font-medium"
                            style={{ backgroundColor: 'var(--ok-bg)', color: 'var(--ok-ink)' }}
                          >
                            <ShieldCheck size={11} weight="fill" />
                            GPS
                          </span>
                        )}
                        {f.locationVerification === 'unflown_warning' && (
                          <span
                            className="inline-flex items-center gap-0.5 rounded-[3px] px-1.5 py-0.5 font-mono-data text-[11px] font-medium"
                            style={{ backgroundColor: 'var(--warn-bg)', color: 'var(--warn-ink)' }}
                          >
                            <Warning size={11} weight="fill" />
                            CHECK
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-3.5 pr-6 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenEditFlight(f)}
                        className="mr-1 rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
                        title="Edit flight"
                      >
                        <PencilSimple size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFlight(f.id)}
                        className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                        title="Delete flight"
                      >
                        <Trash size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {filteredFlights.length === 0 && (
          <div className="py-12 text-center text-[14px] text-[var(--ink-muted)]">
            No flights match your search.
          </div>
        )}
      </section>
    </div>
  );
}
