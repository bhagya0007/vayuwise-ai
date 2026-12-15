# VayuWise AI — System Architecture

> **Tagline:** Breathe Smarter. Live Greener.  
> **Challenge:** Google for Developers & Hack2skill PromptWars Virtual Challenge 6

## 1. Architectural Goals

VayuWise AI is a location-aware, explainable, bilingual (English and Hindi) urban air quality assistant built with Next.js App Router, React, TypeScript (strict mode), Tailwind CSS, shadcn/ui, and the official Google `@google/genai` SDK.

Core architectural principles:

1. **Data Provenance & Transparency:** Every air-quality metric carries explicit provenance (`live`, `modeled`, `cached`, or `demonstration`), source attribution, timestamp, and AQI standard label (`US AQI` via Open-Meteo vs. official `India CPCB NAQI`). Open-Meteo US AQI is never mislabeled as Indian CPCB AQI.
2. **Strict Separation of Impact Domains:** Local pollutant concentrations (`PM2.5`, `PM10`, `NO2`, `SO2`, `O3`, `CO`), personal exposure risk, and deterministic greenhouse-gas savings (`CO2e`) are modeled and displayed independently so users never confuse climate mitigation with acute respiratory exposure reduction.
3. **Health-First Guardrails:** During severe or hazardous smog episodes, protective interventions (staying indoors, filtration, N95/FFP2 guidance, avoiding strenuous outdoor exercise) automatically take precedence over low-emission outdoor alternatives such as cycling or walking. No medical diagnoses or unsafe treatment advice are generated.
4. **Server-Side AI & Validation:** All Gemini requests execute strictly inside Next.js Route Handlers using `GEMINI_API_KEY` from server environment variables. Request payloads and AI outputs are validated with Zod schemas, with deterministic fallback behavior when APIs are unavailable or rate-limited.
5. **Zero Mandatory Auth / Lightweight Client Persistence:** Non-sensitive preferences (location, family profile, locale, activity logs) are stored in browser `localStorage` without requiring database infrastructure or mandatory accounts.

## 2. Directory Structure

```text
vayuwise-ai/
├── docs/
│   ├── ARCHITECTURE.md                  # System architecture and module boundaries
│   ├── COMPETITION_READINESS.md         # Competition capabilities, safety, and limits
│   ├── DEMO_SCRIPT.md                   # 4-minute live product demo & backup protocol
│   ├── CLOUD_RUN_DEPLOYMENT_CHECKLIST.md # Container readiness, secrets, and billing note
│   ├── PROJECT_ROADMAP.md               # Phased execution plan and acceptance criteria
│   └── PHASE_REPORT.md                  # Verified phase execution log
├── public/                              # Static SVG icons, manifest, and sw.js
├── src/
│   ├── app/                             # App Router pages & /api/* Route Handlers
│   ├── components/                      # Dashboard, Assistant, Modules, Profile, UI
│   ├── config/env.ts                    # Server/client validated environment configuration
│   ├── hooks/                           # Forecast fetch, AI module requests, Impact input sync
│   ├── lib/                             # AI agent/tools/safety, AQI, indoor, impact, proactive, i18n
│   ├── services/                        # Open-Meteo AQ/Geocoding & Gemini SDK orchestration
│   └── types/                           # Domain contracts (AQI, profile, goals, proactive lifecycle)
├── tests/
│   ├── unit/                   # Vitest unit tests
│   └── e2e/                    # Playwright browser tests
├── .env.example                # Environment variable template
├── .gitignore                  # Excludes secrets, build outputs, and test artifacts
├── eslint.config.mjs           # ESLint configuration
├── next.config.ts              # Next.js 16 App Router configuration
├── playwright.config.ts        # Playwright E2E configuration
├── tsconfig.json               # Strict TypeScript configuration
└── vitest.config.mts           # Vitest unit test configuration
```

## 3. Data & Service Boundaries

