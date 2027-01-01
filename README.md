<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/hero-banner-light.svg" />
    <img alt="FlightPassport" src="./docs/assets/hero-banner-light.svg" width="100%" />
  </picture>

  <br /><br />

  <a href="./LICENSE"><img alt="MIT" src="https://img.shields.io/badge/LICENSE-MIT-161614?style=flat-square" /></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TYPESCRIPT-5.7-161614?style=flat-square" />
  <img alt="MapLibre GL v6" src="https://img.shields.io/badge/3D_GLOBE-MAPLIBRE_v6-C83E2B?style=flat-square" />
  <img alt="60 fps Video" src="https://img.shields.io/badge/VIDEO-1080P_60FPS-C83E2B?style=flat-square" />
  <img alt="Local-First" src="https://img.shields.io/badge/PRIVACY-LOCAL_FIRST-1F6040?style=flat-square" />

  <br /><br />

  **Local-first 3D flight globe, 60 fps video studio, and Ultra HD passport cards.**

  <a href="#demo">Demo</a> &nbsp;|&nbsp;
  <a href="#views">Views</a> &nbsp;|&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;|&nbsp;
  <a href="#details">Details</a>
</div>

---

<a id="demo"></a>
<p align="center">
  <img src="./docs/assets/demo-globe-flythrough.webp" alt="FlightPassport 30 fps 3D Satellite Globe Fly-Through" width="100%" />
</p>
<p align="center"><sub>Sample demo flight history exported natively by FlightPassport (1080p / up to 60 fps / H.264 &amp; HEVC)</sub></p>

---

<a id="views"></a>
<table>
  <tr>
    <td width="50%" align="center"><img src="./docs/assets/screen-3d-globe.jpg" alt="3D Satellite Globe" width="100%" /><br /><sub><b>3D Satellite Globe</b></sub></td>
    <td width="50%" align="center"><img src="./docs/assets/screen-passport.jpg" alt="Passport & Stamps" width="100%" /><br /><sub><b>Passport &amp; Stamps</b></sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="./docs/assets/screen-share-studio.jpg" alt="Share Card Studio" width="100%" /><br /><sub><b>3× Ultra HD Share Cards</b></sub></td>
    <td width="50%" align="center"><img src="./docs/assets/screen-video-studio.jpg" alt="60 fps Video Studio" width="100%" /><br /><sub><b>60 fps Video Studio</b></sub></td>
  </tr>
</table>

<p align="center">
  <img src="./docs/assets/pipeline-animated.svg" alt="Automated Ingestion Pipeline" width="100%" />
</p>

<p align="center">
  <img src="./docs/assets/share-cards-animated.svg" alt="Four Social Share Card Formats" width="100%" />
</p>

---

<a id="quick-start"></a>
## Quick Start

```bash
git clone https://github.com/tanmay-starslab/flight-passport.git
cd flight-passport
npm install && npm run dev
```

Open `http://localhost:5173`. Credentials and flight logs stay strictly local in `/data/`.

---

<a id="details"></a>
<details>
<summary><b>Sync Sources, Exports &amp; Docker</b></summary>
<br />

- **Auto-Sync:** Read-only IMAP (Gmail, iCloud, Outlook, Yahoo, Fastmail), `.ics` / `webcal://` calendars, optional Google OAuth, and inbound email webhook (`POST /api/flights/inbound-email`).
- **Zero-Login Import:** Google Maps Timeline (`Timeline.json` / `Records.json`), `.pdf`, `.eml`, `.mbox`, `.ics`, Flighty/AirTrail/MyFlightRadar24/OpenFlights CSV &amp; JSON, and smart text paste.
- **Catalog:** 408 airports | 86 airlines | distance-scaled playback pacing.
- **Video Exports:** `1080×1920` (9:16) and `1920×1080` (16:9) MP4 via WebCodecs `H.264` / `HEVC` (`Compact`, `Standard`, `Archival`), `60` or `30 fps`, FFmpeg CFR fallback, plus native still PNG.
- **Share Cards:** `4:5` Post, `9:16` Story/Status, `4:5` Stamps Sheet, `16:9` Spread in Paper or Charcoal (`3×` / `2×`, `PNG` / `JPG` / `WebP`, `50m` coastlines).
- **Self-Host:** `docker compose up --build -d` | Production: `npm run build && npm start` | Tests: `npm test` (14/14).

</details>

<details>
<summary><b>Architecture</b></summary>
<br />

```mermaid
flowchart LR
  A["IMAP / OAuth / iCal / Maps / Files"] --> B["Parser & Dedup"]
  B --> C[("/data/store.json")]
  C --> D["3D Globe (MapLibre v6)"]
  C --> E["3× Share Cards (PNG/JPG/WebP)"]
  C --> F["60 fps Video (WebCodecs / FFmpeg)"]
```

</details>

---

<p align="center"><sub><a href="./LICENSE">MIT</a> © Tanmay Singh &nbsp;|&nbsp; Inspired by <a href="https://flighty.com/passport">Flighty</a>, <a href="https://github.com/FedericoTartarini/fly-log">fly-log</a>, and <a href="https://github.com/johanohly/AirTrail">AirTrail</a></sub></p>
