export interface Airport {
  iata: string;
  name: string;
  city: string;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
  tz: string;
}

export interface Airline {
  iata: string;
  name: string;
  color: string;
}

export type FlightSourceType =
  | 'gmail'
  | 'imap'
  | 'calendar'
  | 'ical_url'
  | 'inbound_email'
  | 'maps_timeline'
  | 'pdf'
  | 'eml'
  | 'ics'
  | 'csv'
  | 'json'
  | 'manual'
  | 'demo';

export interface FlightSource {
  type: FlightSourceType;
  accountEmail?: string;
  messageId?: string;
  filename?: string;
}

export interface FlightRecord {
  id: string;
  date: string; // YYYY-MM-DD
  departureTime?: string; // HH:MM
  arrivalTime?: string; // HH:MM
  origin: string; // 3-letter IATA
  destination: string; // 3-letter IATA
  airlineCode?: string;
  airlineName?: string;
  flightNumber?: string;
  aircraft?: string;
  seat?: string;
  cabin?: string;
  pnr?: string;
  passengerName?: string;
  durationMinutes: number;
  durationEstimated?: boolean;
  distanceKm: number;
  distanceMiles: number;
  status: 'confirmed' | 'cancelled';
  confidence: 'high' | 'medium' | 'low';
  notes?: string;
  isDemo?: boolean;
  locationVerification?: 'verified' | 'unflown_warning' | 'maps_discovered';
  locationNote?: string;
  sources: FlightSource[];
}

export type AccountProvider = 'google' | 'imap' | 'ical';

export interface ConnectedAccount {
  id: string;
  provider: AccountProvider;
  email: string;
  name: string;
  picture?: string;
  label: string;
  scopes: string[];
  syncGmail: boolean;
  syncCalendar: boolean;
  hasRefreshToken: boolean;
  imapHost?: string;
  imapPort?: number;
  calendarUrlPreview?: string;
  connectedAt: string;
  lastSyncedAt?: string;
  lastFlightCount?: number;
}

export interface AppSettings {
  passengerNames: string[];
  filterByPassenger: boolean;
  startDate: string; // YYYY-MM-DD
  homeAirport: string; // IATA
  unitPreference: 'both' | 'km' | 'miles';
  useDemoData: boolean;
}

export interface OAuthStatus {
  configured: boolean;
  source: 'env' | 'local' | 'none';
  redirectUri: string;
  clientIdPreview?: string;
  ffmpegAvailable: boolean;
}

export type SyncStage =
  | 'idle'
  | 'searching'
  | 'parsing'
  | 'deduplicating'
  | 'done'
  | 'error';

export interface SyncProgress {
  running: boolean;
  startedAt?: string;
  finishedAt?: string;
  currentAccount?: string;
  stage: SyncStage;
  processedAccounts: number;
  totalAccounts: number;
  scannedMessages: number;
  scannedEvents: number;
  importedFlights: number;
  skippedCancelled: number;
  skippedOtherPassenger: number;
  logs: string[];
  error?: string;
}

export interface TripGroup {
  id: string;
  startDate: string;
  endDate: string;
  flights: FlightRecord[];
  origin: string;
  destination: string;
  totalKm: number;
  totalMiles: number;
  totalDurationMinutes: number;
}

export interface CumulativePoint {
  flightIndex: number;
  flight: FlightRecord;
  date: string;
  cumulativeKm: number;
  cumulativeMiles: number;
  cumulativeDurationMinutes: number;
  cumulativeFlights: number;
  cumulativeTrips: number;
  cumulativeAirports: number;
  cumulativeCountries: number;
  pacingWeight: number;
  recommendedDurationSec: number;
}

export interface RankedAirport {
  airport: Airport;
  visits: number;
  firstDate: string;
}

export interface RankedCountry {
  country: string;
  countryCode: string;
  visits: number;
  firstDate: string;
}

export interface RankedRoute {
  origin: string;
  destination: string;
  count: number;
  distanceKm: number;
}

export interface RankedAirline {
  code: string;
  name: string;
  color: string;
  count: number;
  km: number;
}

export interface PassportStats {
  totalFlights: number;
  totalTrips: number;
  totalKm: number;
  totalMiles: number;
  totalDurationMinutes: number;
  uniqueAirports: number;
  uniqueCities: number;
  uniqueCountries: number;
  uniqueAirlines: number;
  uniqueRoutes: number;
  earthCircumnavigations: number;
  percentToMoon: number;
  domesticFlights: number;
  internationalFlights: number;
  longestFlight?: FlightRecord;
  shortestFlight?: FlightRecord;
  mostFlownRoute?: RankedRoute;
  mostVisitedAirport?: RankedAirport;
  topAirline?: RankedAirline;
  busiestYear?: { year: number; flights: number; km: number };
  busiestMonth?: { month: string; flights: number; km: number };
  airportsRanked: RankedAirport[];
  countriesRanked: RankedCountry[];
  routesRanked: RankedRoute[];
  airlinesRanked: RankedAirline[];
  yearsAvailable: number[];
  timeline: CumulativePoint[];
  recommendedPlaybackSeconds: number;
}

export type GlobeMapStyle = 'satellite' | 'voyager' | 'vector' | 'night';

export type VideoQualityPreset = 'compact' | 'standard' | 'archival';

export type VideoCodecChoice = 'h264' | 'hevc';

export interface VideoConfig {
  aspectRatio: '9:16' | '16:9';
  theme: GlobeMapStyle;
  title: string;
  subtitle: string;
  yearFilter: number | 'all';
  secondsPerFlight: number;
  unitMode: 'both' | 'km' | 'miles';
  showLabels: boolean;
  showAirlines: boolean;
  fps?: 30 | 60;
  quality?: VideoQualityPreset;
  codec?: VideoCodecChoice;
}

export interface FlightsApiResponse {
  flights: FlightRecord[];
  settings: AppSettings;
  stats: PassportStats;
  isDemoActive: boolean;
}

export interface ImportSummary {
  imported: number;
  duplicatesMerged: number;
  skippedCancelled: number;
  skippedOtherPassenger: number;
  filesProcessed: number;
  flights: FlightRecord[];
}

export interface TimelineVerifySummary {
  segmentsFound: number;
  verifiedFlightIds: string[];
  unflownWarningIds: string[];
  discoveredFlights: FlightRecord[];
  dateRange?: { start: string; end: string };
}
