import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import { createAccountsRouter, createAuthRouter } from './routes/auth';
import { createFlightsRouter, settingsSchema } from './routes/flights';
import { createSyncRouter } from './routes/sync';
import { createVideoRouter } from './routes/video';
import { updateSettings } from './store';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const CLIENT_DIST = path.join(PROJECT_ROOT, 'client', 'dist');

const app = express();
const port = Number(process.env.PORT || 3001);
const clientOrigin = process.env.CLIENT_URL || 'http://localhost:5173';

app.use(
  cors({
    origin: [clientOrigin, 'http://localhost:5173', 'http://127.0.0.1:5173'],
    credentials: true,
  })
);
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'flight-passport-server', timestamp: new Date().toISOString() });
});

app.use('/api/auth', createAuthRouter());
app.use('/api/accounts', createAccountsRouter());
app.use('/api/sync', createSyncRouter());
app.use('/api/flights', createFlightsRouter());
app.use('/api/video', createVideoRouter());

// Alias /api/settings directly as well as /api/flights/settings
app.put('/api/settings', (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid settings payload',
      details: parsed.error.flatten(),
    });
    return;
  }
  const updated = updateSettings(parsed.data);
  res.json({ settings: updated });
});

if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

app.listen(port, () => {
  console.log(`FlightPassport server listening on http://localhost:${port}`);
});
