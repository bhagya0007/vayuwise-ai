# VayuWise AI — Competition Readiness Brief

**Challenge:** Google Gemini Sprints / PromptWars Urban Air Quality Assistant  
**Tagline:** *Breathe Smarter. Live Greener.*  
**GitHub:** https://github.com/bhagya0007/vayuwise-ai  
**Live Preview (pre-Phase 1–4.4 baseline commit `591c677`):** https://vayuwise-ai-one.vercel.app/

---

## 1. Problem Statement & Target Users

Urban households, daily commuters, students, older adults, and community organizers across high-pollution corridors (such as Delhi NCR) face recurring particulate pollution episodes where generic AQI numbers leave people unsure **when to adjust outdoor activity**, **when opening windows helps or harms**, **what commute swaps matter quantitatively**, and **how to protect families safely on limited budgets**.

VayuWise AI bridges regional air-quality telemetry with practical, bilingual (`English` & `Hindi`), household-tailored decision support without inventing environmental readings, fabricating medical advice, or inflating carbon savings.

---

## 2. Unique Engineering Innovation

1. **Tool-Using Bounded Gemini Agent + Deterministic Guardrails:** Gemini interprets context and selects verified server tools (`lookup_city_air_quality`, `calculate_commute_impact`, `find_practical_low_exposure_window`), while Zod validation, emission-factor math, safety overrides (`src/lib/ai/safety.ts`), and 9-signal proactive prioritization remain strictly deterministic.
2. **Scientific Honesty Across Domains:**
   - Strictly separates Open-Meteo/Copernicus CAMS modeled `US_AQI` forecasts from official Indian `CPCB NAQI` ground-station monitors.
   - Explicitly discloses that ambient AQI does not measure indoor air quality and avoids unverified purifier CADR or aerosol reduction percentages.
   - Prevents outdoor active-commute (cycling/walking) recommendations from firing under unhealthy pollution thresholds.
3. **Proactive 9-Signal Lifecycle Engine (`src/lib/personalization/proactive-engine.ts`):** Evaluates ambient AQI, 24h peaks, outdoor routines, `one_way` vs `round_trip` commute assumptions, household indoor sources, ventilation windows, incomplete indoor actions, optional environmental goals, and dismiss/snooze/stale-forecast cooldowns with full explainability (`0–100` formula breakdown).
4. **Dual-Consent Zero-Database Privacy:** Separates opt-in local browser storage (`vayuwise.profile.v1`, `vayuwise.goals.v1`) from opt-in Gemini context sharing (`aiProfileSharingConsentAccepted`), stripping shared routine/goal/proactive payloads server-side when declined.

---

## 3. Gemini Integration Architecture

- **SDK & Models:** Server-only `@google/genai` (`^3.6.1`) using `GEMINI_MODEL=gemini-3.1-flash-lite` primary with failover to `gemini-3.5-flash-lite` (`src/config/env.ts`, `src/services/gemini/gemini-service.ts`).
- **Six Server-Side Route Handlers (`/api/ai/*`):** `chat`, `plan`, `indoor-air`, `sustainability`, `community`, and `impact` via shared `handleAiPostRequest` (`src/lib/ai/route-helper.ts`).
- **Agent Execution Limits (`runGeminiChat`):**
  - Max `3` tool rounds (`MAX_AGENT_TOOL_ROUNDS`), max `5` tool calls (`MAX_AGENT_TOOL_CALLS`), max `2` concurrent tool calls (`MAX_TOOL_CONCURRENCY`).
  - `26s` overall agent deadline (`18s` per model turn, `8s` per tool) propagating genuine `AbortController` signals.
  - Tool-selection turns omit JSON-schema mode so candidate `thoughtSignature` and `FunctionResponse` parts stay intact; final responses synthesize against `aiChatResponseSchema` in a separate schema-validated turn.
  - Multi-city comparisons enforce independent `lookup_city_air_quality` evidence for every compared city before final synthesis.
- **Provenance & Fallback:** Honest `aiGenerated` + `provenanceMode` (`gemini`, `gemini_safety_adjusted`, or `rule_based_fallback`) with visible `toolsUsed` cards and verified citation IDs (`WHO_AQG_2021`, `US_EPA_AQI`, `US_EPA_INDOOR`, `MOHFW_INDIA`, `NCDC_INDIA`, `OPEN_METEO_AQ`, `CEA_INDIA_CO2_V20`, `INDIA_GHG_TRANSPORT`, `UK_DESNZ_GHG_2024`).

---

## 4. Environmental Data Sources & Calculation Methodology

- **Air Quality & Geocoding:** Open-Meteo Air Quality API (`/v1/air-quality`, Copernicus CAMS modeled `US AQI`, `PM2.5`, `PM10`, `NO2`, `O3`, `SO2`, `CO`) and Open-Meteo Geocoding API (`/v1/search`, GeoNames) with `12 min` AQ TTL / `24h` stale cache fallback and explicit timezone offset preservation (`toOffsetIsoTimestamp`).
- **Deterministic Transport Factors (`EMISSION_FACTOR_REGISTRY_VERSION = "2026.11-audit-v5"`):** Unmodified CEA CO₂ Baseline Database v20.0 (`0.727 kg CO2/kWh`), India GHG Program v1.0, UK DESNZ 2024, and NITI Aayog EV factors covering 12 modes, preserving distinct `tailpipe_ttw` vs `electricity_generation_scope2` accounting boundaries.

---

## 5. Verification, Accessibility & Security Posture

- **Test Suites:** `174` automated Vitest unit/component/API integration tests (`27` files) + `37` Playwright Chromium E2E tests (`13` files) using mocked external services.
- **Accessibility:** `0` automated WCAG 2.2 AA `axe-core` violations across key routes in dark and light themes (`tests/e2e/phase11_a11y.spec.ts`, `phase04_2_indoor.spec.ts`, `phase04_3_tracker.spec.ts`, `phase04_4_proactive.spec.ts`), responsive from `360px` to `1920px`, keyboard focusable controls, full EN & Hindi UI (`lang="hi"`).
- **Security Controls:** Zero client-exposed Gemini keys (verified in `.next/static` and tracked git files), `0` production dependency vulnerabilities (`npm audit --omit=dev`), `32 KB` payload limits, same-origin validation, HTTP security headers without `X-Powered-By`, prompt-injection delimiters, and validated proxy boundary IP parsing.

---

## 6. Known Limitations

1. **Modeled Regional Telemetry:** Open-Meteo/CAMS forecasts represent gridded regional estimates rather than ground-station CPCB NAQI sensors or room-level indoor air quality monitors.
2. **Local Browser Persistence:** All profiles, goals, activity logs, indoor sources, and proactive lifecycle state reside in browser `localStorage` without cross-device account sync.
3. **In-Memory Rate Limiting Scope:** Per-isolate sliding-window rate limits (`MAX_RATE_LIMIT_BUCKETS = 2000`) are not shared across multi-instance serverless containers; Cloud Armor / Vercel Firewall should reinforce edge quotas in scaled deployments.
4. **Release & Cloud Run Deployment Status:** Phases 1–4.4 are verified locally in the uncommitted workspace; pushing to GitHub is needed to update Vercel, and Cloud Run deployment awaits restoration of an active Google Cloud billing account.
5. **External LLM Verification Scope:** Automated test suites verify mocked Gemini behavior; a controlled live manual smoke test using a valid server-side `GEMINI_API_KEY` is documented for pre-demo rehearsal.
