import { useCallback, useEffect, useState } from 'react';
import {
  AirplaneTilt,
  Compass,
  FilmSlate,
  IdentificationCard,
  Moon,
  Sun,
  UserCircle,
  X,
} from '@phosphor-icons/react';
import {
  createFlight,
  getAccounts,
  getFlights,
  getOAuthStatus,
  updateFlight,
} from './api';
import { AccountsFlightsView } from './components/AccountsFlightsView';
import { FlightModal } from './components/FlightModal';
import { MapTimelineView } from './components/MapTimelineView';
import { PassportView } from './components/PassportView';
import { VideoStudioView } from './components/VideoStudioView';
import type {
  AppSettings,
  ConnectedAccount,
  FlightRecord,
  OAuthStatus,
  PassportStats,
} from '@shared/types';

type NavTab = 'map' | 'passport' | 'video' | 'accounts';

const DEFAULT_SETTINGS: AppSettings = {
  passengerNames: ['Tanmay Singh'],
  filterByPassenger: true,
  startDate: '2022-05-01',
  homeAirport: 'DEL',
  unitPreference: 'both',
  useDemoData: true,
};

const DEFAULT_OAUTH: OAuthStatus = {
  configured: false,
  source: 'none',
  redirectUri: 'http://localhost:3001/api/auth/google/callback',
  ffmpegAvailable: false,
};