### 3.1 Air Quality & Geocoding (`src/services/air-quality/`, `src/lib/air-quality/`)
- **Providers:** Open-Meteo Air Quality API (`https://air-quality-api.open-meteo.com/v1/air-quality`, Copernicus CAMS modeled data) and Open-Meteo Geocoding API (`https://geocoding-api.open-meteo.com/v1/search`, GeoNames).
- **Server Routes:** `GET /api/air-quality` and `GET /api/locations/search` enforce coordinate/query Zod validation, SSRF-safe fixed upstream URLs, 8s `AbortController` timeouts, up to 2 bounded retries, in-flight request deduplication, per-instance sliding-window rate limiting, and TTL caching (`12 min` for air quality with `24h` stale fallback; `24h` for geocoding). *Note: In serverless deployments, in-memory cache/rate-limit state is isolate-local.*
- **AQI & Forecast Intelligence:** Subindex-only dominant pollutant calculation (`us_aqi_*`), `utc_offset_seconds` timestamp normalization across midnight/timezones, null-preserving pollutant formatting (`PM₂.₅`, `PM₁₀`, `NO₂`, `O₃`, `SO₂`, `CO`), contiguous 1h/2h relatively lower-exposure window detection, deterministic rule-based health protection guidance, and typed Phase 03 Gemini context builder (`src/lib/air-quality/gemini-context.ts`).
- **Provenance Model:** Every response explicitly tracks `{ dataSourceType: 'live' | 'modeled' | 'cached' | 'stale' | 'demonstration' | 'unavailable', aqiStandard: 'US_AQI', modelTimestampIso, fetchedAtIso, freshnessStatus, isStale }`. Open-Meteo US AQI is never presented as official Indian CPCB NAQI.

### 3.2 GenAI Orchestration & Agent Engine (`src/services/gemini/`, `src/lib/ai/`)
- **SDK & Model:** `@google/genai` (`^3.6.1`) initialized strictly server-side using `GEMINI_API_KEY` and `GEMINI_MODEL` (`gemini-3.1-flash-lite` default, automatic failover to `gemini-3.5-flash-lite`), plus `GEMINI_AI_ENABLED` emergency kill-switch.
- **Tool-Using Assistant Agent (`src/lib/ai/tools.ts`, `runGeminiChat`):**
  - Exposes three allowlisted `FunctionDeclaration` tools validated with Zod `.strict()` schemas:
    1. `lookup_city_air_quality` — Geocodes a requested city and fetches Open-Meteo CAMS modeled `US_AQI`, pollutant breakdown, dominant pollutant, and freshness metadata (`modeled_regional_cams_forecast_not_station_measured`, explicitly distinct from Indian CPCB NAQI).
    2. `calculate_commute_impact` — Invokes `compareTransportScenarios` deterministically using audited `EMISSION_FACTOR_REGISTRY` modes/boundaries (`CEA v20.0`, `India GHG Program v1.0`, `UK DESNZ 2024`).
    3. `find_practical_low_exposure_window` — Uses `findRelativelyLowerExposureWindows` and `openMeteoAirQualityService` for `24h`/`48h` `1h`/`2h` lower-exposure forecast windows without claiming guaranteed clean/safe air.
  - **Bounded Execution & Cancellation:** Uses `generateContent` with manual function dispatch capped at `MAX_AGENT_TOOL_ROUNDS = 3`, `MAX_AGENT_TOOL_CALLS = 5`, `MAX_TOOL_CONCURRENCY = 2`, canonical duplicate-call deduplication, `8s` per-tool timeout, `18s` per-turn timeout, and a `26s` overall deadline backed by linked `AbortController` `abortSignal` propagation into SDK/Open-Meteo fetches. When a direct answer suffices, Gemini answers without forcing tool calls; when the round or call budget is reached without completion, `runGeminiChat` returns a controlled fallback (`AGENT_BUDGET_EXCEEDED`).
  - **Separated Structured Synthesis & Transparency:** Tool-selection turns omit `responseMimeType`/`responseJsonSchema`, preserving raw model candidate content (including opaque `thoughtSignature` parts) and `FunctionResponse` parts across turns. Completed runs execute a dedicated final structured synthesis request enforced against `aiChatResponseSchema` and pass `toolsUsed` (`toolName`, `label`, `status`, `dataSource`, `summary`, `durationMs`) to `AssistantView.tsx` / `AssistantMessageBubble.tsx`.
