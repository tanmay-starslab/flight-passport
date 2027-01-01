# FlightPassport

An open-source, self-hostable personal **Flight Log & Atlas**, multi-provider email/calendar importer, **Google Maps Timeline** cross-verifier, and dual-format **9:16 & 16:9 video generator** — inspired by [Flighty Passport](https://flighty.com/passport), [`fly-log`](https://github.com/FedericoTartarini/fly-log), and [`AirTrail`](https://github.com/johanohly/AirTrail).

> **Local-first & private:** Your email credentials, tokens, and flight logs stay on your machine inside `/data/` (gitignored). Nothing is sent to third-party servers.

---

## Connecting Accounts (Zero Developer Setup Required)

Connect as many accounts as you want right inside **Accounts → Connect**:

1. **Email Inbox (Gmail, iCloud, Outlook, Yahoo, Fastmail, custom IMAP)** — Enter your email address and an App Password. FlightPassport auto-detects the mail server, connects read-only via `imapflow`, scans for booking confirmations & PDF attachments, and deduplicates legs automatically.
   - Gmail App Password: [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)
   - Apple iCloud App-Specific Password: [appleid.apple.com](https://appleid.apple.com/account/manage)
   - Outlook / Microsoft App Password: [account.live.com](https://account.live.com/proofs/manage/additional)
2. **Calendar Link (`.ics` / `webcal://`)** — Paste the private iCal feed URL from Google Calendar, Apple Calendar, or Outlook.
3. **Google Sign-In (OAuth, optional)** — For hosted/team deployments, add your own Google Cloud OAuth Client ID & Secret to enable one-click "Continue with Google".
4. **Inbound Email Forwarding Webhook** — `POST /api/flights/inbound-email` accepts forwarded confirmation payloads (compatible with Cloudflare Email Routing, Postmark, Resend, or Mailgun).

Plus zero-login imports:
- **Google Maps Timeline** (`Timeline.json`, legacy Takeout `Records.json` / Semantic Location History) to GPS-verify flown flights, flag unflown bookings, and discover missing trips
- **Upload Files** (`.pdf`, `.eml`, `.mbox`, `.ics`, plus **Flighty, AirTrail, MyFlightRadar24 & OpenFlights** CSV/JSON)
- **Paste Text** (`fly-log` style smart paste) and manual entry with autocomplete across **405 airports** & **85 airlines**

---

## Design & Features

- **Warm Editorial Atlas UI** — Bone-paper default theme (`#F6F4EF`) paired with optional neutral charcoal dark mode (`#141413`), vermilion route highlights (`#C83E2B`), and `Instrument Serif` / `DM Sans` / `IBM Plex Mono` typography.
- **3D Interactive Globe & Fly-Along Airplane** — Powered by **MapLibre GL JS v5** (`projection: globe`) with 4 colorful basemap styles (**Satellite Earth + Cities**, **Carto Voyager Atlas**, **OpenFreeMap Vector**, and **Night Aviation**), antimeridian-safe curved arcs (handles Pacific crossings like `LAX ↔ HND`), a **Follow Plane** fly-along camera, `←`/`→` flight stepping, 3D/2D toggle, and live telemetry.
- **Digital Passport & Rubber-Ink Stamps** — Distance benchmarks (Earth laps, % to Moon), domestic vs. international split, airline/route breakdowns, hand-stamped SVG airport entries, and one-click **PNG Card** export.
- **3D Globe Video Studio (MP4)** — Live 30fps compositor recording the actual **3D colorful spinning globe with cities and hopping airplane** in **9:16 Vertical (1080×1920)** and **16:9 Horizontal (1920×1080)** with server-side **FFmpeg MP4** encoding (automatic WebM fallback).
- **Web, PWA, Docker & Future iOS/Android** — Installable manifest, mobile bottom tab bar, `Dockerfile` + `docker-compose.yml`, and `capacitor.config.ts` with `VITE_API_BASE_URL` support.

---

## Quick Start

```bash
git clone https://github.com/tanmay-starslab/flight-passport.git
cd flight-passport
cp .env.example .env
npm install
npm run dev
```

- Web app: `http://localhost:5173`
- API server: `http://localhost:3001`

### Production Build
```bash
npm run build
npm start
```

### Docker
```bash
docker compose up --build -d
```

### Tests & Typechecks
```bash
npm run typecheck
npm test
npm run build
```

---

## Acknowledgements

Inspired by [Flighty Passport](https://flighty.com/passport), [FedericoTartarini/fly-log](https://github.com/FedericoTartarini/fly-log), and [johanohly/AirTrail](https://github.com/johanohly/AirTrail).

## License

[MIT](./LICENSE) © Tanmay Singh
