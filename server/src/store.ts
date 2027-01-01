import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AccountProvider,
  AppSettings,
  ConnectedAccount,
  FlightRecord,
} from '../../shared/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = process.env.FLIGHT_PASSPORT_DATA_DIR
  ? path.resolve(process.env.FLIGHT_PASSPORT_DATA_DIR)
  : path.join(PROJECT_ROOT, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const OAUTH_PATH = path.join(DATA_DIR, 'oauth.json');

export interface StoredTokens {
  access_token?: string | null;
  refresh_token?: string | null;
  expiry_date?: number | null;
  scope?: string;
  token_type?: string | null;
}

export interface StoredImapConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
}

export interface StoredAccount extends ConnectedAccount {
  tokens: StoredTokens;
  imapConfig?: StoredImapConfig;
  icalUrl?: string;
}

export interface StoreData {
  settings: AppSettings;
  accounts: StoredAccount[];
  flights: FlightRecord[];
}

export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
}

function getDefaultSettings(): AppSettings {
  return {
    passengerNames: [process.env.DEFAULT_PASSENGER_NAME || 'Tanmay Singh'],
    filterByPassenger: true,
    startDate: process.env.DEFAULT_START_DATE || '2022-05-01',
    homeAirport: 'DEL',
    unitPreference: 'both',
    useDemoData: true,
  };
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function loadStoreFromDisk(): StoreData {
  const defaults = getDefaultSettings();
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return { settings: defaults, accounts: [], flights: [] };
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    return {
      settings: {
        ...defaults,
        ...(parsed.settings ?? {}),
        passengerNames:
          Array.isArray(parsed.settings?.passengerNames) &&
          parsed.settings.passengerNames.length > 0
            ? parsed.settings.passengerNames
            : defaults.passengerNames,
      },
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      flights: Array.isArray(parsed.flights) ? parsed.flights : [],
    };
  } catch {
    return { settings: defaults, accounts: [], flights: [] };
  }
}

let cachedStore: StoreData | null = null;

function readStore(): StoreData {
  if (!cachedStore) {
    cachedStore = loadStoreFromDisk();
  }
  return cachedStore;
}

function persistStore(store: StoreData): void {
  cachedStore = store;
  atomicWriteJson(STORE_PATH, store);
}

function maskUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    const tail = parsed.pathname.split('/').filter(Boolean).pop() || '';
    const shortTail = tail.length > 10 ? `...${tail.slice(-8)}` : tail;
    return `${parsed.hostname}/${shortTail}`;
  } catch {
    return 'calendar-feed.ics';
  }
}

export function toPublicAccount(acc: StoredAccount): ConnectedAccount {
  const { tokens, imapConfig, icalUrl, ...publicPart } = acc;
  const provider: AccountProvider = acc.provider || 'google';
  return {
    ...publicPart,
    provider,
    imapHost: imapConfig?.host || acc.imapHost,
    imapPort: imapConfig?.port || acc.imapPort,
    calendarUrlPreview: maskUrl(icalUrl) || acc.calendarUrlPreview,
    hasRefreshToken:
      provider === 'google'
        ? Boolean(tokens?.refresh_token || acc.hasRefreshToken)
        : Boolean(imapConfig?.password || icalUrl),
  };
}

export function getStore(): StoreData {
  const store = readStore();
  return {
    settings: { ...store.settings, passengerNames: [...store.settings.passengerNames] },
    accounts: store.accounts.map((a) => ({ ...a, tokens: { ...a.tokens } })),
    flights: [...store.flights],
  };
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const store = readStore();
  const nextSettings: AppSettings = {
    ...store.settings,
    ...patch,
    passengerNames: Array.isArray(patch.passengerNames)
      ? patch.passengerNames.map((n) => n.trim()).filter(Boolean)
      : store.settings.passengerNames,
  };
  persistStore({ ...store, settings: nextSettings });
  return nextSettings;
}

export function getAccounts(): ConnectedAccount[] {
  return readStore().accounts.map(toPublicAccount);
}

export function getStoredAccount(id: string): StoredAccount | undefined {
  return readStore().accounts.find((a) => a.id === id);
}

export function getStoredAccounts(): StoredAccount[] {
  return readStore().accounts;
}