- **Routes & Proxy Hardening:** `POST /api/ai/chat`, `/api/ai/plan`, `/api/ai/indoor-air`, `/api/ai/sustainability`, `/api/ai/community`, and `/api/ai/impact` enforce same-origin checks (including `NEXT_PUBLIC_APP_URL`, `APP_URL`, and Vercel hosts), `32 KB` body limits, validated boundary client-IP rate limits (`VERCEL=1`, Cloud Run `K_SERVICE` rightmost validated `X-Forwarded-For` hops, or explicit `TRUST_PROXY_HEADERS=true`), server-side Open-Meteo context resolution (`resolveServerAiContext`), max `4` concurrent isolate calls, and `1` corrective retry on schema mismatch (zero retries on `401/403` or `429`).
- **Prompting, Knowledge & Safety:** Versioned central system instructions (`vayu-ai-2026.11.04`, extended with `getVayuAgentSystemInstruction`) wrap user inputs in `<untrusted_user_input>` delimiters and mark external tool payloads as `untrustedExternalObservation`; `src/lib/ai/knowledge-registry.ts` resolves citations strictly to verified IDs; `src/lib/ai/safety.ts` strips raw HTML, blocks medical diagnosis, unsafe outdoor exercise during high AQI, ozone cleaners, and ungrounded numeric claims (while permitting verified numbers produced directly by `calculate_commute_impact`), and applies conservative overrides. Fallback rule-based responses are always explicitly labeled `aiGenerated: false`.

### 3.3 Personalization & Deterministic Impact (`src/lib/personalization/`, `src/lib/impact/`, `src/app/api/ai/impact/`)
- **Versioned Profiles & Optional Onboarding (`profile-storage.ts`, `OnboardingWizard.tsx`):** Supports 7 profile types (`individual`, `student`, `working_professional`, `family_household`, `senior_citizen`, `community_representative`, `outdoor_fitness`), commute frequency/occupancy/working weeks, work schedules, cooking practices, opt-in sensitivity flag, v1->v2 migration stripping any unknown/PII keys, plus edit/reset/delete controls and an optional 6-step onboarding flow (`/onboarding`).
- **Personalization & Priority Scoring (`engine.ts`):** Produces a `NormalizedPersonalizationContext`, recommendation stale-detection fingerprints (`PersonalizationStatusStrip`), and transparent deterministic scoring where health protection strictly overrides outdoor eco-commuting under unhealthy smog.
- **Documented Emission Factor Registry (`emission-factors.ts`, Version `2026.11-audit-v5`):** Covers 12 modes using CEA CO2 Baseline Database v20.0 (`0.727 kg CO2/kWh`), India GHG Program v1.0 (`CNG car`, `two-wheeler`, `intracity bus`), UK DESNZ 2024 (`petrol`/`diesel` cars), NITI Aayog EV energy benchmarks, and GHG Protocol operational zero scopes, explicitly tagging `gasBasis` (`CO2 | CO2e | zero_operational`), `isDerivedEstimate`, `tableReference`, `vehicle_km` vs `passenger_km`, and `tailpipe_ttw` vs `electricity_generation_scope2` boundaries.
- **Transport, Concentration-Time & Activity Engines:** Auditable `compareTransportScenarios` formulas (`Distance × Factor ÷ Occupancy` for vkm; `Distance × Factor` for pkm), signed-zero sanitizer `formatSignedCo2eDiff` preventing `-0.00`, separate `compareOutdoorConcentrationTime` (`PM2.5 × hours = µg·h/m³`, non-dose disclosure), and duplicate-guarded `localStorage` activity logs (`vayuwise.activities.v1`). Gemini explains deterministic results via `POST /api/ai/impact` under `applyImpactExplainSafetyPolicy`.

### 3.4 Indoor Air Intelligence & Environmental Progress Engine (`indoor-intelligence.ts`, `progress-engine.ts`)
- **Indoor Intelligence (`src/lib/air-quality/indoor-intelligence.ts`, `IndoorIntelligencePanels.tsx`):** Evaluates 7 household source categories (`vayuwise.indoor.v1` + profile defaults), computes ventilation guidance (`evaluateIndoorVentilation` distinguishing brief windows, caution windows, closed sealing, and missing-telemetry protection), supplies room-size HEPA placement/maintenance guidance without invented CADR claims, and syncs completed daily indoor actions bi-directionally with `vayuwise.activities.v1`.
- **Progress Score, Goals & Monthly Reporting (`src/lib/impact/progress-engine.ts`, `ProgressAndReportPanel.tsx`):** Computes a transparent deterministic 0–100% **Sustainability Progress Score** over a 30-day rolling window without penalizing remote/0 km commutes, evaluates consent-gated optional goals (`vayuwise.goals.v1`), derives timestamp-verified milestones, and enforces `>= 2` prior-month records before comparing monthly totals (`insufficient_prior_data` otherwise). Optionally forwards a `progressSummary` snapshot to `/api/ai/impact` strictly when `aiProfileSharingConsentAccepted === true`.

