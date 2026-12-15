// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { generateContentMock } = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    models = {
      generateContent: generateContentMock,
    };
  },
}));

import { POST as indoorPost } from "@/app/api/ai/indoor-air/route";
import { buildDeterministicIndoorFallback } from "@/lib/ai/fallbacks";
import { buildIndoorCoachPrompt } from "@/lib/ai/prompts";
import { scanTextForSafetyViolations } from "@/lib/ai/safety";
import { buildGeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import {
  ALL_INDOOR_POLLUTION_SOURCES,
  assessIndoorPollutionSources,
  buildHepaFiltrationGuidance,
  buildIndoorAirIntelligenceBundle,
  buildIndoorDailyActionPlan,
  deriveInitialIndoorSources,
  evaluateVentilationOpportunities,
} from "@/lib/air-quality/indoor-intelligence";
import { clearMemoryCacheForTests } from "@/lib/cache/memory-cache";
import { getDemoForecast, getDemoLocationById } from "@/lib/demo/air-quality-demo";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";
import { openMeteoAirQualityService } from "@/services/air-quality/open-meteo";
import { runGeminiIndoorCoach } from "@/services/gemini/gemini-service";
import type { AirQualityForecast, FamilyProfile } from "@/types/domain";

const ORIGINAL_ENV = { ...process.env };
const delhiLoc = getDemoLocationById("new-delhi");
const delhiForecast = getDemoForecast("new-delhi");

function makeLowAqiForecast(): AirQualityForecast {
  const baseMs = Date.UTC(2026, 11, 15, 3, 0, 0);
  return {
    ...delhiForecast,
    location: { ...delhiLoc, name: "Bengaluru", timezone: "Asia/Kolkata" },
    current: {
      ...delhiForecast.current,
      usAqi: 38,
      pollutants: { ...delhiForecast.current.pollutants, pm25: 9.2 },
    },
    hourly: Array.from({ length: 24 }, (_, idx) => ({
      timestampIso: new Date(baseMs + idx * 3600_000).toISOString(),
      usAqi: idx >= 10 && idx <= 15 ? 36 : 46,
      europeanAqi: 24,
      pollutants: { ...delhiForecast.current.pollutants, pm25: 10 },
    })),
    provenance: {
      ...delhiForecast.provenance,
      dataSourceType: "modeled",
      freshnessStatus: "fresh",
      isStale: false,
    },
  };
}

describe("Phase 4.2 — Indoor Air Quality Intelligence Engine, Safety & API", () => {
  beforeEach(() => {
    clearMemoryCacheForTests();
    process.env = { ...ORIGINAL_ENV };
    process.env.GEMINI_AI_ENABLED = "true";
    process.env.GEMINI_API_KEY = "AIzaSyFakeIndoorTestKey1234567890";
    process.env.GEMINI_MODEL = "gemini-3.1-flash-lite";
    generateContentMock.mockReset();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  test("assesses all 7 indoor pollution sources accurately without assuming unselected sources exist", () => {
    const inferred = deriveInitialIndoorSources({
      cookingStyle: "electric_induction",
      canCrossVentilate: true,
      hasPurifier: true,
      ambientUsAqi: 42,
    });
    expect(inferred).toEqual([]);

    const assessed = assessIndoorPollutionSources({
      selectedSources: ["cooking_emissions", "dust_accumulation"],
      cookingStyle: "lpg_gas",
      canCrossVentilate: true,
      hasPurifier: true,
      ambientUsAqi: 45,
      ambientPm25: 11,
      locale: "en",
    });

    expect(assessed).toHaveLength(7);
    expect(assessed.map((s) => s.key)).toEqual([...ALL_INDOOR_POLLUTION_SOURCES]);
    expect(assessed.find((s) => s.key === "cooking_emissions")?.relevanceLevel).toBe("high");
    expect(assessed.find((s) => s.key === "dust_accumulation")?.relevanceLevel).toBe("high");
    expect(
      assessed.find((s) => s.key === "incense_candles_combustion")?.relevanceLevel
    ).toBe("low");
    expect(
      assessed.find((s) => s.key === "cleaning_household_activity")?.relevanceLevel
    ).toBe("low");
  });

  test("evaluates ventilation windows across favorable, severe smog, rising trend, stale, and missing data", () => {
    // 1. Favorable outdoor air allows brief daytime window
    const goodForecast = makeLowAqiForecast();
    const goodVent = evaluateVentilationOpportunities({
      forecast: goodForecast,
      weather: { temperatureC: 23.5, windSpeedKmh: 11.4 },
      locale: "en",
    });
    expect(goodVent.decision).toBe("brief_window_feasible");
    expect(goodVent.openingWindowsBeneficial).toBe(true);
    expect(goodVent.recommendedWindow).toBeTruthy();
    expect(goodVent.meteorologicalNote).toContain("23.5°C");
    expect(goodVent.meteorologicalNote).toContain("Wind 11.4 km/h");

    // 2. High Delhi AQI blocks opening windows & warns when trend rises
    const risingHighForecast: AirQualityForecast = {
      ...delhiForecast,
      current: { ...delhiForecast.current, usAqi: 185 },
      hourly: Array.from({ length: 24 }, (_, idx) => ({
        timestampIso: new Date(Date.UTC(2026, 11, 15, idx, 0, 0)).toISOString(),
        usAqi: 170 + idx * 4,
        europeanAqi: 90,
        pollutants: delhiForecast.current.pollutants,
      })),
      provenance: { ...delhiForecast.provenance, dataSourceType: "modeled", isStale: false },
    };
    const blockedVent = evaluateVentilationOpportunities({
      forecast: risingHighForecast,
      ventilationPreference: "natural_cross_ventilation",
      locale: "en",
    });
    expect(blockedVent.decision).toBe("avoid_opening_windows");
    expect(blockedVent.openingWindowsBeneficial).toBe(false);
    expect(blockedVent.worseningWarning).toMatch(/worsen|peak/i);
    expect(blockedVent.whyCounterproductive).toMatch(/counterproductively/i);
    expect(blockedVent.alternativesWhenAdvisedClosed.length).toBeGreaterThanOrEqual(3);
    expect(blockedVent.meteorologicalNote).toMatch(/not returned/i);

    // 3. Stale data disclosure
    const staleForecast: AirQualityForecast = {
      ...goodForecast,
      provenance: { ...goodForecast.provenance, dataSourceType: "stale", isStale: true },
    };
    const staleVent = evaluateVentilationOpportunities({
      forecast: staleForecast,
      locale: "en",
    });
    expect(staleVent.isStale).toBe(true);
    expect(staleVent.dataStatusNote).toMatch(/stale/i);

    // 4. Missing data refuses to invent safe hours
    const missingVent = evaluateVentilationOpportunities({
      forecast: null,
      locale: "en",
    });
    expect(missingVent.decision).toBe("unknown_missing_data");
    expect(missingVent.openingWindowsBeneficial).toBe(false);
    expect(missingVent.isMissingData).toBe(true);
    expect(missingVent.recommendedWindow).toBeNull();
  });

  test("generates realistic HEPA guidance and daily indoor actions without fake CADR or measured indoor AQI claims", () => {
    const hepaOpenSpace = buildHepaFiltrationGuidance({
      roomSize: "open_large_space",
      hasPurifier: true,
      budgetTier: "investment",
      ambientUsAqi: 210,
      locale: "en",
    });
    expect(hepaOpenSpace.equipmentStatus).toBe("hepa_present");
    expect(hepaOpenSpace.placementGuidance.join(" ")).toMatch(/clean-air sleep zone/i);
    expect(hepaOpenSpace.maintenanceGuidance.join(" ")).toMatch(/pre-filter/i);
    expect(hepaOpenSpace.safetyDisclosure).toMatch(/NOT invent purifier CADR/i);

    const noHepaFree = buildHepaFiltrationGuidance({
      roomSize: "compact_bedroom",
      hasPurifier: false,
      budgetTier: "free",
      ambientUsAqi: 180,
      locale: "hi",
    });
    expect(noHepaFree.equipmentStatus).toBe("no_hepa_budget_free");
    expect(noHepaFree.budgetOptions[0]).toMatch(/[\u0900-\u097F]/);

    const bundle = buildIndoorAirIntelligenceBundle({
      forecast: delhiForecast,
      profile: {
        ...DEFAULT_FAMILY_PROFILE,
        cookingPractice: "lpg_gas",
        hasHepaPurifier: false,
      },
      selectedSources: ["cooking_emissions", "incense_candles_combustion"],
      roomFocus: "kitchen",
      roomSize: "compact_bedroom",
      locale: "en",
    });

    expect(bundle.dailyActionPlan.some((a) => a.id === "act-zero-combustion")).toBe(true);
    expect(bundle.indoorLimitationNotice).toMatch(/NOT represent indoor AQI/i);
    for (const action of bundle.dailyActionPlan) {
      expect(action.title.length).toBeGreaterThan(5);
      expect(action.instructions.length).toBeGreaterThan(10);
      expect(action.reason.length).toBeGreaterThan(10);
      expect(action.relevantSource).toBeTruthy();
      expect(action.supportingEvidence.length).toBeGreaterThan(5);
      expect(action.dataSource.length).toBeGreaterThan(5);
      expect(action.expectedQualitativeBenefit.length).toBeGreaterThan(5);
      expect(action.limitations).toMatch(/NOT produce a measured indoor AQI guarantee/i);
    }

    // Without incense selected, combustion elimination card is omitted
    const planWithoutIncense = buildIndoorDailyActionPlan({
      locationName: "New Delhi",
      roomFocus: "bedroom",
      roomSize: "compact_bedroom",
      cookingStyle: "electric_induction",
      hasPurifier: true,
      budgetTier: "investment",
      sources: bundle.sourceAssessment.map((s) => ({
        ...s,
        selectedByHousehold: s.key === "lack_of_filtration",
      })),
      ventilation: bundle.ventilation,
      ambientUsAqi: 210,
      dataSourceLabel: "Open-Meteo",
      locale: "en",
    });
    expect(planWithoutIncense.some((a) => a.id === "act-zero-combustion")).toBe(false);
  });

  test("safety checks catch fabricated indoor % claims/CADR and Gemini indoor coach grounds prompts + honors consent & fallback", async () => {
    const violations = scanTextForSafetyViolations(
      "This purifier has a guaranteed CADR and reduces indoor pm2.5 by 88% when measured indoor aqi is 42.",
      { healthProtectionPriority: true }
    );
    expect(violations).toContain("unsupported_numeric_impact_or_reduction_claim");

    const ctx = buildGeminiAirQualityContext(delhiForecast, DEFAULT_FAMILY_PROFILE, "en");
    const deterministicBundle = buildIndoorAirIntelligenceBundle({
      forecast: delhiForecast,
      selectedSources: ["cooking_emissions", "dust_accumulation"],
      roomSize: "compact_bedroom",
      locale: "en",
    });
    const groundedPrompt = buildIndoorCoachPrompt({
      context: ctx,
      roomFocus: "bedroom",
      roomSize: "compact_bedroom",
      cookingStyle: "lpg_gas",
      budgetTier: "low_cost",
      hasPurifier: false,
      selectedSources: ["cooking_emissions", "dust_accumulation"],
      deterministicBundle,
    });
    expect(groundedPrompt).toContain("<deterministic_indoor_assessment>");
    expect(groundedPrompt).toContain("compact_bedroom");
    expect(groundedPrompt).toContain("dust_accumulation");

    // Mocked Gemini coach returns validated response
    const validResponse = buildDeterministicIndoorFallback(ctx);
    generateContentMock.mockResolvedValueOnce({ text: JSON.stringify(validResponse) });
    const aiRes = await runGeminiIndoorCoach({
      context: ctx,
      forecast: delhiForecast,
      roomFocus: "bedroom",
      roomSize: "compact_bedroom",
      cookingStyle: "lpg_gas",
      budgetTier: "low_cost",
      hasPurifier: false,
      selectedSources: ["cooking_emissions"],
      locale: "en",
    });
    expect(aiRes.ok).toBe(true);
    expect(aiRes.aiGenerated).toBe(true);

    // /api/ai/indoor-air blocks unconsented profile fields and preserves fallback truthfulness when Gemini fails
    vi.spyOn(openMeteoAirQualityService, "getForecast").mockResolvedValue(delhiForecast);
    process.env.GEMINI_AI_ENABLED = "false";

    const unconsentedProfile: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      hasHepaPurifier: true,
      cookingPractice: "solid_fuel_nearby",
      storageConsentAccepted: true,
      aiProfileSharingConsentAccepted: false,
    };

    const routeRes = await indoorPost(
      new NextRequest("http://localhost:3000/api/ai/indoor-air", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          locale: "en",
          location: delhiLoc,
          profile: unconsentedProfile,
          roomFocus: "bedroom",
          roomSize: "compact_bedroom",
          cookingStyle: "lpg_gas",
          selectedSources: ["dust_accumulation", "poor_ventilation"],
        }),
      })
    );
    expect(routeRes.status).toBe(503);
    const body = (await routeRes.json()) as {
      ok: boolean;
      aiGenerated: boolean;
      fallbackData: { headline: string; cards: Array<{ title: string }> };
    };
    expect(body.ok).toBe(false);
    expect(body.aiGenerated).toBe(false);
    expect(body.fallbackData.cards.length).toBeGreaterThanOrEqual(3);
  });
});