export function upsertImapAccount(input: {
  email: string;
  password: string;
  host: string;
  port: number;
  secure: boolean;
  label?: string;
}): ConnectedAccount {
  const normalizedEmail = input.email.trim().toLowerCase();
  const id = `imap_${crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 14)}`;
  const existing = readStore().accounts.find((a) => a.id === id);
  const record: StoredAccount = {
    id,
    provider: 'imap',
    email: normalizedEmail,
    name: normalizedEmail.split('@')[0],
    label: input.label?.trim() || existing?.label || 'Inbox',
    scopes: ['imap.readonly'],
    syncGmail: true,
    syncCalendar: false,
    hasRefreshToken: true,
    imapHost: input.host,
    imapPort: input.port,
    connectedAt: existing?.connectedAt || new Date().toISOString(),
    lastSyncedAt: existing?.lastSyncedAt,
    lastFlightCount: existing?.lastFlightCount,
    tokens: {},
    imapConfig: {
      host: input.host,
      port: input.port,
      secure: input.secure,
      user: normalizedEmail,
      password: input.password,
    },
  };
  return upsertAccount(record);
}

export function upsertIcalAccount(input: {
  url: string;
  label?: string;
}): ConnectedAccount {
  const normalizedUrl = input.url.trim();
  const id = `ical_${crypto.createHash('sha256').update(normalizedUrl).digest('hex').slice(0, 14)}`;
  const existing = readStore().accounts.find((a) => a.id === id);
  const label = input.label?.trim() || existing?.label || 'Calendar Feed';
  let hostLabel = 'calendar.ics';
  try {
    hostLabel = new URL(normalizedUrl).hostname;
  } catch {
    // ignore
  }
  const record: StoredAccount = {
    id,
    provider: 'ical',
    email: `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}@${hostLabel}`,
    name: label,
    label,
    scopes: ['ical.readonly'],
    syncGmail: false,
    syncCalendar: true,
    hasRefreshToken: true,
    calendarUrlPreview: maskUrl(normalizedUrl),
    connectedAt: existing?.connectedAt || new Date().toISOString(),
    lastSyncedAt: existing?.lastSyncedAt,
    lastFlightCount: existing?.lastFlightCount,
    tokens: {},
    icalUrl: normalizedUrl,
  };
  return upsertAccount(record);
}

export function upsertAccount(account: StoredAccount): ConnectedAccount {
  const store = readStore();
  const normalizedEmail = account.email.toLowerCase();
  const provider: AccountProvider = account.provider || 'google';
  const idx = store.accounts.findIndex(
    (a) =>
      a.id === account.id ||
      ((a.provider || 'google') === provider &&
        a.email.toLowerCase() === normalizedEmail)
  );
  const nextAccounts = [...store.accounts];
  const record: StoredAccount = {
    ...account,
    provider,
    email: normalizedEmail,
    hasRefreshToken:
      provider === 'google'
        ? Boolean(account.tokens?.refresh_token || account.hasRefreshToken)
        : Boolean(account.imapConfig?.password || account.icalUrl),
  };
  if (idx >= 0) {
    nextAccounts[idx] = record;
  } else {
    nextAccounts.push(record);
  }
  persistStore({ ...store, accounts: nextAccounts });
  return toPublicAccount(record);
}

export function updateAccount(
  id: string,
  patch: Partial<Omit<StoredAccount, 'id'>>
): ConnectedAccount | undefined {
  const store = readStore();
  const idx = store.accounts.findIndex((a) => a.id === id);
  if (idx < 0) return undefined;
  const current = store.accounts[idx];
  const mergedTokens: StoredTokens = patch.tokens
    ? { ...current.tokens, ...patch.tokens }
    : current.tokens;
  const updated: StoredAccount = {
    ...current,
    ...patch,
    tokens: mergedTokens,
    hasRefreshToken: Boolean(mergedTokens.refresh_token || current.hasRefreshToken),
  };
  const nextAccounts = [...store.accounts];
  nextAccounts[idx] = updated;
  persistStore({ ...store, accounts: nextAccounts });
  return toPublicAccount(updated);
}

