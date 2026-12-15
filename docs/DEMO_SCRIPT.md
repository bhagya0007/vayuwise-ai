# VayuWise AI — 4-Minute Live Competition Demo Script

**Rules for Live Presenting:**
- Never read static or memorized AQI numbers aloud — always read the **actual live Open-Meteo `US AQI`, pollutant subindex, model timestamp, and tool card values** rendered on screen during the demo.
- Keep spoken explanations concise so every major capability (agent tools, personalization, indoor air, proactive dashboard, impact tracker) is shown cleanly in 4 minutes.

---

## Pre-Demo Check (2 Minutes Before Stage)

1. Verify server health in browser or terminal:
   - Check `/api/health` returns `status: "ok"`, `geminiConfigured: true`, `geminiModel: "gemini-3.1-flash-lite"`.
2. Ensure `/profile` has clean demo settings saved with explicit storage consent (and enable optional Gemini sharing consent before showing consented Assistant/Proactive explanation, OR start with sharing off to briefly highlight privacy consent if time allows — recommended: enable both checkboxes in `/profile` before stepping on stage, setting `Petrol Car`, `10 km`, `One-Way`, `Running/Jogging`, `New Delhi` home / `Gurugram` workplace).
3. Start directly on `/` or `/dashboard` on a clean browser tab.

---

## Timeline (4:00 Total)

### 0:00 – 0:45 | Environmental Problem & Live Dashboard Overview (`/dashboard`)
- **Action:** Show `/dashboard` for **New Delhi**.
- **What to point out on screen:**
  - Read the live Open-Meteo `US AQI` badge, dominant pollutant (`PM2.5` or whichever subindex leads), freshness/model timestamp strip, and 24h/48h chart.
  - Explicitly call out: *"Notice VayuWise labels this as modeled Copernicus CAMS US AQI — never disguised as CPCB station measurements — and separates Forecast Lowest from Practical Daytime Windows (07:00–20:00) so it never tells families to go jogging at 00:30 AM."*
- **Expected Evidence:** Real Open-Meteo provenance bar + practical daytime window notice.

### 0:45 – 1:45 | Multi-City Comparison & Genuine 3-Tool Gemini Agent (`/assistant`)
- **Action 1 (Multi-City Comparison Prompt):** Submit in `/assistant`:
  ```text
  Compare the current air quality in Delhi and Noida. Which city has worse pollution?
  ```
- **Expected Tool Executions (`toolsUsed`):** Two separate `lookup_city_air_quality` calls (one grounded lookup for New Delhi, one for Noida) + synthesized comparison citing exact live Open-Meteo US AQI values and timestamps.
- **What Presenter Explains:** *"Both cities trigger dedicated Open-Meteo tool calls concurrently via `@google/genai` function calling — Gemini never guesses an unverified number for either city, and `toolsUsed` shows the exact source and execution latency."*
- **Action 2 (Personalized Commute Emissions Prompt):** Follow up in `/assistant`:
  ```text
  I travel 20 km daily using a petrol car, five days a week. Calculate how much CO2e I can save by switching to metro.
  ```
- **Expected Tool Execution (`toolsUsed`):** `calculate_commute_impact` using deterministic `compareTransportScenarios` (`662.4 kg CO2e/yr` / `84.7%` positive reduction if treated as daily round-trip, with explicit assumption disclosure because `"20 km daily"` is ambiguous between one-way and round-trip, plus operational scope disclosure vs full lifecycle!).
- **What Presenter Explains:** *"Notice Gemini did not invent an emission factor — it called our audited registry (`CEA India v20.0`, `India GHG Program`, `UK DESNZ 2024`), explicitly disclosed the daily round-trip ambiguity, and kept operational emissions strictly separate from ambient health advice."*
- *(Optional quick prompt if time remains: `"When is a lower-exposure window in Bengaluru over the next 24 hours?"` -> invokes `find_practical_low_exposure_window` noting modeled comparison, not guaranteed safe air.)*

### 1:45 – 2:30 | Proactive Environmental Intelligence & Lifecycle (`/dashboard`)
- **Action:** Switch back to `/dashboard` and scroll to **Proactive Environmental Intelligence**.
- **Expected Evidence:**
  - **Most Relevant Now** card ranked with transparent `0–100` score breakdown + category-diverse timeline (`Outdoor Pollution`, `Smart Ventilation`, `Indoor Air Action`, `Personalized Commute`, `Sustainability Goal`).
  - Expand **View supporting evidence** to show formula score, data source, timestamp, expiry rule, and limitations.
  - Click **Mark completed** on the top indoor/exposure recommendation -> toast confirms it moved into **Completed, Dismissed & Lifecycle History** and synced into Activity Tracker.
  - Click **Explain with Vayu AI** -> on-demand `/api/ai/chat` explains the verified triggers cleanly with `AiProvenanceBadge`.

### 2:30 – 3:15 | Indoor Air Quality Intelligence (`/indoor-air`)
- **Action:** Open `/indoor-air`.
- **What to point out:**
  - Show the top disclosure: *"Outdoor Open-Meteo AQI is never treated as measured indoor air."*
  - Toggle an indoor source checkbox (e.g., cooking emissions or incense/combustion) and pick room size (`Compact Bedroom` vs `Medium Living Room`).
  - Point out **Ventilation Timing Intelligence** (explaining *when opening windows is counterproductive* during haze peaks + meteorological note) and **HEPA Filtration Guidance** (no fake CADR claims).
  - Show the completed daily indoor action already synced from Dashboard (or mark one completed cleanly).

### 3:15 – 4:00 | Sustainability Impact Tracker, Bilingual Hindi & Close (`/impact`)
- **Action:** Open `/impact` and switch briefly to **Hindi (`हिन्दी`)** in the header!
- **What to point out:**
  - Show synced profile distance (`10 km one-way -> 20 km/day`), **Personal Carbon Savings & Comparison History**, transparent **Sustainability Progress Score** (zero penalty for remote/WFH users), consent-gated **Goals & Verified Achievement History**, and **Monthly Environmental Report** showing honest `insufficient_prior_data` gating when prior-month logs don't exist.
- **Close:** Summarize privacy controls (`Delete All Local Data` + zero client keys + fallback safety), bilingual EN/HI reachability, and readiness for scale.

---

## Contingency & Fallback Protocol

| Scenario During Demo | App Behavior | Presenter Response |
| --- | --- | --- |
| **Gemini Rate Limit (`429`) or Upstream Timeout** | Shows `AiErrorRecoveryCard` with **Show Deterministic Rule-Based Guidance (Not AI)** and `provenanceMode: "rule_based_fallback"` | Click fallback button cleanly and explain: *"Safety-first failover immediately surfaces verified rule-based guidance without crashing or mislabeling deterministic advice as AI."* |
| **Open-Meteo Upstream Outage / Offline** | Dashboard shows honest unavailable alert + explicit **View Clearly Labeled Demo Mode** button | Switch to Demo Mode and explain: *"Notice the banner explicitly marks Demonstration data so users never confuse fallback data with live telemetry."* |
| **Hindi Toggle Verification** | Instant Devanagari UI update (`<html lang="hi">`) across all modules | Demonstrate accessibility for multilingual urban Indian households without reloading. |