const EMPTY_STATS: PassportStats = {
  totalFlights: 0,
  totalTrips: 0,
  totalKm: 0,
  totalMiles: 0,
  totalDurationMinutes: 0,
  uniqueAirports: 0,
  uniqueCities: 0,
  uniqueCountries: 0,
  uniqueAirlines: 0,
  uniqueRoutes: 0,
  earthCircumnavigations: 0,
  percentToMoon: 0,
  domesticFlights: 0,
  internationalFlights: 0,
  airportsRanked: [],
  countriesRanked: [],
  routesRanked: [],
  airlinesRanked: [],
  yearsAvailable: [],
  timeline: [],
  recommendedPlaybackSeconds: 0,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('map');
  const [yearFilter, setYearFilter] = useState<number | 'all'>('all');
  const [darkMode, setDarkMode] = useState<boolean>(false);

  const [flights, setFlights] = useState<FlightRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [stats, setStats] = useState<PassportStats>(EMPTY_STATS);
  const [allYears, setAllYears] = useState<number[]>([]);
  const [isDemoActive, setIsDemoActive] = useState<boolean>(true);
  const [demoBannerDismissed, setDemoBannerDismissed] = useState<boolean>(false);

  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [oauthStatus, setOauthStatus] = useState<OAuthStatus>(DEFAULT_OAUTH);

  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [editingFlight, setEditingFlight] = useState<FlightRecord | null>(null);

  const [toast, setToast] = useState<{
    message: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);

  const showToast = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
      setToast({ message, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.setAttribute('data-theme', 'charcoal');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }, [darkMode]);

  const refreshData = useCallback(
    async (yr: number | 'all' = yearFilter) => {
      try {
        const [flightRes, accRes, authRes] = await Promise.all([
          getFlights(yr),
          getAccounts(),
          getOAuthStatus(),
        ]);
        setFlights(flightRes.flights);
        setSettings(flightRes.settings);
        setStats(flightRes.stats);
        setIsDemoActive(flightRes.isDemoActive);
        setAccounts(accRes);
        setOauthStatus(authRes);
        if (yr === 'all') {
          setAllYears(flightRes.stats.yearsAvailable);
        } else if (flightRes.stats.yearsAvailable.length > 0) {
          setAllYears((prev) =>
            prev.length > 0 ? prev : flightRes.stats.yearsAvailable
          );
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Could not reach the FlightPassport server.',
          'error'
        );
      }
    },
    [yearFilter, showToast]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const connected = params.get('connected');
    const errorParam = params.get('error');

    if (tabParam === 'accounts' || connected || errorParam) {
      setActiveTab('accounts');
    }
    if (connected) {
      showToast(`Connected ${connected}. Ready to sync.`, 'success');
    } else if (errorParam) {
      showToast(errorParam, 'error');
    }

    if (tabParam || connected || errorParam) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    refreshData('all');
  }, [refreshData, showToast]);

  const handleYearFilterChange = useCallback(
    async (yr: number | 'all') => {
      setYearFilter(yr);
      await refreshData(yr);
    },
    [refreshData]
  );

  async function handleSaveFlight(payload: Partial<FlightRecord>, existingId?: string) {
    if (existingId) {
      await updateFlight(existingId, payload);
      showToast('Flight updated.', 'success');
    } else {
      await createFlight(payload);
      showToast('Flight added to logbook.', 'success');
    }
    await refreshData(yearFilter);
  }

  const navItems: Array<{ id: NavTab; label: string; icon: typeof Compass }> = [
    { id: 'map', label: 'Map', icon: Compass },
    { id: 'passport', label: 'Passport', icon: IdentificationCard },
    { id: 'video', label: 'Video', icon: FilmSlate },
    { id: 'accounts', label: 'Accounts', icon: UserCircle },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      {/* Architectural Top Navigation Bar — zero pills, crisp hairline underline tabs */}
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className="flex shrink-0 items-center gap-2.5 text-left"
          >
            <AirplaneTilt size={22} weight="regular" className="text-[var(--accent)]" />
            <span className="font-display text-[1.6rem] leading-none text-[var(--ink)]">
              FlightPassport
            </span>
          </button>

          {/* Desktop horizontal underline navigation */}
          <nav
            className="hidden h-full items-center gap-8 md:flex"
            aria-label="Primary Navigation"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative flex h-full items-center text-[15px] font-medium transition-colors ${
                    active
                      ? 'text-[var(--ink)]'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right controls — crisp rectangular buttons */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('accounts')}
              className="btn-secondary !py-1.5 !text-[13px]"
              title="Connected accounts"
            >
              <span className="font-mono-data">{accounts.length}</span>
              <span className="hidden sm:inline">connected</span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="btn-secondary !px-2.5 !py-1.5"
              title={darkMode ? 'Switch to light paper theme' : 'Switch to dark charcoal theme'}
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </div>
      </header>

      {/* Quiet hairline notice when viewing sample data */}
      {isDemoActive && !demoBannerDismissed && (
        <div className="border-b border-[var(--border)] bg-[var(--surface-2)]">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[14px] text-[var(--ink-secondary)] sm:px-6 lg:px-8">
            <span>
              Showing sample flights for{' '}
              <strong className="font-medium text-[var(--ink)]">
                {settings.passengerNames[0] || 'Tanmay Singh'}
              </strong>{' '}
              (May 2022–2026). Connect an email inbox, calendar link, or upload tickets to load your
              own history.
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveTab('accounts')}
                className="font-medium text-[var(--accent)] underline underline-offset-4 hover:opacity-80"
              >
                Connect accounts
              </button>
              <button
                type="button"
                onClick={() => setDemoBannerDismissed(true)}
                className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)]"
                aria-label="Dismiss notice"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast message */}
      {toast && (
        <div className="fixed bottom-20 right-4 z-50 max-w-md md:bottom-6 md:right-6">
          <div
            className="flex items-center gap-3 rounded-md border px-4 py-3 text-[14px] font-medium"
            style={{
              backgroundColor:
                toast.tone === 'error'
                  ? 'var(--accent-soft)'
                  : toast.tone === 'success'
                  ? 'var(--ok-bg)'
                  : 'var(--surface)',
              borderColor:
                toast.tone === 'error'
                  ? 'var(--accent)'
                  : toast.tone === 'success'
                  ? 'var(--ok-ink)'
                  : 'var(--border-strong)',
              color:
                toast.tone === 'error'
                  ? 'var(--accent)'
                  : toast.tone === 'success'
                  ? 'var(--ok-ink)'
                  : 'var(--ink)',
            }}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="opacity-70 hover:opacity-100"
              aria-label="Close notification"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="pb-20 md:pb-0">
        {activeTab === 'map' && (
          <MapTimelineView
            flights={flights}
            allYears={allYears}
            yearFilter={yearFilter}
            onYearFilterChange={handleYearFilterChange}
            darkMode={darkMode}
          />
        )}

        {activeTab === 'passport' && (
          <PassportView
            flights={flights}
            settings={settings}
            stats={stats}
            allYears={allYears}
            yearFilter={yearFilter}
            onYearFilterChange={handleYearFilterChange}
            darkMode={darkMode}
          />
        )}

        {activeTab === 'video' && (
          <VideoStudioView
            flights={flights}
            settings={settings}
            allYears={allYears}
            oauthStatus={oauthStatus}
            darkMode={darkMode}
          />
        )}

        {activeTab === 'accounts' && (
          <AccountsFlightsView
            flights={flights}
            settings={settings}
            accounts={accounts}
            oauthStatus={oauthStatus}
            onRefreshAll={() => refreshData(yearFilter)}
            onOpenAddFlight={() => {
              setEditingFlight(null);
              setModalOpen(true);
            }}
            onOpenEditFlight={(f) => {
              setEditingFlight(f);
              setModalOpen(true);
            }}
            onToast={showToast}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)] md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Mobile Navigation"
      >
        <div className="grid grid-cols-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 py-2.5 text-[12px] font-medium ${
                  active ? 'text-[var(--ink)]' : 'text-[var(--ink-muted)]'
                }`}
              >
                {active && (
                  <span className="absolute inset-x-4 top-0 h-[2px] bg-[var(--accent)]" />
                )}
                <Icon size={20} weight={active ? 'fill' : 'regular'} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Add / Edit Flight Modal */}
      <FlightModal
        open={modalOpen}
        flight={editingFlight}
        defaultPassengerName={settings.passengerNames[0]}
        onClose={() => {
          setModalOpen(false);
          setEditingFlight(null);
        }}
        onSave={handleSaveFlight}
      />
    </div>
  );
}
