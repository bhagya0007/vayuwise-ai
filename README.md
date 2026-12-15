# VayuWise AI

**Breathe Smarter. Live Greener.**  
*PromptWars Virtual Challenge 6 — Urban Air Quality Assistant (Google for Developers & Hack2skill)*

- **Live Production App:** [https://vayuwise-ai-one.vercel.app/](https://vayuwise-ai-one.vercel.app/)
- **GitHub Repository:** [https://github.com/bhagya0007/vayuwise-ai](https://github.com/bhagya0007/vayuwise-ai)

---

## Challenge & Problem Statement

Urban households across winter-smog hotspots face severe particulate pollution episodes while needing practical daily routines that balance respiratory protection, indoor air hygiene, and sustainable low-emission habits. VayuWise AI converts modeled real-time air quality data and non-PII family preferences into actionable, health-first guidance, indoor protection checklists, community action plans, and verifiable commute emissions comparisons in English and Hindi.

---

## Core Features

- **Daily Overview & Proactive Intelligence (`/dashboard`):** Live Open-Meteo / CAMS modeled `US AQI`, 24h/48h forecast chart, explicit **Forecast Lowest vs. Practical Daytime Window (07:00–20:00)**, **Proactive Environmental Intelligence** (deterministic 9-signal engine with transparent 0–100 priority breakdown, expandable supporting evidence, `Mark completed`, `Snooze 4h`, `Dismiss` cooldowns, forecast-shift reevaluation, and on-demand consented `Explain with Vayu AI`), plus **Personalized Environmental Intelligence** and expandable pollutant disclosure (`PM₂.₅`, `PM₁₀`, `NO₂`, `O₃`, `SO₂`, `CO`).
- **Ask Vayu AI Agent & Daily Plan (`/assistant`, `/planner`):** Server-side Google Gemini (`@google/genai`) assistant featuring a bounded 3-tool function-calling agent in `/assistant` (city air quality lookup, deterministic commute emission comparisons, and `24h`/`48h` lower-exposure forecast windows), direct structured answers when tools are unneeded, visible tool evidence (`toolsUsed`), expandable `"Why this recommendation?"` explainability, intent-aware safety overrides, and a compact chronological `/planner` timeline.
- **Home Air, Green Choices & Community (`/indoor-air`, `/sustainability`, `/community`):**
  - Indoor source assessment across 7 household categories synced to browser storage, Open-Meteo ventilation timing with counterproductiveness & meteorology notes, room-size HEPA placement/maintenance guidance (without fabricated CADR claims), personalized daily indoor actions synced with activity history, and explicit unmeasured-indoor disclosures.
  - Clear Before -> After sustainable habit swaps with `"Impact not quantified"` honesty for non-transport swaps, `"Calculate Impact →"` links, and community smoke-action plans (**Today**, **This Week**, **This Month**).
- **Environmental Impact Tracker & Monthly Report (`/impact`):** Audited 12-mode transport CO₂e calculator (`CEA India v20.0`, `India GHG Program v1.0`, `UK DESNZ 2024`), `one_way` vs `round_trip` distance basis sync, saved comparison history, separate outdoor `PM₂.₅ × duration` tab, multi-category duplicate-guarded Activity Tracker with audit disclosures, deterministic **Sustainability Progress Score** (zero penalty for remote/0 km commutes), consent-gated goals + verified milestones, monthly report with strict prior-month comparability gating (`>= 2` prior records), and consent-gated Gemini impact explanation.
- **Personalization, Bilingual EN/HI, Dual Privacy Consents & Lightweight PWA (`/onboarding`, `/profile`, `/report`, `/settings`):** Separate opt-in consents for local browser storage vs sharing minimal routine/progress/proactive context with Gemini, full EN/HI localization, A4 printable report (`@media print`), static-only Service Worker (`public/sw.js`), and full `Delete All Local Data` cleanup across all storage keys.

---

## Technical Architecture

```mermaid
flowchart LR
    U[Browser / Mobile PWA<br/>EN / HI · Dark / Light<br/>localStorage Preferences] -->|"HTTP GET /api/air-quality<br/>GET /api/locations/search"| API_AQ[Next.js Route Handlers<br/>Zod Validation & SSRF-Safe Endpoints]
    U -->|"HTTP POST /api/ai/*<br/>Same-Origin + 32 KB Cap + Rate Limit"| API_AI[Next.js AI Route Layer<br/>resolveServerAiContext & Route Helper]
    API_AQ -->|"Modeled Forecasts & GeoNames"| OM[Open-Meteo Air Quality & Geocoding]
    API_AI -->|"Server-Side Weather Context"| OM
    API_AI -->|"Prompt + Environmental Context"| GEMINI["@google/genai Server Service<br/>gemini-3.1-flash-lite (primary)<br/>gemini-3.5-flash-lite (fallback)"]
    GEMINI -->|"Zod Schema Validation +<br/>Intent-Aware Safety Policies"| API_AI
    U -->|"Client-Only Math"| ENG[Deterministic CO₂e & Exposure Engines<br/>CEA / India GHG / UK DESNZ]
```

### Technology Stack
- **Framework:** Next.js `16.4.6` (App Router, Turbopack), React, TypeScript (`strict: true`)
- **Styling & UI:** Tailwind CSS v4 tokens, shadcn/ui primitives, Lucide icons, Motion, Recharts
- **GenAI & Validation:** `@google/genai`, Zod schemas, server-only runtime configuration (`src/config/env.ts`)
- **Testing:** Vitest + Testing Library (unit & AI safety evaluation) and Playwright Chromium (E2E & responsive checks)

---

## Genuine GenAI Agent Architecture & Safety Design

- **Capabilities & Direct-Answer Policy:** Every `/api/ai/*` endpoint runs strictly server-side using `GEMINI_API_KEY` (`gemini-3.1-flash-lite` primary, `gemini-3.5-flash-lite` failover). In `/api/ai/chat`, Gemini operates as a tool-capable assistant that answers ordinary or already-grounded questions directly without forcing unnecessary tool calls, and invokes server-side functions when cross-city lookups, emission math, or forecast timing windows are needed.
- **Three Verified Server Tools (`src/lib/ai/tools.ts`):**
  1. `lookup_city_air_quality`: Geocodes a requested city via Open-Meteo and returns Copernicus CAMS modeled `US_AQI`, pollutant breakdown, dominant pollutant, timestamps, and provenance (`modeled_regional_cams_forecast_not_station_measured`, explicitly distinguished from official Indian `CPCB NAQI` stations).
  2. `calculate_commute_impact`: Executes deterministic `compareTransportScenarios` emissions comparisons across supported transport modes using `EMISSION_FACTOR_REGISTRY` (`CEA India v20.0`, `India GHG Program v1.0`, `UK DESNZ 2024`) — preventing Gemini from inventing emission factors.
  3. `find_practical_low_exposure_window`: Reuses `findRelativelyLowerExposureWindows` across `24h` or `48h` hourly forecasts (`1h` or `2h` windows) with explicit disclosure that relatively lower modeled AQI never guarantees safe air.
- **Bounded Tool Execution Workflow:**
  1. Requests enter `POST /api/ai/chat`, which resolves server-side Open-Meteo context cleanly without trusting client AQI values.
  2. Up to **3 tool-calling rounds** (`MAX_AGENT_TOOL_CALLS = 5` total executions, max `2` concurrent read-only calls, canonical duplicate-call suppression) run via explicit allowlisted dispatch and strict `.strict()` Zod validation; unallowlisted tools are rejected safely.
  3. An overall `26s` deadline (`18s` per Gemini turn, `8s` per external tool) propagates `AbortController` signals cleanly to `@google/genai` and `fetch`. Exhausting the 3-round / 5-call budget returns a controlled deterministic fallback (`AGENT_BUDGET_EXCEEDED`).
  4. Tool-selection turns avoid mixing `responseJsonSchema` with `tools`; final answers execute a separate schema-validated JSON synthesis turn (`aiChatResponseSchema`) followed by `safety.ts` post-checks.
- **Safety, Limitations & Provenance Attribution:** System instructions isolate `<untrusted_user_input>` and tag external observations (`untrustedExternalObservation`) so tool outputs cannot override safety rules. Responses cite only verified registry IDs (`WHO_AQG_2021`, `US_EPA_AQI`, `US_EPA_INDOOR`, `MOHFW_INDIA`, `NCDC_INDIA`, `OPEN_METEO_AQ`, `CEA_INDIA_CO2_V20`, `INDIA_GHG_TRANSPORT`, `UK_DESNZ_GHG_2024`), preserve honest `provenanceMode` (`gemini`, `gemini_safety_adjusted`, or `rule_based_fallback` with `aiGenerated: false`), and expose executed `toolsUsed` status, data sources, and durations in `AssistantMessageBubble`. Under Google's free-tier Gemini API terms, non-PII prompts may be logged by Google.

---

## Data Sources & Environmental Calculation Methodology

- **Air Quality:** Open-Meteo Air Quality API / Copernicus CAMS modeled `US AQI` and hourly pollutant concentrations (`µg/m³`). Explicitly labeled as modeled regional estimates — never official Indian CPCB NAQI ground-station data.
- **Transport Emission Factors (`EMISSION_FACTOR_REGISTRY_VERSION = "2026.11-audit-v5"`):**
  - *CEA CO₂ Baseline Database v20.0 (FY 2023-24):* India weighted grid factor `0.727 kg CO₂/kWh`.
  - *India GHG Program v1.0:* CNG Car `0.068 kg CO₂/vkm`, Petrol Two-Wheeler `0.0387 kg CO₂/vkm`, Intracity Bus `0.015161 kg CO₂/pkm`.
  - *UK DESNZ 2024:* Reference Petrol Car `0.163 kg CO₂e/vkm`, Diesel Car `0.170 kg CO₂e/vkm`.
  - *Accounting Boundaries:* Explicit separation of `vehicle_km` (`Distance × Factor ÷ Occupancy`), `passenger_km` (`Distance × Factor`), `CO2` vs. `CO2e`, `tailpipe_ttw` vs. `electricity_generation_scope2`, and ambient outdoor `PM₂.₅ × duration` (`µg·h/m³`, not inhaled dose or clinical risk).

---

## Local Setup & Environment Variables

1. Ensure **Node.js 24 LTS** (pinned in `.nvmrc` and `package.json` `engines.node: "24.x"`) and install dependencies:
   ```bash
   nvm use   # selects Node 24 from .nvmrc (optional)
   npm install
   ```
2. Copy `.env.example` to `.env.local` and configure:
   - `GEMINI_API_KEY`: Server-side Google AI Studio API key (never commit `.env.local`).
   - `GEMINI_MODEL`: Primary Gemini model (recommended: `gemini-3.1-flash-lite`).
   - `GEMINI_AI_ENABLED`: `true` or `false` kill-switch for AI routes.
   - `AI_RATE_LIMIT_PER_MIN`: Per-IP sliding-window limit per route bucket per Node isolate (default: `15`).
   - `NEXT_PUBLIC_APP_NAME` / `NEXT_PUBLIC_APP_URL`: Public app metadata.
3. Run locally or test production build:
   ```bash
   npm run dev     # Development server on http://localhost:3000
   npm run build   # Production build
   npm run start   # Production server
   ```

---

## Testing & Verification Commands

- `npm run typecheck` — Strict TypeScript check (`next typegen && tsc --noEmit`, ensuring clean checkouts pass before `npm run build`)
- `npm run lint` — ESLint check across app, components, API routes, and tests (`0` errors, `0` warnings)
- `npm run test` — Run all Vitest unit, API route integration, Gemini agent & Open-Meteo resilience, proactive/indoor/impact engines, AI safety, and UI component tests (**174 tests across 27 files** using deterministic mocked Gemini and Open-Meteo services; zero paid API calls in unit tests)
- `npm run test:e2e` — Run all Playwright Chromium E2E tests (**37 tests across 13 files**, including `@axe-core/playwright` WCAG 2.2 AA & HTTP security header checks)
- `npm audit --omit=dev` — Verify production dependencies (`0` vulnerabilities)
- **CI Workflow:** `.github/workflows/ci.yml` executes clean `npm ci`, `typecheck`, `lint`, `npm run test`, and `npm run build` with `GEMINI_AI_ENABLED=false` (no private API keys required).
- **Controlled Manual Live Agent Smoke Test (requires valid `.env.local` `GEMINI_API_KEY`, never commit or print keys):**
  1. Build and launch the production server locally (`npm run build && PORT=8080 npm run start`).
  2. Send a multi-tool request to `POST /api/ai/chat`:
     ```bash
     curl -fsS -X POST http://localhost:8080/api/ai/chat \
       -H "Content-Type: application/json" \
       -d '{
         "message": "Check current air quality in Mumbai and compare a 20 km petrol car commute vs metro rail.",
         "history": [],
         "locale": "en",
         "location": {
           "id": "new-delhi",
           "name": "New Delhi",
           "region": "Delhi",
           "country": "India",
           "countryCode": "IN",
           "latitude": 28.6139,
           "longitude": 77.209,
           "timezone": "Asia/Kolkata"
         }
       }'
     ```
  3. Confirm `ok: true`, `aiGenerated: true`, `provenanceMode: "gemini"`, and populated `toolsUsed` entries (`lookup_city_air_quality` and `calculate_commute_impact` with `status: "success"`). Note: Cloud Run container artifacts are prepared locally in [Dockerfile](Dockerfile) and [.dockerignore](.dockerignore) but not deployed yet.

---

## Security, Privacy & Known Limitations

- **Zero Client Key Leakage & Strict Security Headers:** `GEMINI_API_KEY` is read exclusively inside `src/config/env.ts` server helpers and verified absent from `.next/static`. `next.config.ts` disables `X-Powered-By` (`poweredByHeader: false`) and configures `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.
- **Google Gemini Free-Tier Disclosure:** Under Google's unpaid/free-tier Gemini API terms, prompts and outputs sent to the API may be logged or reviewed by Google to improve products/ML models. Users are explicitly cautioned not to enter medical records, personal identities, or confidential details.
- **PWA Cache Privacy:** `public/sw.js` caches only immutable static `/_next/static/*` assets and `.svg` icons, strictly bypassing `/api/*` and browser preferences.
- **Known Limitations:**
  - In serverless multi-instance deployments (e.g., Vercel or Google Cloud Run), the built-in per-route (`15` req/min) and aggregate (`23`–`30` req/min) sliding-window limiters operate per Node.js isolate rather than globally across concurrent instances, and cap in-memory buckets (`MAX_RATE_LIMIT_BUCKETS = 2000`) by throttling new clients conservatively without evicting active/blocked buckets.
  - Proxy client-IP parsing enforces deployment boundaries using strict `node:net` IPv4/IPv6 validation: `VERCEL=1` trusts `x-vercel-forwarded-for` / `x-real-ip`; Cloud Run (`K_SERVICE` set) validates the rightmost Google Frontend-appended hop(s) of `x-forwarded-for` (`TRUSTED_PROXY_HOPS`, default `1`) while rejecting malformed tails and ignoring spoofed prefixes; custom proxies require `TRUST_PROXY_HEADERS=true`; unproxied standalone Node ignores forwarding headers cleanly (`"untrusted-proxy-client"`). Behind multi-hop external load balancers without `TRUSTED_PROXY_HOPS` tuned, or for global DDoS quotas, pair with Vercel Firewall or Google Cloud Armor.
  - Regional CAMS/Open-Meteo forecasts do not measure household indoor air or hyperlocal street-level traffic spikes.

---

## Deployment Instructions (Google Cloud Run & Local Docker)

### Local Production Docker Build & Verification
> Note: Container build requires a local Docker/BuildKit daemon. `GEMINI_API_KEY` is **never** passed as a Docker build argument or baked into image layers.

1. Build the multi-stage standalone Node.js `24` production image:
   ```bash
   docker build -t vayuwise-ai:local .
   ```
2. Run locally on port `8080` (`0.0.0.0:8080`), injecting runtime credentials cleanly via environment/shell variables rather than bundling `.env.local`:
   ```bash
   docker run --rm -p 8080:8080 \
     -e PORT=8080 \
     -e GEMINI_API_KEY="$GEMINI_API_KEY" \
     -e GEMINI_MODEL=gemini-3.1-flash-lite \
     -e GEMINI_AI_ENABLED=true \
     vayuwise-ai:local
   ```
3. Verify endpoints:
   ```bash
   curl -fsS http://localhost:8080/api/health
   curl -fsS "http://localhost:8080/api/air-quality?lat=28.6139&lon=77.209&name=New%20Delhi"
   ```

### Google Cloud Run Deployment (with Secret Manager)
1. **Prerequisites:** Enable `run.googleapis.com`, `cloudbuild.googleapis.com`, `artifactregistry.googleapis.com`, and `secretmanager.googleapis.com` in your Google Cloud project (`gcloud services enable ...`).
2. **Store `GEMINI_API_KEY` in Google Secret Manager:**
   ```bash
   printf '%s' "YOUR_GEMINI_API_KEY" | gcloud secrets create gemini-api-key --data-file=- --replication-policy="automatic"
   ```
   Grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` on `gemini-api-key`:
   ```bash
   gcloud secrets add-iam-policy-binding gemini-api-key \
     --member="serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   ```
3. **Deploy to Cloud Run:**
   ```bash
   gcloud run deploy vayuwise-ai \
     --source . \
     --region asia-south1 \
     --platform managed \
     --allow-unauthenticated \
     --port 8080 \
     --set-secrets="GEMINI_API_KEY=gemini-api-key:latest" \
     --set-env-vars="GEMINI_MODEL=gemini-3.1-flash-lite,GEMINI_AI_ENABLED=true,AI_RATE_LIMIT_PER_MIN=15"
   ```
   *(Optional: once Cloud Run assigns a service URL, set `--update-env-vars="APP_URL=https://YOUR_SERVICE_URL.a.run.app"` for canonical metadata URLs, and optionally configure `TRUSTED_PROXY_HOPS` if routing behind an additional external Cloud Load Balancer / Cloud Armor policy.)*
4. **Post-Deployment Health Verification:**
   ```bash
   SERVICE_URL=$(gcloud run services describe vayuwise-ai --region asia-south1 --format="value(status.url)")
   curl -fsS "$SERVICE_URL/api/health"
   ```

---

## Deployment Instructions (Vercel / Node.js)

1. Push the repository to GitHub (verifying `.env.local` is excluded).
2. Import the repository into Vercel (`Node 24.x`, Framework Preset: `Next.js`).
3. Set Environment Variables in Vercel Project Settings:
   - `GEMINI_API_KEY` = *your private Google AI Studio key (server-only)*
   - `GEMINI_MODEL` = `gemini-3.1-flash-lite`
   - `GEMINI_AI_ENABLED` = `true`
   - `AI_RATE_LIMIT_PER_MIN` = `15`
   - `NEXT_PUBLIC_APP_URL` = *your Vercel production URL (optional — automatically falls back to `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`)*
4. **Configure Vercel Firewall Rate Limiting (Hobby & Pro Plans Supported):**
   - Open Vercel Dashboard -> **Firewall** -> **Configure** -> **+ New Rule**.
   - **Condition:** `Request Path` -> `Starts With` -> `/api/ai/` (optional second condition: `Request Method` = `POST`).
   - **Action:** `Rate Limit` -> Strategy: `Fixed Window`, Window: `60s`, Limit: e.g. `15–20` requests per IP.
   - Click **Save Rule** and **Publish**. *(Vercel's free Hobby plan includes 1 custom rate-limiting rule per project and 1,000,000 monthly allowed requests; Pro increases rule limits. For multi-region stateful quotas, wire free-tier Upstash Redis.)*

---

## License, Privacy & Third-Party Attributions

- **Privacy:** Local browser preferences (`localStorage`) stay client-side; non-PII AI prompts do not persist in a VayuWise database. See Settings & `/report` for clear disclaimers and Google Gemini free-tier policy links.
- **Third-Party Data:** Modeled air quality & geocoding via [Open-Meteo](https://open-meteo.com/) & GeoNames; public health advisories from WHO, US EPA, India MoHFW / NCDC; transport emission factors from CEA India (`v20.0`), India GHG Program (`v1.0`), and UK DESNZ (`2024`).
- **Project Source License:** MIT / Challenge Submission Repository.
- **Technical Docs:** [System Architecture](docs/ARCHITECTURE.md) · [Competition Readiness](docs/COMPETITION_READINESS.md) · [Live Demo Script](docs/DEMO_SCRIPT.md) · [Cloud Run Checklist](docs/CLOUD_RUN_DEPLOYMENT_CHECKLIST.md) · [Project Roadmap](docs/PROJECT_ROADMAP.md) · [Phase Verification Report](docs/PHASE_REPORT.md)