### 3.5 Proactive Environmental Intelligence (`proactive-engine.ts`, `proactive-storage.ts`, `ProactiveIntelligenceSection.tsx`)
- **9-Signal Contextual Evaluation:** Combines current/forecast AQI, 24h–48h trajectory peaks, outdoor activity preference, commute schedule (`one_way` vs `round_trip`), indoor sources, ventilation feasibility, incomplete today's indoor actions, goal progress, and lifecycle persistence (`vayuwise.proactive.v1`).
- **6 Categories & Deterministic Ranking:** Covers `outdoor_pollution`, `smart_ventilation`, `personalized_commute`, `indoor_action`, `sustainability_goal`, and `forecast_change` (triggered on material AQI/band/trend shifts). Ranks items transparently (0–100 score = severity + freshness + profile relevance + practicality + goal timing), caps pending cards conservatively (`1` top pick + up to `4` additional items), prevents duplicates against `activities`, expires forecast items when telemetry is stale/unavailable, applies `24h` dismiss cooldowns (bypassed on material evidence change) and `4h` snooze windows, and passes consented `proactiveDigest` triggers to `/api/ai/chat` only on user click (`Explain with Vayu AI`).
- **Configurable Rate Limiting, Cloud Run Containerization & Lightweight PWA Shell (`next.config.ts`, `Dockerfile`, `env.ts`, `route-helper.ts`, `manifest.ts`, `public/sw.js`):** Next.js `output: "standalone"` compiles a non-root Node `24` runtime image listening on `0.0.0.0:${PORT:-8080}` without baking `GEMINI_API_KEY`; `resolveAppBaseUrl()` honors `NEXT_PUBLIC_APP_URL`, runtime `APP_URL`, and Vercel URLs. `manifest.ts` (`/manifest.webmanifest`), SVG icons, offline indicator (`PwaAndOfflineBar.tsx`), printable report (`/report`), and static-only `public/sw.js` enhance installability while strictly bypassing `/api/*` and client storage.

## 4. Application Modules Mapping

1. Landing page & problem framing (`src/app/page.tsx`)
2. Location-aware AQI dashboard (`src/components/dashboard/`)
3. Pollution forecast & pollutant charts (Recharts)
4. Family & lifestyle profile (`localStorage` + Zod)
5. Gemini-powered daily routine generator (`POST /api/ai/plan`, `/planner`)
6. Personalized indoor air quality coach (`POST /api/ai/indoor-air`, `/indoor-air`)
7. Budget-aware sustainable alternatives catalog + AI tailoring (`POST /api/ai/sustainability`, `/sustainability`)
8. Deterministic environmental impact calculator (`src/lib/impact/`, `/impact`)
9. What-if scenario comparison view (`src/components/modules/ImpactView.tsx`)
10. Context-aware AI chat assistant (`POST /api/ai/chat`, `/assistant`)
11. Community action planner (`POST /api/ai/community`, `/community`)
12. Sustainable activity progress tracker (`localStorage`)
13. English (`en`) and Hindi (`hi`) localization (`src/lib/i18n/`)
14. Accessibility (WCAG AA contrast, keyboard nav, reduced motion) & responsive mobile-first UI
15. Optional Web Speech API voice interaction & PWA manifest/offline banner
16. Transparent data source & methodology documentation page/drawer

## 5. Security & Size Constraints

- `GEMINI_API_KEY` is read exclusively in `src/config/env.ts` server helpers and never imported into `'use client'` modules.
- Repository size target is `< 5 MB` (strictly `< 10 MB` GitHub limit) by keeping assets lightweight (vector icons, SVG/CSS visuals, no bloated media binaries).
