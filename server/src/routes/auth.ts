import { Router } from 'express';
import { z } from 'zod';
import {
  getAccounts,
  removeAccount,
  saveOAuthConfig,
  updateAccount,
} from '../store';
import {
  getAuthUrl,
  getOAuthStatus,
  handleCallback,
} from '../services/googleAuth';

const oauthConfigSchema = z.object({
  clientId: z.string().trim().min(5, 'Client ID is required'),
  clientSecret: z.string().trim().min(3, 'Client Secret is required'),
  redirectUri: z.string().trim().url().optional().or(z.literal('')),
});

const patchAccountSchema = z.object({
  label: z.string().trim().min(1).max(40).optional(),
  syncGmail: z.boolean().optional(),
  syncCalendar: z.boolean().optional(),
});

export function createAuthRouter(): Router {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json(getOAuthStatus());
  });

  router.post('/config', (req, res) => {
    const parsed = oauthConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid OAuth configuration',
        details: parsed.error.flatten(),
      });
      return;
    }
    saveOAuthConfig({
      clientId: parsed.data.clientId,
      clientSecret: parsed.data.clientSecret,
      redirectUri: parsed.data.redirectUri || undefined,
    });
    res.json(getOAuthStatus());
  });

  router.get('/google/start', (req, res) => {
    const status = getOAuthStatus();
    if (!status.configured) {
      res.status(400).json({
        error: 'Google OAuth is not configured. Save Client ID and Secret first.',
      });
      return;
    }
    const label = typeof req.query.label === 'string' ? req.query.label : 'Personal';
    const syncGmail =
      req.query.syncGmail !== 'false' && req.query.gmail !== 'false';
    const syncCalendar =
      req.query.syncCalendar !== 'false' && req.query.calendar !== 'false';

    try {
      const url = getAuthUrl({ label, syncGmail, syncCalendar });
      res.redirect(url);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/google/callback', async (req, res) => {
    const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(
      /\/+$/,
      ''
    );
    const errorParam = typeof req.query.error === 'string' ? req.query.error : undefined;
    const code = typeof req.query.code === 'string' ? req.query.code : undefined;
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;

    if (errorParam) {
      res.redirect(
        `${clientUrl}/?tab=accounts&error=${encodeURIComponent(errorParam)}`
      );
      return;
    }
    if (!code || !state) {
      res.redirect(
        `${clientUrl}/?tab=accounts&error=${encodeURIComponent('Missing OAuth code or state')}`
      );
      return;
    }

    try {
      const account = await handleCallback(code, state);
      res.redirect(
        `${clientUrl}/?tab=accounts&connected=${encodeURIComponent(account.email)}`
      );
    } catch (err) {
      res.redirect(
        `${clientUrl}/?tab=accounts&error=${encodeURIComponent((err as Error).message)}`
      );
    }
  });

  router.get('/accounts', (_req, res) => {
    res.json({ accounts: getAccounts() });
  });

  router.patch('/accounts/:id', (req, res) => {
    const parsed = patchAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid account update payload' });
      return;
    }
    const updated = updateAccount(req.params.id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({ account: updated });
  });

  router.delete('/accounts/:id', (req, res) => {
    const removeFlights = req.query.removeFlights === 'true';
    const removed = removeAccount(req.params.id, removeFlights);
    if (!removed) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({ removed: true });
  });

  return router;
}

export function createAccountsRouter(): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ accounts: getAccounts() });
  });

  router.patch('/:id', (req, res) => {
    const parsed = patchAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid account update payload' });
      return;
    }
    const updated = updateAccount(req.params.id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({ account: updated });
  });

  router.delete('/:id', (req, res) => {
    const removeFlights = req.query.removeFlights === 'true';
    const removed = removeAccount(req.params.id, removeFlights);
    if (!removed) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({ removed: true });
  });

  return router;
}
