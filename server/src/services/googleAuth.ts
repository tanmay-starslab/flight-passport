import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { google } from 'googleapis';
import type { ConnectedAccount, OAuthStatus } from '../../../shared/types';
import {
  getOAuthConfig,
  getRedirectUri,
  getStoredAccount,
  getStoredAccounts,
  toPublicAccount,
  updateAccount,
  upsertAccount,
  type StoredAccount,
  type StoredTokens,
} from '../store';

interface PendingAuthState {
  label: string;
  syncGmail: boolean;
  syncCalendar: boolean;
  createdAt: number;
}

const STATE_TTL_MS = 15 * 60 * 1000;
const pendingStates = new Map<string, PendingAuthState>();

let cachedFfmpegAvailable: boolean | null = null;

export function isFfmpegAvailable(): boolean {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  try {
    const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    cachedFfmpegAvailable = res.status === 0;
  } catch {
    cachedFfmpegAvailable = false;
  }
  return cachedFfmpegAvailable;
}

function pruneExpiredStates(): void {
  const now = Date.now();
  for (const [nonce, entry] of pendingStates.entries()) {
    if (now - entry.createdAt > STATE_TTL_MS) {
      pendingStates.delete(nonce);
    }
  }
}

function createOAuthClient() {
  const { config } = getOAuthConfig();
  if (!config) {
    throw new Error('Google OAuth is not configured. Add Client ID and Secret first.');
  }
  return new google.auth.OAuth2(
    config.clientId,
    config.clientSecret,
    getRedirectUri()
  );
}

export function getOAuthStatus(): OAuthStatus {
  const { config, source } = getOAuthConfig();
  const redirectUri = getRedirectUri();
  let clientIdPreview: string | undefined;
  if (config?.clientId) {
    const id = config.clientId;
    clientIdPreview =
      id.length > 24 ? `${id.slice(0, 12)}...${id.slice(-12)}` : id;
  }
  return {
    configured: Boolean(config?.clientId && config?.clientSecret),
    source,
    redirectUri,
    clientIdPreview,
    ffmpegAvailable: isFfmpegAvailable(),
  };
}

export function getAuthUrl(options: {
  label?: string;
  syncGmail?: boolean;
  syncCalendar?: boolean;
}): string {
  pruneExpiredStates();
  const client = createOAuthClient();

  const label = (options.label || 'Personal').trim() || 'Personal';
  const syncGmail = options.syncGmail ?? true;
  const syncCalendar = options.syncCalendar ?? true;

  const nonce = crypto.randomBytes(12).toString('hex');
  pendingStates.set(nonce, {
    label,
    syncGmail,
    syncCalendar,
    createdAt: Date.now(),
  });

  const scopes = ['openid', 'email', 'profile'];
  if (syncGmail) {
    scopes.push('https://www.googleapis.com/auth/gmail.readonly');
  }
  if (syncCalendar) {
    scopes.push('https://www.googleapis.com/auth/calendar.readonly');
  }

  const statePayload = Buffer.from(
    JSON.stringify({ nonce, label, syncGmail, syncCalendar }),
    'utf8'
  ).toString('base64url');

  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'select_account consent',
    scope: scopes,
    state: statePayload,
    include_granted_scopes: true,
  });
}

export async function handleCallback(
  code: string,
  stateParam: string
): Promise<ConnectedAccount> {
  pruneExpiredStates();

  let parsedState: {
    nonce?: string;
    label?: string;
    syncGmail?: boolean;
    syncCalendar?: boolean;
  };
  try {
    const decoded = Buffer.from(stateParam, 'base64url').toString('utf8');
    parsedState = JSON.parse(decoded);
  } catch {
    throw new Error('Invalid OAuth state parameter.');
  }

  const nonce = parsedState.nonce;
  if (!nonce || !pendingStates.has(nonce)) {
    throw new Error('OAuth state expired or invalid. Please try connecting again.');
  }

  const pending = pendingStates.get(nonce)!;
  pendingStates.delete(nonce);

  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: 'v2', auth: client });
  const { data: userInfo } = await oauth2.userinfo.get();
  const email = userInfo.email?.trim().toLowerCase();
  if (!email) {
    throw new Error('Unable to retrieve Google account email address.');
  }

  const existing = getStoredAccounts().find(
    (a) => a.email.toLowerCase() === email
  );

  const mergedTokens: StoredTokens = {
    access_token: tokens.access_token ?? existing?.tokens.access_token ?? null,
    refresh_token: tokens.refresh_token ?? existing?.tokens.refresh_token ?? null,
    expiry_date: tokens.expiry_date ?? existing?.tokens.expiry_date ?? null,
    scope: tokens.scope ?? existing?.tokens.scope,
    token_type: tokens.token_type ?? existing?.tokens.token_type ?? null,
  };

  const grantedScopes = (mergedTokens.scope || '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const accountId =
    existing?.id ||
    crypto.createHash('sha256').update(email).digest('hex').slice(0, 16);

  const account: StoredAccount = {
    id: accountId,
    provider: 'google',
    email,
    name: userInfo.name?.trim() || existing?.name || email.split('@')[0],
    picture: userInfo.picture || existing?.picture,
    label: parsedState.label || pending.label || existing?.label || 'Personal',
    scopes: grantedScopes,
    syncGmail: parsedState.syncGmail ?? pending.syncGmail,
    syncCalendar: parsedState.syncCalendar ?? pending.syncCalendar,
    hasRefreshToken: Boolean(mergedTokens.refresh_token),
    connectedAt: existing?.connectedAt || new Date().toISOString(),
    lastSyncedAt: existing?.lastSyncedAt,
    lastFlightCount: existing?.lastFlightCount,
    tokens: mergedTokens,
  };

  const saved = upsertAccount(account);
  return saved;
}

export function getAuthorizedClientForAccount(accountId: string) {
  const account = getStoredAccount(accountId);
  if (!account) {
    throw new Error(`Account not found: ${accountId}`);
  }
  const client = createOAuthClient();
  client.setCredentials({
    access_token: account.tokens.access_token ?? undefined,
    refresh_token: account.tokens.refresh_token ?? undefined,
    expiry_date: account.tokens.expiry_date ?? undefined,
    scope: account.tokens.scope,
    token_type: account.tokens.token_type ?? undefined,
  });

  client.on('tokens', (newTokens) => {
    const latest = getStoredAccount(accountId);
    const prev = latest?.tokens ?? account.tokens;
    const merged: StoredTokens = {
      ...prev,
      ...newTokens,
      refresh_token: newTokens.refresh_token ?? prev.refresh_token ?? null,
    };
    updateAccount(accountId, {
      tokens: merged,
      hasRefreshToken: Boolean(merged.refresh_token),
    });
  });

  return {
    client,
    account: toPublicAccount(account),
  };
}
