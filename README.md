# FlightPassport

An open-source, self-hostable personal **Flight Passport**, multi-account **Gmail & Google Calendar** flight importer, **Google Maps Timeline** cross-verifier, and animated **9:16 & 16:9 video studio** — inspired by [Flighty Passport](https://flighty.com/passport), [`fly-log`](https://github.com/FedericoTartarini/fly-log), and [`AirTrail`](https://github.com/johanohly/AirTrail).

> **Privacy-First & Local-First:** Your OAuth credentials, tokens, email scans, and flight logs stay on your machine under `data/` (gitignored). Nothing is uploaded to any third-party cloud.

---

## Features

- **Unlimited Multi-Account Google Sync** — Connect as many **Gmail** and **Google Calendar** accounts (Personal, College, Work) as you want directly inside the app using `prompt: select_account consent`. Includes a built-in 2-minute OAuth setup drawer.
- **Automated Multi-Layer Flight Parser**
  - Schema.org `FlightReservation` JSON-LD extraction
  - Multi-leg & round-trip itinerary parsing across Indian & global airlines and OTAs (IndiGo, Air India, Vistara, Akasa, SpiceJet, MakeMyTrip, Cleartrip, Goibibo, EaseMyTrip, Emirates, Singapore Airlines, etc.)
  - PDF e-ticket & boarding-pass attachment parsing via `unpdf`
  - **Passenger name filtering** (e.g., `Tanmay Singh`, `SINGH/TANMAY`, `T. Singh`) so tickets booked for others aren't counted
  - **Cancellation detection & deduplication** merging Gmail + Calendar + Timeline records cleanly
- **Google Maps Timeline Cross-Verification**
  - Supports modern on-device **`Timeline.json`** (`semanticSegments`), legacy Takeout **Semantic Location History** (`timelineObjects`), and raw **`Records.json`** (`locations`)
  - Verifies booked tickets (`GPS` badge), flags unflown trips inside the covered date span (`CHECK`), and discovers flights missing from email (`MAPS`)
  - Built-in browser GPS nearest-airport detector for your home hub
- **Universal Importer & Smart Paste**
  - Drag & drop `.pdf`, `.eml`, `.mbox` (Google Takeout), `.ics`, Google Maps Timeline `.json`, or CSV/JSON exports from **Flighty, AirTrail, MyFlightRadar24, App in the Air, OpenFlights, and JetLog**
  - **Smart Paste** box (inspired by `fly-log`) — paste raw booking text or SMS directly without filling out a form
  - Manual add/edit fallback with airport autocomplete across **405 airports** & **85 airlines**
- **Interactive Geodesic Map & Timeline Scrubber**
  - High-DPI `d3-geo` world map with curved great-circle arcs, zoom/pan, year filters, and animated playback starting from your very first flight (`DEL → BLR`, May 2022 in the sample dataset)
  - Live tabular telemetry HUD: **Kilometers, Miles, Flight Time, Flights, Trips, Airports, Countries**
- **Digital Passport & UV Blacklight Mode**
  - Asymmetrical Bento stats (Earth circumnavigations, % to the Moon, days in the sky, domestic vs. international split)
  - Bespoke SVG airport & country passport stamps
  - Toggleable **UV Blacklight Mode** revealing hidden UV compass watermarks and neon stamp glows
  - One-click **Download Passport Card (PNG)** (1080×1350)
- **Dual-Format Animated Video Studio (MP4)**
  - Deterministic Canvas 2D renderer producing **9:16 Vertical (1080×1920)** for Reels/Shorts/TikTok and **16:9 Horizontal (1920×1080)** for YouTube/X/Desktop
  - 3 themes: **Midnight**, **UV Blacklight**, and **Aviation Paper**
  - Automatic H.264 `.mp4` encoding via **FFmpeg** (with seamless `.webm` fallback if FFmpeg isn't installed)
  - One-click **Export Both (9:16 + 16:9)**
- **Web + PWA + Future Android & iOS**
  - Installable Progressive Web App (`manifest.webmanifest`, safe-area mobile bottom tab bar)
  - Configurable `VITE_API_BASE_URL` and pre-configured `capacitor.config.ts` for native **Android** and **iOS** packaging via Capacitor

---

## Quick Start (Local)

### Prerequisites
- **Node.js 20+**
- **FFmpeg** (optional, recommended for `.mp4` video export: `brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Linux)

### Install & Run
```bash
git clone https://github.com/tanmay-starslab/flight-passport.git
cd flight-passport
cp .env.example .env
npm install
npm run dev
```
- Frontend dev server: `http://localhost:5173`
- Backend API server: `http://localhost:3001`

### Production Build
```bash
npm run build
npm start
```
Serves both the API and the built web app from `http://localhost:3001`.

---

## Docker Self-Hosting

```bash
cp .env.example .env
docker compose up --build -d
```
Includes Node 22 + FFmpeg pre-installed and persists your flights & encrypted-local-disk settings in `./data`.

---

## 2-Minute Google OAuth Setup (For Multi-Account Gmail & Calendar Sync)

You can configure OAuth right inside the app (**Accounts & Data → OAuth Setup**) or via `.env`:

1. Create a project at [Google Cloud Console](https://console.cloud.google.com/).
2. Enable **Gmail API** and **Google Calendar API**.
3. Configure **OAuth consent screen** (External) and add every Gmail address you plan to connect under **Test users**.
4. Create **Credentials → OAuth client ID → Web application**.
5. Add the Authorized Redirect URI:
   - Local dev/prod: `http://localhost:3001/api/auth/google/callback`
6. Paste your **Client ID** and **Client Secret** into the app's **OAuth Setup** drawer (stored locally in `data/oauth.json`, gitignored).
7. Click **Connect Google Account** once for each Gmail/Calendar account you want to link!

---

## Google Maps Timeline Cross-Verification

Google moved Maps Timeline on-device and does not offer a public cloud OAuth API for Location History.

1. On **Android**: *Settings → Location → Location Services → Timeline → Export Timeline data* → `Timeline.json`.
2. On **iOS**: *Google Maps → Profile → Your Timeline → ⋯ → Location & privacy settings → Export Timeline data*.
3. Upload the exported `.json` file (or legacy Google Takeout `Records.json` / Semantic Location History JSON) in **Accounts & Data → Google Maps Timeline Cross-Verification**.

---

## Future Android & iOS Apps (Capacitor)

The frontend is already mobile-responsive with safe-area padding, a PWA manifest, a mobile bottom tab bar, and `capacitor.config.ts`:

```bash
npm i -D @capacitor/cli
npm i @capacitor/core @capacitor/ios @capacitor/android
VITE_API_BASE_URL=https://your-self-hosted-server.example.com npm run build
npx cap add ios
npx cap add android
npx cap sync
```

---

## Running Tests & Typechecks

```bash
npm run typecheck
npm test
npm run build
```

---

## Acknowledgements

Design and engineering inspired by:
- [Flighty Passport](https://flighty.com/passport) — passport aesthetics, stamps, and UV blacklight reveal
- [FedericoTartarini/fly-log](https://github.com/FedericoTartarini/fly-log) — smart itinerary paste UX and mobile bottom-tab navigation
- [johanohly/AirTrail](https://github.com/johanohly/AirTrail) — self-hosted ownership and multi-format flight-log importers

## License

[MIT](./LICENSE) © Tanmay Singh
