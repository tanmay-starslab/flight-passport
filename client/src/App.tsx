import { useCallback, useEffect, useState } from 'react';
import {
  FilmStrip,
  Flashlight,
  GlobeHemisphereEast,
  GoogleLogo,
  IdentificationCard,
  UsersThree,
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
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('map');
  const [yearFilter, setYearFilter] = useState<number | 'all'>('all');
  const [blacklight, setBlacklight] = useState<boolean>(false);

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

  // Apply UV blacklight theme attribute to document root
  useEffect(() => {
    if (blacklight) {
      document.documentElement.setAttribute('data-theme', 'blacklight');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }, [blacklight]);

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
          err instanceof Error ? err.message : 'Unable to reach FlightPassport backend.',
          'error'
        );
      }
    },
    [yearFilter, showToast]
  );

  // Initial load + URL query parameter handling (OAuth redirect return)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const connected = params.get('connected');
    const errorParam = params.get('error');

    if (tabParam === 'accounts' || connected || errorParam) {
      setActiveTab('accounts');
    }
    if (connected) {
      showToast(`Connected ${connected} — ready to sync!`, 'success');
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
      showToast('Flight leg updated.', 'success');
    } else {
      await createFlight(payload);
      showToast('Flight leg added to passport.', 'success');
    }
    await refreshData(yearFilter);
  }

  const navItems: Array<{ id: NavTab; label: string; icon: typeof GlobeHemisphereEast }> = [
    { id: 'map', label: 'Map', icon: GlobeHemisphereEast },
    { id: 'passport', label: 'Passport', icon: IdentificationCard },
    { id: 'video', label: 'Video Studio', icon: FilmStrip },
    { id: 'accounts', label: 'Accounts & Data', icon: UsersThree },
  ];

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[var(--bg-obsidian)] text-[var(--text-primary)]">
      {/* Subtle fixed SVG grain overlay */}
      <div className="grain-overlay" aria-hidden="true" />

      {/* Floating Fluid Island Top Navigation */}
      <header className="sticky top-0 z-40 px-3 pt-3 sm:px-6 sm:pt-4">
        <nav className="mx-auto flex max-w-5xl items-center justify-between gap-2 rounded-full border border-white/12 bg-[#0B101B]/80 px-3 py-2 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-2xl sm:px-4">
          {/* Brand Mark */}
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className="flex shrink-0 items-center gap-2.5 pl-1 text-left"
          >
            <svg
              viewBox="0 0 32 32"
              className="h-7 w-7 shrink-0"
              aria-hidden="true"
            >
              <circle
                cx="16"
                cy="16"
                r="14"
                fill="none"
                stroke={blacklight ? '#22D3EE' : '#F5B041'}
                strokeWidth="1.5"
                opacity="0.7"
              />
              <path
                d="M7 19.5C12 12 20 10.5 25 11.5L18.5 16.5L21 21L15.5 18L11 22L12.5 17.5L7 19.5Z"
                fill={blacklight ? '#E879F9' : '#38BDF8'}
              />
            </svg>
            <span className="hidden font-display text-sm font-bold tracking-tight text-white sm:inline">
              FlightPassport
            </span>
          </button>

          {/* 4 Navigation Pills (desktop) */}
          <div className="hidden items-center gap-1 rounded-full bg-white/[0.04] p-1 md:flex">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ease-aviation ${
                    active
                      ? 'bg-[#F5B041] text-[#06090F] shadow-sm'
                      : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <Icon size={15} weight={active ? 'regular' : 'light'} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Right Utility Pills: UV Blacklight + Connected Accounts Count */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setBlacklight((b) => !b)}
              title="Toggle UV Blacklight Mode"
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition ${
                blacklight
                  ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200 shadow-[0_0_20px_rgba(34,211,238,0.28)]'
                  : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              <Flashlight size={15} weight="light" />
              <span className="hidden lg:inline">UV</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('accounts')}
              title="Connected Google Accounts"
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1.5 font-mono-telemetry text-xs text-slate-200 transition hover:bg-white/[0.08]"
            >
              <GoogleLogo size={14} weight="bold" className="text-[#38BDF8]" />
              <span>{accounts.length}</span>
            </button>
          </div>
        </nav>
      </header>

      {/* Dismissible Demo Mode Banner */}
      {isDemoActive && !demoBannerDismissed && (
        <div className="mx-auto mt-2.5 max-w-5xl px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F5B041]/25 bg-[#F5B041]/10 px-4 py-2 text-xs text-amber-100 backdrop-blur-md sm:rounded-full sm:py-1.5">
            <span className="truncate">
              Previewing sample May 2022–2026 journey for{' '}
              <strong>{settings.passengerNames[0] || 'Tanmay Singh'}</strong> • Connect Gmail &amp;
              Calendar to import your real flights
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('accounts')}
                className="rounded-full bg-[#F5B041] px-3 py-0.5 text-[11px] font-bold text-[#06090F] transition hover:brightness-110"
              >
                Connect Accounts
              </button>
              <button
                type="button"
                onClick={() => setDemoBannerDismissed(true)}
                className="rounded-full p-0.5 text-amber-200/80 hover:text-white"
                aria-label="Dismiss demo notice"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Notification Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md">
          <div
            className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-xl ${
              toast.tone === 'error'
                ? 'border-rose-500/40 bg-rose-950/90 text-rose-100'
                : toast.tone === 'success'
                ? 'border-emerald-400/40 bg-emerald-950/90 text-emerald-100'
                : 'border-white/15 bg-[#0B101B]/95 text-slate-100'
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="rounded-full p-0.5 opacity-70 hover:opacity-100"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Active View */}
      <main className="relative z-10 pb-24 md:pb-0">
        {activeTab === 'map' && (
          <MapTimelineView
            flights={flights}
            allYears={allYears}
            yearFilter={yearFilter}
            onYearFilterChange={handleYearFilterChange}
            blacklight={blacklight}
          />
        )}

        {activeTab === 'passport' && (
          <PassportView
            flights={flights}
            settings={settings}
            allYears={allYears}
            yearFilter={yearFilter}
            onYearFilterChange={handleYearFilterChange}
            blacklight={blacklight}
            onToggleBlacklight={() => setBlacklight((b) => !b)}
          />
        )}

        {activeTab === 'video' && (
          <VideoStudioView
            flights={flights}
            settings={settings}
            allYears={allYears}
            oauthStatus={oauthStatus}
            blacklight={blacklight}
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

      {/* Fixed Mobile Bottom Tab Bar (PWA / iOS / Android friendly) */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#06090F]/90 backdrop-blur-2xl md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Mobile Navigation"
      >
        <div className="grid grid-cols-4 px-2 py-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-semibold transition ${
                  active ? 'text-[#F5B041]' : 'text-slate-400'
                }`}
              >
                <Icon size={19} weight={active ? 'fill' : 'light'} />
                <span>{item.id === 'accounts' ? 'Sync' : item.id === 'video' ? 'Video' : item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Manual Add/Edit Flight Modal */}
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