export function removeAccount(id: string, removeFlights = false): boolean {
  const store = readStore();
  const target = store.accounts.find((a) => a.id === id);
  if (!target) return false;
  const nextAccounts = store.accounts.filter((a) => a.id !== id);
  let nextFlights = store.flights;

  if (removeFlights) {
    const emailLower = target.email.toLowerCase();
    nextFlights = store.flights
      .map((flight) => {
        const remainingSources = flight.sources.filter(
          (src) => src.accountEmail?.toLowerCase() !== emailLower
        );
        if (remainingSources.length === flight.sources.length) {
          return flight;
        }
        if (remainingSources.length === 0) {
          return null;
        }
        return { ...flight, sources: remainingSources };
      })
      .filter((f): f is FlightRecord => f !== null);
  }

  persistStore({
    ...store,
    accounts: nextAccounts,
    flights: nextFlights,
  });
  return true;
}

export function getFlights(): FlightRecord[] {
  return [...readStore().flights];
}

export function setFlights(flights: FlightRecord[]): FlightRecord[] {
  const store = readStore();
  const realFlights = flights.filter((f) => !f.isDemo);
  const nextSettings =
    realFlights.length > 0 && store.settings.useDemoData
      ? { ...store.settings, useDemoData: false }
      : store.settings;
  persistStore({
    ...store,
    settings: nextSettings,
    flights: realFlights,
  });
  return [...realFlights];
}

export function upsertFlight(flight: FlightRecord): FlightRecord {
  const store = readStore();
  const cleanFlight: FlightRecord = { ...flight, isDemo: false };
  const idx = store.flights.findIndex((f) => f.id === cleanFlight.id);
  const nextFlights = [...store.flights];
  if (idx >= 0) {
    nextFlights[idx] = cleanFlight;
  } else {
    nextFlights.push(cleanFlight);
  }
  const nextSettings = store.settings.useDemoData
    ? { ...store.settings, useDemoData: false }
    : store.settings;
  persistStore({
    ...store,
    settings: nextSettings,
    flights: nextFlights,
  });
  return cleanFlight;
}

export function deleteFlight(id: string): boolean {
  const store = readStore();
  const nextFlights = store.flights.filter((f) => f.id !== id);
  if (nextFlights.length === store.flights.length) return false;
  persistStore({ ...store, flights: nextFlights });
  return true;
}

export function clearFlights(revertToDemo = false): void {
  const store = readStore();
  persistStore({
    ...store,
    settings: {
      ...store.settings,
      useDemoData: revertToDemo,
    },
    flights: [],
  });
}

export function getOAuthConfig(): {
  config: OAuthConfig | null;
  source: 'env' | 'local' | 'none';
} {
  try {
    if (fs.existsSync(OAUTH_PATH)) {
      const raw = fs.readFileSync(OAUTH_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<OAuthConfig>;
      if (parsed.clientId && parsed.clientSecret) {
        return {
          config: {
            clientId: parsed.clientId.trim(),
            clientSecret: parsed.clientSecret.trim(),
            redirectUri: parsed.redirectUri?.trim() || undefined,
          },
          source: 'local',
        };
      }
    }
  } catch {
    // Fall through to env variables
  }

  const envId = process.env.GOOGLE_CLIENT_ID?.trim();
  const envSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (envId && envSecret) {
    return {
      config: {
        clientId: envId,
        clientSecret: envSecret,
        redirectUri: process.env.GOOGLE_REDIRECT_URI?.trim() || undefined,
      },
      source: 'env',
    };
  }

  return { config: null, source: 'none' };
}

export function saveOAuthConfig(config: OAuthConfig): void {
  const payload: OAuthConfig = {
    clientId: config.clientId.trim(),
    clientSecret: config.clientSecret.trim(),
    ...(config.redirectUri?.trim() ? { redirectUri: config.redirectUri.trim() } : {}),
  };
  atomicWriteJson(OAUTH_PATH, payload);
}

export function getRedirectUri(): string {
  const { config } = getOAuthConfig();
  if (config?.redirectUri) return config.redirectUri;
  if (process.env.GOOGLE_REDIRECT_URI?.trim()) {
    return process.env.GOOGLE_REDIRECT_URI.trim();
  }
  const port = process.env.PORT || '3001';
  return `http://localhost:${port}/api/auth/google/callback`;
}
