<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/hero-banner-light.svg" />
    <img alt="FlightPassport — Open-Source Personal Flight Atlas" src="./docs/assets/hero-banner-light.svg" width="100%" />
  </picture>

  <br /><br />

  <a href="https://github.com/tanmay-starslab/flight-passport/blob/main/LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/LICENSE-MIT-161614?style=flat-square" /></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TYPESCRIPT-5.7-161614?style=flat-square" />
  <img alt="React 19" src="https://img.shields.io/badge/REACT-19-161614?style=flat-square" />
  <img alt="MapLibre GL JS v6" src="https://img.shields.io/badge/MAPLIBRE_GL-v6_3D_GLOBE-C83E2B?style=flat-square" />
  <img alt="WebCodecs 60fps" src="https://img.shields.io/badge/VIDEO-1080P_60FPS_H.264-C83E2B?style=flat-square" />
  <img alt="Tests" src="https://img.shields.io/badge/TESTS-14%2F14_PASSING-1F6040?style=flat-square" />

  <br /><br />

  <a href="#live-demo">Live Demo</a> &nbsp;|&nbsp;
  <a href="#features">Features</a> &nbsp;|&nbsp;
  <a href="#walkthrough">Walkthrough</a> &nbsp;|&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;|&nbsp;
  <a href="#connecting-accounts">Accounts</a> &nbsp;|&nbsp;
  <a href="#export-formats">Exports</a> &nbsp;|&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;|&nbsp;
  <a href="#api-reference">API</a>
</div>

<br />

> [!IMPORTANT]
> **Local-first & private by default.** Your email App Passwords, OAuth tokens, calendars, and flight logs live strictly inside `/data/` on your own machine (gitignored). Nothing is uploaded to third-party servers.

