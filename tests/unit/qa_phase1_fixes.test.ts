// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST as chatPost } from "@/app/api/ai/chat/route";
import { POST as planPost } from "@/app/api/ai/plan/route";
import { POST as sustainabilityPost } from "@/app/api/ai/sustainability/route";
import {
  buildDeterministicChatFallback,
  buildDeterministicDailyPlanFallback,
  buildDeterministicSustainabilityFallback,
} from "@/lib/ai/fallbacks";
import { aiDailyPlanResponseSchema } from "@/lib/ai/schemas";
import { applySustainabilitySafetyPolicy } from "@/lib/ai/safety";
import {
  executeToolCallsBatch,
  executeVayuToolCall,
  extractComparisonCities,
  normalizeCityLookupInput,
  type SingleToolExecutionOutcome,
} from "@/lib/ai/tools";
import { buildGeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { findRelativelyLowerExposureWindows } from "@/lib/air-quality/intelligence";
import { clearMemoryCacheForTests } from "@/lib/cache/memory-cache";
import { getDemoForecast } from "@/lib/demo/air-quality-demo";
import { compareTransportScenarios } from "@/lib/impact/transport-calculator";
import {
  buildNormalizedPersonalizationContext,
  computeRecommendationFingerprint,
} from "@/lib/personalization/engine";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";
import { openMeteoAirQualityService } from "@/services/air-quality/open-meteo";
import {
  generateStructuredWithGemini,
  runGeminiChat,
} from "@/services/gemini/gemini-service";
import type { AirQualityForecast, GeoLocation } from "@/types/domain";
import { z } from "zod";

const ORIGINAL_ENV = { ...process.env };
const baseDelhi = getDemoForecast("new-delhi");

const DELHI_LOC: GeoLocation = {
  id: "1261481",
  name: "New Delhi",
  region: "Delhi",
  country: "India",
  countryCode: "IN",
  latitude: 28.6139,
  longitude: 77.209,
  timezone: "Asia/Kolkata",
};

const NOIDA_LOC: GeoLocation = {
  id: "7279746",
  name: "Noida",
  region: "Uttar Pradesh",
  country: "India",
  countryCode: "IN",
  latitude: 28.5355,
  longitude: 77.391,
  timezone: "Asia/Kolkata",
};

function makeCityForecast(loc: GeoLocation, usAqi: number): AirQualityForecast {
  return {
    ...baseDelhi,
    location: loc,
    current: {
      ...baseDelhi.current,
      usAqi,
      pollutants: { ...baseDelhi.current.pollutants, pm25: Math.round(usAqi * 0.45) },
    },
    hourly: baseDelhi.hourly.map((pt, idx) => ({
      ...pt,
      timestampIso: new Date(Date.parse("2027-02-01T06:00:00+05:30") + idx * 3_600_000).toISOString(),
      usAqi: idx === 7 || idx === 8 ? Math.max(162, usAqi - 35) : usAqi,
    })),
    provenance: {
      ...baseDelhi.provenance,
      dataSourceType: "modeled",
      isStale: false,
      freshnessStatus: "fresh",
    },
  };
}

describe("Phase 1 QA-Driven Bug Fixes — Backend & Engine Regression Suite", () => {
  beforeEach(() => {
    clearMemoryCacheForTests();
    process.env = { ...ORIGINAL_ENV };
    process.env.GEMINI_AI_ENABLED = "true";
    process.env.GEMINI_API_KEY = "AIzaSyFakeQaPhase1Key1234567890";
    process.env.GEMINI_MODEL = "gemini-3.1-flash-lite";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  test("Bug #1: normalizes temporal modifiers and deduplicates Delhi vs Delhi now into 2 verified lookups", async () => {
    expect(normalizeCityLookupInput("Delhi now")).toBe("Delhi");
    expect(normalizeCityLookupInput("in Noida currently")).toBe("Noida");
    expect(normalizeCityLookupInput("Bengaluru today")).toBe("Bengaluru");
    expect(normalizeCityLookupInput("right now")).toBe("");

    expect(
      extractComparisonCities("Compare air quality in Delhi now and Noida today")
    ).toEqual(["Delhi", "Noida"]);

    const searchSpy = vi.fn(async (q: string) => {
      const lower = q.toLowerCase();
      if (lower.includes("noida")) return [NOIDA_LOC];
      if (lower.includes("delhi")) return [DELHI_LOC];
      return [];
    });
    const forecastSpy = vi.fn(async (loc: GeoLocation) =>
      loc.id === NOIDA_LOC.id ? makeCityForecast(NOIDA_LOC, 174) : makeCityForecast(DELHI_LOC, 188)
    );

    const ctx = buildGeminiAirQualityContext(makeCityForecast(DELHI_LOC, 188), DEFAULT_FAMILY_PROFILE, "en");
    const singleOutcome = await executeVayuToolCall({
      call: { id: "norm-1", name: "lookup_city_air_quality", args: { city: "Noida currently" } },
      agentContext: {
        context: ctx,
        location: DELHI_LOC,
        locale: "en",
        deps: {
          geocodingService: { searchLocations: searchSpy },
          airQualityService: {
            getForecast: forecastSpy,
            getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
          },
        },
      },
    });
    expect(singleOutcome.record.status).toBe("success");
    expect(searchSpy).toHaveBeenCalledWith("Noida", 3, expect.anything());

    searchSpy.mockClear();
    const cache = new Map<string, SingleToolExecutionOutcome>();
    const batch = await executeToolCallsBatch({
      calls: [
        { id: "c1", name: "lookup_city_air_quality", args: { city: "Delhi" } },
        { id: "c2", name: "lookup_city_air_quality", args: { city: "Delhi now" } },
        { id: "c3", name: "lookup_city_air_quality", args: { city: "New Delhi" } },
        { id: "c4", name: "lookup_city_air_quality", args: { city: "Noida today" } },
      ],
      agentContext: {
        context: ctx,
        location: DELHI_LOC,
        locale: "en",
        deps: {
          geocodingService: { searchLocations: searchSpy },
          airQualityService: {
            getForecast: forecastSpy,
            getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
          },
        },
      },
      executedCache: cache,
      remainingCallBudget: 5,
    });
    // Canonicalized cache keys prevent calling Open-Meteo multiple times for Delhi aliases
    expect(batch.newExecutions).toBe(2);
    expect(batch.outcomes.filter((o) => !o.deduplicated)).toHaveLength(2);
  });

  test("Bug #2: retries transient 503 UPSTREAM_ERROR with bounded backoff and never retries 401/403/429", async () => {
    const simpleSchema = z.object({ ok: z.boolean() });
    let transientAttempts = 0;
    const recovered = await generateStructuredWithGemini({
      schema: simpleSchema,
      systemInstruction: "sys",
      userPrompt: "test",
      retryDelayMs: 0,
      clientFactory: () =>
        ({
          models: {
            generateContent: async () => {
              transientAttempts += 1;
              if (transientAttempts === 1) {
                throw new Error("503 UNAVAILABLE temporary demand spike");
              }
              return { text: JSON.stringify({ ok: true }) };
            },
          },
        }) as never,
    });
    expect(recovered.ok).toBe(true);
    expect(transientAttempts).toBe(2);

    // Permanent permission/auth failure fails immediately on first call
    let authAttempts = 0;
    const authFail = await generateStructuredWithGemini({
      schema: simpleSchema,
      systemInstruction: "sys",
      userPrompt: "test",
      retryDelayMs: 0,
      clientFactory: () =>
        ({
          models: {
            generateContent: async () => {
              authAttempts += 1;
              throw new Error("403 PERMISSION_DENIED AIzaSyHiddenLeakKey12345");
            },
          },
        }) as never,
    });
    expect(authFail.ok).toBe(false);
    expect(authFail.errorCode).toBe("INVALID_API_KEY");
    expect(authFail.message).not.toContain("AIzaSy");
    expect(authAttempts).toBe(1);

    // Chat agent recovers on transient 503 during tool turn without switching off primary prematurely
    let chatCalls = 0;
    const chatRes = await runGeminiChat({
      context: buildGeminiAirQualityContext(makeCityForecast(DELHI_LOC, 180), DEFAULT_FAMILY_PROFILE, "en"),
      location: DELHI_LOC,
      message: "Should we ventilate today?",
      history: [],
      locale: "en",
      retryDelayMs: 0,
      clientFactory: () =>
        ({
          models: {
            generateContent: async () => {
              chatCalls += 1;
              if (chatCalls === 1) {
                throw new Error("503 UNAVAILABLE upstream connection reset");
              }
              return {
                text: JSON.stringify(buildDeterministicChatFallback(
                  buildGeminiAirQualityContext(makeCityForecast(DELHI_LOC, 180), DEFAULT_FAMILY_PROFILE, "en"),
                  "en",
                  "Should we ventilate today?"
                )),
              };
            },
          },
        }) as never,
    });
    expect(chatRes.ok).toBe(true);
    expect(chatCalls).toBe(2);
  });

  test("Bug #3: Daily Plan fallback preserves scheduleNote and produces valid EN/HI schedules", async () => {
    const forecast = makeCityForecast(DELHI_LOC, 190);
    const ctx = buildGeminiAirQualityContext(forecast, DEFAULT_FAMILY_PROFILE, "en");
    const planEn = buildDeterministicDailyPlanFallback(
      ctx,
      "en",
      "School drop 8am, office commute 9am, gym 6pm"
    );
    expect(aiDailyPlanResponseSchema.safeParse(planEn).success).toBe(true);
    expect(planEn.personalizationBasis).toContain("School drop 8am");
    expect(
      planEn.slots.some((s) => s.whatToDo.includes("School drop 8am"))
    ).toBe(true);

    const ctxHi = buildGeminiAirQualityContext(forecast, DEFAULT_FAMILY_PROFILE, "hi");
    const planHi = buildDeterministicDailyPlanFallback(ctxHi, "hi", "सुबह 8 बजे स्कूल");
    expect(aiDailyPlanResponseSchema.safeParse(planHi).success).toBe(true);
    expect(planHi.personalizationBasis).toContain("सुबह 8 बजे स्कूल");
    // Hindi plan slots should actually be localized, not English boilerplate
    expect(planHi.slots[0]?.whatToDo).toMatch(/[\u0900-\u097F]/);

    // Route integration check with Gemini disabled preserves scheduleNote in fallbackData
    process.env.GEMINI_AI_ENABLED = "false";
    const req = new NextRequest("http://localhost:3000/api/ai/plan", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
      body: JSON.stringify({
        locale: "en",
        location: DELHI_LOC,
        scheduleNote: "University lecture 9am and evening transit 7pm",
      }),
    });
    const res = await planPost(req);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { fallbackData: { personalizationBasis: string } };
    expect(body.fallbackData.personalizationBasis).toContain("University lecture 9am");
  });

  test("Bug #4: Chat fallback branches by kitchen cooking, commute, and outdoor activity intents", async () => {
    const ctx = buildGeminiAirQualityContext(makeCityForecast(DELHI_LOC, 185), DEFAULT_FAMILY_PROFILE, "en");

    const kitchen = buildDeterministicChatFallback(
      ctx,
      "en",
      "How do I protect my kitchen from cooking oil smoke?"
    );
    expect(kitchen.reply.toLowerCase()).toContain("cooking");
    expect(kitchen.reply.toLowerCase()).toContain("exhaust");
    expect(kitchen.recommendations[0]?.category).toBe("kitchen_ventilation");

    const commute = buildDeterministicChatFallback(
      ctx,
      "en",
      "What is the best daily commute mode for office travel?"
    );
    expect(commute.reply.toLowerCase()).toContain("commute");
    expect(commute.reply.toLowerCase()).toContain("metro");
    expect(commute.recommendations[0]?.category).toBe("commute_protection");

    const outdoor = buildDeterministicChatFallback(
      ctx,
      "en",
      "When should I go for an outdoor walk today?"
    );
    expect(outdoor.reply).toContain("Asia/Kolkata");
    expect(outdoor.reply).toMatch(/Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Jan/);
    expect(outdoor.reply).toContain("US AQI");
    expect(outdoor.reply.toLowerCase()).toMatch(/not.*safe air/);

    process.env.GEMINI_AI_ENABLED = "false";
    const req = new NextRequest("http://localhost:3000/api/ai/chat", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
      body: JSON.stringify({
        message: "How to clear kitchen fumes while cooking?",
        history: [],
        locale: "en",
        location: DELHI_LOC,
      }),
    });
    const res = await chatPost(req);
    const json = (await res.json()) as { fallbackData: { reply: string } };
    expect(json.fallbackData.reply.toLowerCase()).toContain("kitchen");
  });

  test("Bug #5: High-AQI exposure window keeps lowest date, timezone, modeled AQI, and non-safe notice visible", async () => {
    const highSmogForecast = makeCityForecast(DELHI_LOC, 215);
    const analysis = findRelativelyLowerExposureWindows(highSmogForecast.hourly, 2, 24, {
      timezone: "Asia/Kolkata",
      profile: DEFAULT_FAMILY_PROFILE,
    });
    expect(analysis.available).toBe(true);
    expect(analysis.practicalWindow).toBeNull();
    expect(analysis.lowestDaytimeWindow).not.toBeNull();
    expect(analysis.practicalWindowNoteEn).toContain("1 Feb");
    expect(analysis.practicalWindowNoteEn).toContain("Asia/Kolkata");
    expect(analysis.practicalWindowNoteEn).toContain("180");
    expect(analysis.practicalWindowNoteEn).toContain("not safe air");

    const toolRes = await executeVayuToolCall({
      call: { id: "w-high", name: "find_practical_low_exposure_window", args: { horizonHours: 24, windowHours: 2 } },
      agentContext: {
        context: buildGeminiAirQualityContext(highSmogForecast, DEFAULT_FAMILY_PROFILE, "en"),
        location: DELHI_LOC,
        forecast: highSmogForecast,
        locale: "en",
      },
    });
    expect(toolRes.record.status).toBe("success");
    expect(toolRes.record.summary).toContain("1 Feb");
    expect(toolRes.record.summary).toContain("Asia/Kolkata");
    expect(toolRes.record.summary).toContain("180");
    expect(toolRes.record.summary).toContain("not guaranteed safe air");
  });

  test("Bug #6: One-way distance 10 km normalizes consistently to 20 km/day in engine labels, fingerprint & CO2e math", () => {
    const oneWayProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      primaryCommute: "car_petrol" as const,
      dailyCommuteKm: 10,
      commuteDistanceBasis: "one_way" as const,
    };
    const roundTripProfile = {
      ...oneWayProfile,
      dailyCommuteKm: 20,
      commuteDistanceBasis: "round_trip" as const,
    };

    const normOneWay = buildNormalizedPersonalizationContext({
      profile: oneWayProfile,
      location: DELHI_LOC,
      locale: "en",
    });
    expect(normOneWay.transportationPreferences.effectiveRoundTripKm).toBe(20);
    expect(normOneWay.appliedPreferenceLabels.join(" ")).toContain("20 km/day");
    expect(normOneWay.appliedPreferenceLabels.join(" ")).toContain("10 km one-way");

    const expectedBaseline = compareTransportScenarios({
      baseline: {
        mode: "car_petrol",
        roundTripDistanceKm: 20,
        travelDaysPerWeek: oneWayProfile.commuteDaysPerWeek ?? 5,
        workingWeeksPerYear: oneWayProfile.workingWeeksPerYear ?? 48,
        occupancy: oneWayProfile.vehicleOccupancy ?? 1,
      },
      alternative: {
        mode: "metro_rail",
        roundTripDistanceKm: 20,
        travelDaysPerWeek: oneWayProfile.commuteDaysPerWeek ?? 5,
        workingWeeksPerYear: oneWayProfile.workingWeeksPerYear ?? 48,
      },
    }).baseline.annualKgCo2e;

    expect(normOneWay.transportationPreferences.estimatedAnnualBaselineKgCo2e).toBeCloseTo(
      expectedBaseline,
      2
    );

    const fpOneWay = computeRecommendationFingerprint(DELHI_LOC, oneWayProfile, "en");
    const fpSameRawRoundTrip = computeRecommendationFingerprint(
      DELHI_LOC,
      { ...oneWayProfile, commuteDistanceBasis: "round_trip" },
      "en"
    );
    expect(fpOneWay).not.toBe(fpSameRawRoundTrip);
    expect(
      buildNormalizedPersonalizationContext({ profile: roundTripProfile, location: DELHI_LOC, locale: "en" })
        .transportationPreferences.estimatedAnnualBaselineKgCo2e
    ).toBeCloseTo(expectedBaseline, 2);
  });

  test("Bug #7: Green Choices enforces focus category filtering and rejects unsubstantiated free labels", async () => {
    const ctx = buildGeminiAirQualityContext(makeCityForecast(DELHI_LOC, 140), DEFAULT_FAMILY_PROFILE, "en");

    const commuteFallback = buildDeterministicSustainabilityFallback(ctx, "daily_commute", "en");
    expect(commuteFallback.alternatives.length).toBeGreaterThan(0);
    expect(commuteFallback.alternatives.every((a) => a.domain === "daily_commute")).toBe(true);

    // Mixed household/exercise recommendations & false "free" metro/purifier are filtered/reclassified
    const audited = applySustainabilitySafetyPolicy(
      {
        headline: "Commute ideas",
        healthPriorityNote: "Stay protected",
        dataBasis: "Open-Meteo",
        alternatives: [
          {
            id: "comm-metro",
            domain: "daily_commute",
            currentActivity: "Petrol car",
            suggestedAlternative: "Switch to metro rail daily.",
            feasibility: "high",
            relativeCost: "free", // FALSE: metro requires fare
            qualitativeEnvironmentalBenefit: "Lower congestion",
            healthAndPracticalTradeOff: "Enclosed cabin",
            sourceIds: ["INDIA_GHG_TRANSPORT"],
            whyThisRecommendation: "Good commute",
          },
          {
            id: "comm-jog-mix",
            domain: "daily_commute",
            currentActivity: "Daily commute",
            suggestedAlternative: "Do indoor exercise and morning yoga instead of car use.",
            feasibility: "medium",
            relativeCost: "free",
            qualitativeEnvironmentalBenefit: "Zero fuel",
            healthAndPracticalTradeOff: "Requires flexibility",
            sourceIds: ["WHO_AQG_2021"],
            whyThisRecommendation: "Mixed activity",
          },
          {
            id: "off-domain-waste",
            domain: "waste_practices",
            currentActivity: "Leaves",
            suggestedAlternative: "Avoid open burning.",
            feasibility: "high",
            relativeCost: "free",
            qualitativeEnvironmentalBenefit: "Zero local smoke",
            healthAndPracticalTradeOff: "Requires bin sorting",
            sourceIds: ["NCDC_INDIA"],
            whyThisRecommendation: "Not commute domain",
          },
        ],
        sourceIds: ["INDIA_GHG_TRANSPORT"],
        disclaimer: "Info only",
      },
      ctx,
      "en",
      "daily_commute"
    );

    expect(audited.data.alternatives).toHaveLength(1);
    expect(audited.data.alternatives[0]?.id).toBe("comm-metro");
    expect(audited.data.alternatives[0]?.relativeCost).toBe("low_cost");
    expect(audited.report.violations).toContain("off_category_sustainability_item");
    expect(audited.report.violations).toContain("unsubstantiated_free_cost_label");

    process.env.GEMINI_AI_ENABLED = "false";
    const req = new NextRequest("http://localhost:3000/api/ai/sustainability", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
      body: JSON.stringify({
        locale: "en",
        location: DELHI_LOC,
        focusArea: "school_college_travel",
      }),
    });
    const res = await sustainabilityPost(req);
    const body = (await res.json()) as {
      fallbackData: { alternatives: { domain: string }[] };
    };
    expect(body.fallbackData.alternatives.every((a) => a.domain === "school_college_travel")).toBe(
      true
    );
  });
});
