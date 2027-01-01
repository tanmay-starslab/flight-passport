import type {
  AppSettings,
  ConnectedAccount,
  FlightRecord,
  FlightsApiResponse,
  ImportSummary,
  OAuthStatus,
  SyncProgress,
  TimelineVerifySummary,
} from '@shared/types';

// Allows wrapping the exact same frontend into native Android/iOS apps with Capacitor
const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '').replace(
  /\/+$/,
  ''
);

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(url), {
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string; message?: string };
      message = data.error || data.message || message;
    } catch {
      const text = await res.text().catch(() => '');
      if (text) message = text.slice(0, 200);
    }
    throw new ApiError(message, res.status);
  }

  return (await res.json()) as T;
}

export async function getHealth(): Promise<{ ok: boolean; [key: string]: unknown }> {
  return requestJson('/api/health');
}

export async function getOAuthStatus(): Promise<OAuthStatus> {
  return requestJson<OAuthStatus>('/api/auth/status');
}

export async function saveOAuthConfig(payload: {
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
}): Promise<OAuthStatus> {
  return requestJson<OAuthStatus>('/api/auth/config', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getGoogleAuthStartUrl(params: {
  label?: string;
  gmail?: boolean;
  calendar?: boolean;
}): string {
  const qs = new URLSearchParams();
  if (params.label?.trim()) qs.set('label', params.label.trim());
  qs.set('syncGmail', String(params.gmail ?? true));
  qs.set('syncCalendar', String(params.calendar ?? true));
  return apiUrl(`/api/auth/google/start?${qs.toString()}`);
}

export async function getAccounts(): Promise<ConnectedAccount[]> {
  const data = await requestJson<ConnectedAccount[] | { accounts: ConnectedAccount[] }>(
    '/api/accounts'
  );
  return Array.isArray(data) ? data : data.accounts || [];
}

export async function connectImapAccount(payload: {
  email: string;
  password: string;
  label?: string;
  host?: string;
  port?: number;
}): Promise<ConnectedAccount> {
  const data = await requestJson<{ account: ConnectedAccount }>('/api/accounts/imap', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.account;
}

export async function connectIcalAccount(payload: {
  url: string;
  label?: string;
}): Promise<ConnectedAccount> {
  const data = await requestJson<{ account: ConnectedAccount }>('/api/accounts/ical', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.account;
}

export async function updateAccount(
  id: string,
  payload: { label?: string; syncGmail?: boolean; syncCalendar?: boolean }
): Promise<ConnectedAccount> {
  const data = await requestJson<ConnectedAccount | { account: ConnectedAccount }>(
    `/api/accounts/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return 'account' in data ? data.account : data;
}

export async function deleteAccount(
  id: string,
  removeFlights = false
): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(
    `/api/accounts/${encodeURIComponent(id)}?removeFlights=${String(removeFlights)}`,
    { method: 'DELETE' }
  );
}

export async function runSync(accountIds?: string[]): Promise<{ started: true }> {
  return requestJson<{ started: true }>('/api/sync/run', {
    method: 'POST',
    body: JSON.stringify(accountIds ? { accountIds } : {}),
  });
}

export async function getSyncStatus(): Promise<SyncProgress> {
  return requestJson<SyncProgress>('/api/sync/status');
}

export async function getFlights(year: number | 'all' = 'all'): Promise<FlightsApiResponse> {
  const qs = new URLSearchParams({ year: String(year) });
  return requestJson<FlightsApiResponse>(`/api/flights?${qs.toString()}`);
}

export async function createFlight(
  payload: Partial<FlightRecord>
): Promise<FlightRecord> {
  const data = await requestJson<FlightRecord | { flight: FlightRecord }>('/api/flights', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return 'flight' in data ? data.flight : data;
}

export async function updateFlight(
  id: string,
  payload: Partial<FlightRecord>
): Promise<FlightRecord> {
  const data = await requestJson<FlightRecord | { flight: FlightRecord }>(
    `/api/flights/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return 'flight' in data ? data.flight : data;
}

export async function deleteFlight(id: string): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(`/api/flights/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function updateSettings(
  payload: Partial<AppSettings>
): Promise<AppSettings> {
  const data = await requestJson<AppSettings | { settings: AppSettings }>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return 'settings' in data ? data.settings : data;
}

export async function parseSmartText(text: string): Promise<ImportSummary> {
  return requestJson<ImportSummary>('/api/flights/parse-text', {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
}

export async function verifyMapsTimeline(files: File[]): Promise<TimelineVerifySummary> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  return requestJson<TimelineVerifySummary>('/api/flights/verify-timeline', {
    method: 'POST',
    body: form,
  });
}

export async function importFlightFiles(files: File[]): Promise<ImportSummary> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  return requestJson<ImportSummary>('/api/flights/import', {
    method: 'POST',
    body: form,
  });
}

export function getExportFlightsUrl(format: 'json' | 'csv'): string {
  return apiUrl(`/api/flights/export?format=${format}`);
}

export async function clearFlights(revertToDemo = false): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>('/api/flights/clear', {
    method: 'POST',
    body: JSON.stringify({ revertToDemo }),
  });
}

export async function transcodeVideoToMp4(
  inputBlob: Blob,
  fps: 30 | 60 = 60,
  codec: 'h264' | 'hevc' = 'h264',
  quality: 'compact' | 'standard' | 'archival' = 'standard'
): Promise<Blob> {
  const form = new FormData();
  const ext = inputBlob.type.includes('mp4') ? 'mp4' : 'webm';
  form.append('video', inputBlob, `flight-passport-recap.${ext}`);

  const qs = new URLSearchParams({
    fps: String(fps),
    codec,
    quality,
  });
  const res = await fetch(apiUrl(`/api/video/transcode?${qs.toString()}`), {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    let message = `Transcode failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string; message?: string };
      message = data.error || data.message || message;
    } catch {
      const text = await res.text().catch(() => '');
      if (text) message = text.slice(0, 200);
    }
    throw new ApiError(message, res.status);
  }

  return await res.blob();
}