FlightPassport is an open-source, self-hostable personal **Flight Log & 3D Atlas**, multi-provider email/calendar importer, **Google Maps Timeline** cross-verifier, and **native Full-HD 60 fps video & share-card studio** — inspired by [Flighty Passport](https://flighty.com/passport), [`fly-log`](https://github.com/FedericoTartarini/fly-log), and [`AirTrail`](https://github.com/johanohly/AirTrail).

---

<a id="live-demo"></a>
## Live 3D Globe Fly-Through

<p align="center">
  <img src="./docs/assets/demo-globe-flythrough.gif" alt="FlightPassport Live 3D Satellite Globe Fly-Through Demo" width="100%" />
</p>

<p align="center">
  <sub>Rendered directly by FlightPassport's built-in <strong>3D Globe Video Studio</strong> using synthetic demo flights (<code>AMS → DXB</code>, Retina satellite imagery, antimeridian-safe geodesic arcs, and distance-scaled camera motion). Full exports run natively at <strong>1080×1920</strong> or <strong>1920×1080</strong> up to <strong>60 fps</strong> in <strong>H.264</strong> or <strong>HEVC (H.265)</strong>.</sub>
</p>

---

<a id="walkthrough"></a>
## App Walkthrough

| Interactive 3D Satellite Globe | Editorial Passport &amp; Rubber-Ink Stamps |
| :---: | :---: |
| <img src="./docs/assets/screen-3d-globe.jpg" alt="Interactive 3D Satellite Globe View" width="100%" /> | <img src="./docs/assets/screen-passport.jpg" alt="Editorial Passport and Stamps View" width="100%" /> |
| <sub>Follow-plane fly-along camera, 4 basemaps, golden arcs, and live telemetry.</sub> | <sub>Lifetime/yearly totals, Earth &amp; Moon benchmarks, records, and visa stamps.</sub> |

| 3× Ultra HD Share Card Studio | 60 fps HEVC / H.264 Video Studio |
| :---: | :---: |
| <img src="./docs/assets/screen-share-studio.jpg" alt="Export Passport Cards Studio Modal" width="100%" /> | <img src="./docs/assets/screen-video-studio.jpg" alt="3D Globe Video Studio View" width="100%" /> |
| <sub>4 formats, Paper &amp; Charcoal themes, <code>50m</code> coastlines, <code>PNG / JPG / WebP</code>.</sub> | <sub><code>9:16</code> &amp; <code>16:9</code> exports with live bitrate/size estimates and still PNG capture.</sub> |

---

## Automated Ingestion Pipeline

<p align="center">
  <img src="./docs/assets/pipeline-animated.svg" alt="FlightPassport Ingestion Pipeline" width="100%" />
</p>

Connect as many email inboxes and calendars as you want directly inside the app — FlightPassport extracts booking confirmations, PDFs, and itinerary events, merges duplicates by PNR/route/date, drops cancelled bookings, cross-verifies against Google Maps Timeline GPS data, and builds your entire flight history automatically.

---

## Features

| Capability | What It Does |
| :--- | :--- |
| **3D Interactive Globe** | Real-time **MapLibre GL JS v6** globe (`projection: globe`) with 4 zero-key basemaps (**Satellite Earth + Cities**, **Atlas**, **OpenFreeMap Vector**, **Night Aviation**), Retina `tileSize: 128` imagery, antimeridian-safe geodesic arcs (`LAX ↔ HND`), a **Follow Plane** fly-along camera, supersampled `256×256` jetliner sprite, and `←` / `→` flight stepping. |
| **60 fps Video Studio** | Deterministic frame-by-frame **WebCodecs `VideoEncoder` + `mp4-muxer`** H.264 exporter rendering natively at **`1080×1920` (9:16)** and **`1920×1080` (16:9)** with **zero upscaling** and **zero dropped frames**. Includes a **`30 fps Fast`** mode, live frame/ETA counter, **Cancel** button, server-side **FFmpeg CRF 15 CFR** fallback, and native **`Save Still Frame (PNG)`**. |
| **Distance-Scaled Pacing** | Short hops feel brisk while transoceanic journeys get extra breathing room — scaled smoothly across both the interactive globe and exported videos via a bounded power curve anchored at `1,800 km = 1.0×`. |
| **Digital Passport & Stamps** | Lifetime or per-year stats (kilometers, miles, air time, days aloft, Earth orbits, % to Moon, domestic/international split), Flight Records, airline breakdowns, and rotated rubber-ink airport stamps across **408 airports** & **86 airlines**. |
| **3× Ultra HD Share Cards** | 4 editorial PNG formats sized for **Instagram** and **WhatsApp** in both **Editorial Paper** and **Matte Charcoal** themes, rendered with **`50m` Natural Earth coastlines**, vector typography, copy-to-clipboard, and **Download All 4** pack export. |
| **Zero-Slop Editorial UI** | Warm bone paper (`#F6F4EF`), crisp hairlines (`#E2DFD7`), aviation vermilion (`#C83E2B`), neutral charcoal dark mode (`#141413`), and `Instrument Serif` / `DM Sans` / `IBM Plex Mono` typography. |

---

## Social Share Card Studio

<p align="center">
  <img src="./docs/assets/share-cards-animated.svg" alt="FlightPassport Social Share Card Formats" width="100%" />
</p>

Export print-sharp PNG cards at **Ultra HD (`3×`)** or **4K Retina (`2×`)** resolution directly from **Passport → Export & Share Cards** (plus live `Save Still Frame (PNG)` captures straight off the 3D satellite globe).

---

<a id="quick-start"></a>
## Quick Start

```bash
git clone https://github.com/tanmay-starslab/flight-passport.git
cd flight-passport
cp .env.example .env
npm install
npm run dev
```

| Service | Local URL |
| :--- | :--- |
| Web App (Vite) | `http://localhost:5173` |
| API Server (Express) | `http://localhost:3001` |

<details>
<summary><b>Production Build, Docker &amp; Tests</b></summary>
<br />

**Production build:**
```bash
npm run build
npm start
```

**Docker Compose:**
```bash
docker compose up --build -d
```

**Typecheck & automated test suite (14 tests):**
```bash
npm run typecheck
npm test
npm run build
```

**Web, PWA & Mobile:**
- Installable web app (`manifest.webmanifest`, responsive mobile bottom tab bar)
- Ready to wrap for **iOS & Android** with Capacitor (`capacitor.config.ts` + `VITE_API_BASE_URL`)

</details>

---

<a id="connecting-accounts"></a>
## Connecting Accounts &amp; Importing Flights

<details open>
<summary><b>Multi-Account Auto-Sync (Zero Developer Setup Required)</b></summary>
<br />

Open **Accounts → Connect** inside the app to add as many sources as you like:

1. **Email Inbox (Gmail, iCloud, Outlook, Yahoo, Fastmail, custom IMAP)** — Enter your email address and an App Password. FlightPassport auto-detects the mail server, connects read-only via `imapflow`, scans booking confirmations & PDF attachments, and deduplicates legs automatically.
   - Gmail App Password: [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)
   - Apple iCloud App-Specific Password: [appleid.apple.com](https://appleid.apple.com/account/manage)
   - Outlook / Microsoft App Password: [account.live.com](https://account.live.com/proofs/manage/additional)
2. **Calendar Link (`.ics` / `webcal://`)** — Paste the private iCal feed URL from Google Calendar, Apple Calendar, or Outlook.
3. **Google Sign-In (OAuth, optional)** — For hosted/team deployments, add your Google Cloud OAuth Client ID & Secret to enable one-click "Continue with Google".
4. **Inbound Email Forwarding Webhook** — `POST /api/flights/inbound-email` accepts forwarded confirmation payloads (compatible with Cloudflare Email Routing, Postmark, Resend, or Mailgun).

</details>

<details>
<summary><b>Zero-Login Imports (Maps Timeline, Files &amp; Smart Paste)</b></summary>
<br />

- **Google Maps Timeline Cross-Verification** — Upload `Timeline.json` (`semanticSegments`), legacy Takeout `timelineObjects`, or `Records.json` to GPS-verify flown flights, flag unflown bookings, and discover missing trips.
- **File Drop** — Supports `.pdf` (parsed via `unpdf`), `.eml`, `.mbox`, `.ics`, plus **Flighty**, **AirTrail**, **MyFlightRadar24**, and **OpenFlights** CSV/JSON exports.
- **Smart Paste & Manual Entry** — Paste itinerary text (`fly-log` style) or add flights manually with instant autocomplete across **408 airports** and **86 airlines**.

</details>

---

<a id="export-formats"></a>
## Export Formats &amp; Distance-Scaled Pacing

<details>
<summary><b>Video Studio &amp; Share Card Resolution Matrix</b></summary>
<br />

| Export | Aspect | Resolution | Engine / Format |
| :--- | :---: | :---: | :--- |
| **Vertical Reel / Story** | `9:16` | `1080×1920` | MP4 `H.264` / `HEVC (H.265)` at `60` / `30 fps` (`Compact / Standard / Archival`) |
| **Widescreen Recap** | `16:9` | `1920×1080` | MP4 `H.264` / `HEVC (H.265)` at `60` / `30 fps` (FFmpeg CFR fallback) |
| **3D Globe Still Frame** | `9:16` / `16:9` | `1080×1920` / `1920×1080` | Native Retina PNG offscreen capture |
| **Instagram Post Card** | `4:5` | `3240×4050` (`3×`) / `2160×2700` (`2×`) | `PNG` / `JPG` / `WebP` (`50m` Natural Earth coastlines) |
| **Story / Status Card** | `9:16` | `3240×5760` (`3×`) / `2160×3840` (`2×`) | `PNG` / `JPG` / `WebP` (`50m` Natural Earth coastlines) |
| **Passport Stamps Page** | `4:5` | `3240×4050` (`3×`) / `2160×2700` (`2×`) | `PNG` / `JPG` / `WebP` (up to 24 rubber-ink stamps) |
| **Widescreen Spread Card** | `16:9` | `5760×3240` (`3×`) / `3840×2160` (`2×`) | `PNG` / `JPG` / `WebP` (2-column magazine layout) |

</details>

<details>
<summary><b>Distance-Scaled Flight Pacing Formula</b></summary>
<br />

Instead of giving every hop identical screen time, `shared/pacing.ts` scales each leg's duration relative to great-circle distance anchored at `1,800 km = 1.0×` (exponent `0.34`, clamped to `[0.58×, 1.85×]`):

```text
weight(d) = clamp((max(150, d) / 1800) ^ 0.34, 0.58, 1.85)
duration(d) = basePaceSeconds * weight(d)
```

| Example Leg | Distance | Weight | Duration (at `1.2s` base) |
| :--- | :---: | :---: | :---: |
| Short regional hop (`EDI → BHD`) | `217 km` | `0.58×` | `0.70 s` |
| Domestic flight (`DEL → BLR`) | `1,709 km` | `0.98×` | `1.18 s` |
| Medium-haul (`LHR → DXB`) | `5,500 km` | `1.46×` | `1.75 s` |
| Ultra long-haul (`ZRH → LAX`) | `9,535 km` | `1.76×` | `2.12 s` |

</details>

---

<a id="architecture"></a>
## Architecture

<details>
<summary><b>Interactive System Diagram (Mermaid)</b></summary>
<br />

```mermaid
flowchart LR
  subgraph Sources["Data Sources"]
    A["IMAP / Gmail OAuth"]
    B["iCal / Google Calendar"]
    C["Maps Timeline JSON"]
    D["PDF / EML / CSV / Paste"]
  end

  subgraph Server["Express + TypeScript Backend"]
    E["flightParser.ts"]
    F["mapsTimeline.ts"]
    G["dedup.ts"]
    H[("Local /data/store.json")]
    I["FFmpeg CFR Fallback"]
  end

  subgraph Client["React 19 + MapLibre v6 Frontend"]
    J["MapTimelineView (3D Globe)"]
    K["PassportView + ShareCardModal"]
    L["VideoStudioView + hdGlobeExporter"]
  end

  A --> E
  B --> E
  D --> E
  C --> F
  E --> G
  F --> G
  G --> H
  H --> J
  H --> K
  H --> L
  L -->|"fallback"| I
```

</details>

<details>
<summary><b>Repository Structure</b></summary>
<br />

```text
flight-passport/
├── shared/
│   ├── airports.ts          # Great-circle math & lookup helpers
│   ├── pacing.ts            # Distance-scaled flight playback scheduler
│   ├── stats.ts             # Lifetime / yearly KPI & timeline aggregator
│   ├── types.ts             # Shared TypeScript contracts
│   └── data/                # 408 airports & 86 airlines catalog
├── server/
│   ├── src/
│   │   ├── parser/          # E-ticket, PDF, EML, ICS, Maps Timeline, CSV/JSON
│   │   ├── services/        # IMAP sync, iCal sync, Google OAuth/Gmail/Calendar
│   │   ├── routes/          # Auth, flights, sync, video transcode APIs
│   │   └── store.ts         # Local-first JSON persistence (/data/)
│   └── tests/parser.test.ts # 14 automated unit tests
├── client/
│   └── src/
│       ├── components/      # MapTimeline, Passport, ShareCardModal, VideoStudio, Accounts
│       ├── globe/           # MapLibre v6 styles, geodesic arcs, 256×256 jet sprite
│       ├── passport/        # 3× Ultra HD canvas card renderer (50m coastlines)
│       └── video/           # WebCodecs H.264 + mp4-muxer deterministic exporter
└── docs/assets/             # Live demo GIF, app screenshots, and animated SVGs
```

</details>

---

<a id="api-reference"></a>
## API Reference

<details>
<summary><b>REST Endpoints Overview</b></summary>
<br />

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Server health & capability check |
| `GET` | `/api/flights?year=all` | List flights, settings, and computed `PassportStats` |
| `POST` | `/api/flights` | Create a flight manually |
| `PUT` / `DELETE` | `/api/flights/:id` | Update or remove a flight record |
| `POST` | `/api/flights/import` | Multipart import (`.pdf`, `.eml`, `.mbox`, `.ics`, `.csv`, `.json`) |
| `POST` | `/api/flights/parse-text` | Smart-paste itinerary extraction |
| `POST` | `/api/flights/verify-timeline` | Google Maps Timeline GPS verification |
| `POST` | `/api/flights/inbound-email` | Webhook for forwarded confirmation emails |
| `GET` | `/api/flights/export?format=json\|csv` | Export normalized flight logbook |
| `GET` | `/api/accounts` | List connected email/calendar sources |
| `POST` | `/api/accounts/imap` | Connect read-only IMAP inbox |
| `POST` | `/api/accounts/ical` | Connect `.ics` / `webcal://` calendar feed |
| `POST` | `/api/sync/run` | Trigger incremental multi-account sync |
| `POST` | `/api/video/transcode?fps=60` | Server-side FFmpeg CFR H.264 MP4 fallback |

</details>

---

## Acknowledgements

Inspired by [Flighty Passport](https://flighty.com/passport), [FedericoTartarini/fly-log](https://github.com/FedericoTartarini/fly-log), and [johanohly/AirTrail](https://github.com/johanohly/AirTrail).

## License

[MIT](./LICENSE) © Tanmay Singh
