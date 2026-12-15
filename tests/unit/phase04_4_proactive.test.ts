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

import { POST as chatPost } from "@/app/api/ai/chat/route";
import { buildDeterministicChatFallback } from "@/lib/ai/fallbacks";
import { buildGeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { clearMemoryCacheForTests } from "@/lib/cache/memory-cache";
import { getDemoForecast, getDemoLocationById } from "@/lib/demo/air-quality-demo";
import { addActivityRecord } from "@/lib/impact/activity-tracker";
import { DEFAULT_ENVIRONMENTAL_GOALS } from "@/lib/impact/progress-engine";
import {
  applyProactiveCompletionTransition,
  applyProactiveDismissTransition,
  applyProactiveSnoozeTransition,
  evaluateProactiveRecommendations,
} from "@/lib/personalization/proactive-engine";
import {
  buildForecastBaselineSnapshot,
  DEFAULT_PROACTIVE_STATE,
  detectMaterialForecastShift,
  parseStoredIndoorSources,
  parseStoredProactiveState,
} from "@/lib/personalization/proactive-storage";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";
import { openMeteoAirQualityService } from "@/services/air-quality/open-meteo";
import type { AirQualityForecast, FamilyProfile } from "@/types/domain";

const ORIGINAL_ENV = { ...process.env };
const delhiLoc = getDemoLocationById("new-delhi");
const baseDelhiForecast = getDemoForecast("new-delhi");

function makeFreshForecast(overrides?: {
  usAqi?: number;
  hourlyAqis?: number[];
  isStale?: boolean;
  dataSourceType?: AirQualityForecast["provenance"]["dataSourceType"];
  modelTimestampIso?: string;
}): AirQualityForecast {
  const usAqi = overrides?.usAqi ?? 192;
  const hourlyList = overrides?.hourlyAqis ?? Array.from({ length: 48 }, (_, i) => {
    const h = (8 + i) % 24;
    if (h >= 12 && h <= 15) return Math.max(85, usAqi - 55);
    return usAqi;
  });

  const baseMs = Date.parse("2026-12-15T08:00:00.000Z");
  return {
    ...baseDelhiForecast,
    current: {
      ...baseDelhiForecast.current,
      timestampIso: overrides?.modelTimestampIso ?? "2026-12-15T08:00:00.000Z",
      usAqi,
      pollutants: { ...baseDelhiForecast.current.pollutants, pm25: 112 },
      subindices: {
        pm25: usAqi,
        pm10: Math.round(usAqi * 0.7),
        no2: 45,
        so2: 18,
        o3: 32,
        co: 20,
      },
    },
    hourly: hourlyList.map((aqi, idx) => ({
      timestampIso: new Date(baseMs + idx * 3_600_000).toISOString(),
      usAqi: aqi,
      europeanAqi: 70,
      pollutants: { ...baseDelhiForecast.current.pollutants, pm25: Math.round(aqi * 0.55) },
      subindices: { pm25: aqi, pm10: 60, no2: 30, so2: 12, o3: 25, co: 15 },
    })),
    provenance: {
      ...baseDelhiForecast.provenance,
      dataSourceType: overrides?.dataSourceType ?? "modeled",
      freshnessStatus: overrides?.isStale ? "stale" : "fresh",
      isStale: overrides?.isStale ?? false,
      modelTimestampIso: overrides?.modelTimestampIso ?? "2026-12-15T08:00:00.000Z",
      fetchedAtIso: "2026-12-15T08:05:00.000Z",
    },
    dominantPollutant: "pm25",
    dominantPollutantReason: "PM2.5 carries the highest US AQI subindex.",
  };
}

describe("Phase 4.4 — Deterministic Proactive Environmental Intelligence Engine", () => {
  beforeEach(() => {
    clearMemoryCacheForTests();
    process.env = { ...ORIGINAL_ENV };
    process.env.GEMINI_AI_ENABLED = "true";
    process.env.GEMINI_API_KEY = "AIzaSyFakePhase44TestKey1234567890";
    process.env.GEMINI_MODEL = "gemini-3.1-flash-lite";
    generateContentMock.mockReset();
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
    vi.restoreAllMocks();
  });

  test("triggers elevated outdoor, smart ventilation, commute CO2e, indoor action, and goal recommendations with transparent ranking", () => {
    const refDate = new Date("2026-12-15T09:00:00.000Z");
    const forecast = makeFreshForecast({ usAqi: 195 });
    const profile: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      primaryCommute: "car_petrol",
      dailyCommuteKm: 10,
      commuteDistanceBasis: "one_way",
      preferredOutdoorActivity: "running_jogging",
      hasHepaPurifier: false,
      cookingPractice: "lpg_gas",
      childrenCount: 1,
      storageConsentAccepted: true,
    };

    const bundle = evaluateProactiveRecommendations({
      profile,
      hasSavedProfile: true,
      forecast,
      activities: [],
      goals: {
        ...DEFAULT_ENVIRONMENTAL_GOALS,
        goalsConsentAccepted: true,
        weeklyIndoorActionsTarget: 3,
      },
      locale: "en",
      referenceDate: refDate,
    });

    expect(bundle.ready).toBe(true);
    expect(bundle.topRecommendation).not.toBeNull();
    expect(bundle.topRecommendation?.category).toBe("outdoor_pollution");
    expect(bundle.topRecommendation?.limitations).toMatch(/NOT guaranteed safe air/i);
    expect(bundle.topRecommendation?.limitations).toMatch(/distinct from CPCB NAQI/i);
    expect(bundle.topRecommendation?.supportingEvidence).toContain("PM25");

    // Ranking breakdown sums cleanly & descending priority score order preserved
    for (let i = 0; i < bundle.allActiveRecommendations.length; i++) {
      const rec = bundle.allActiveRecommendations[i];
      const b = rec.rankingBreakdown;
      expect(
        b.severityUrgency +
          b.freshnessConfidence +
          b.preferenceRelevance +
          b.practicalUsefulness +
          b.goalTimingBoost
      ).toBe(b.totalScore);
      expect(rec.dataSource).toMatch(/Open-Meteo|VayuWise|US EPA/i);
      expect(rec.expiryCondition.length).toBeGreaterThan(5);
      if (i > 0) {
        expect(bundle.allActiveRecommendations[i - 1].priorityScore).toBeGreaterThanOrEqual(
          rec.priorityScore
        );
      }
    }

    // Commute shift respects one_way doubling (10km -> 20km/day = 2.76 kg CO2e/day saved)
    const commuteRec = bundle.allActiveRecommendations.find(
      (r) => r.category === "personalized_commute"
    );
    expect(commuteRec).toBeDefined();
    expect(commuteRec?.quantifiedSavingsKgCo2e).toBe(2.76);
    expect(commuteRec?.whyRelevantNow).toContain("10 km one-way");
  });

  test("handles moderate brief ventilation window vs high-smog closing windows, and reacts cleanly to profile changes", () => {
    const refDate = new Date("2026-12-15T09:00:00.000Z");
    const moderateForecast = makeFreshForecast({
      usAqi: 72,
      hourlyAqis: Array.from({ length: 48 }, (_, i) => {
        const h = (8 + i) % 24;
        return h >= 11 && h <= 16 ? 58 : 78;
      }),
    });

    const moderateBundle = evaluateProactiveRecommendations({
      profile: {
        ...DEFAULT_FAMILY_PROFILE,
        preferredOutdoorActivity: "walking",
        ventilationPreference: "lower_aqi_windows",
      },
      forecast: moderateForecast,
      activities: [],
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      locale: "en",
      referenceDate: refDate,
    });

    const ventModerate = moderateBundle.allActiveRecommendations.find(
      (r) => r.category === "smart_ventilation"
    );
    expect(ventModerate?.practicalAction).toMatch(/10–15 min/i);
    expect(ventModerate?.limitations).toMatch(/does NOT measure indoor/i);

    // Changing profile to keep_sealed_high_aqi / HEPA changes proactive advice cleanly
    const highProfileBundle = evaluateProactiveRecommendations({
      profile: {
        ...DEFAULT_FAMILY_PROFILE,
        ventilationPreference: "keep_sealed_high_aqi",
        hasHepaPurifier: true,
        primaryCommute: "work_from_home",
        dailyCommuteKm: 0,
      },
      forecast: makeFreshForecast({ usAqi: 210 }),
      activities: [],
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      locale: "en",
      referenceDate: refDate,
    });

    expect(
      highProfileBundle.allActiveRecommendations.some(
        (r) => r.category === "personalized_commute"
      )
    ).toBe(false);
    const ventSealed = highProfileBundle.allActiveRecommendations.find(
      (r) => r.category === "smart_ventilation"
    );
    expect(ventSealed?.practicalAction).toMatch(/Keep exterior windows closed/i);
  });

  test("expires forecast-bound recommendations cleanly on stale/unavailable forecasts and past window expiry", () => {
    const refDate = new Date("2026-12-15T18:00:00.000Z");
    const staleForecast = makeFreshForecast({
      usAqi: 185,
      isStale: true,
      dataSourceType: "stale",
    });

    const staleBundle = evaluateProactiveRecommendations({
      profile: DEFAULT_FAMILY_PROFILE,
      forecast: staleForecast,
      activities: [],
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      locale: "en",
      referenceDate: refDate,
    });

    expect(staleBundle.contextSummary.isForecastStale).toBe(true);
    expect(
      staleBundle.allActiveRecommendations.some(
        (r) =>
          r.category === "outdoor_pollution" ||
          r.category === "smart_ventilation" ||
          r.category === "forecast_change"
      )
    ).toBe(false);
    expect(
      staleBundle.historyItems.some(
        (h) => h.category === "outdoor_pollution" && h.status === "expired"
      )
    ).toBe(true);

    // Unavailable null forecast suppresses forecast advice cleanly without inventing AQI
    const unavailableBundle = evaluateProactiveRecommendations({
      profile: DEFAULT_FAMILY_PROFILE,
      forecast: null,
      activities: [],
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      locale: "en",
      referenceDate: refDate,
    });
    expect(unavailableBundle.contextSummary.usAqi).toBeNull();
    expect(unavailableBundle.contextSummary.freshnessNote).toMatch(/unavailable/i);
  });

  test("manages lifecycle deduplication, completion sync, 24h dismiss cooldown, 4h snooze, and material forecast shift reactivation", () => {
    const t0 = new Date("2026-12-15T09:00:00.000Z");
    const initialForecast = makeFreshForecast({ usAqi: 175 });
    const profile: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      primaryCommute: "car_petrol",
      dailyCommuteKm: 20,
    };

    const initial = evaluateProactiveRecommendations({
      profile,
      forecast: initialForecast,
      activities: [],
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      locale: "en",
      referenceDate: t0,
    });

    const outdoorRec = initial.allActiveRecommendations.find(
      (r) => r.id === "proactive-outdoor-exertion"
    )!;
    const indoorRec = initial.allActiveRecommendations.find(
      (r) => r.category === "indoor_action"
    )!;
    const ventRec = initial.allActiveRecommendations.find(
      (r) => r.category === "smart_ventilation"
    )!;
    expect(outdoorRec).toBeDefined();
    expect(indoorRec).toBeDefined();
    expect(ventRec).toBeDefined();

    // 1. Mark indoor action completed in Activity Tracker -> omitted from pending queue immediately
    const actAdded = addActivityRecord([], {
      activityType: "indoor_air_action",
      title: indoorRec.title,
      dedupeKey: indoorRec.associatedDedupeKey!,
      completedAtIso: t0.toISOString(),
    }).records;

    // 2. Dismiss outdoor & snooze ventilation + save baseline
    let state = applyProactiveCompletionTransition(
      DEFAULT_PROACTIVE_STATE,
      indoorRec,
      t0.toISOString()
    );
    state = applyProactiveDismissTransition(state, outdoorRec, t0.getTime());
    state = applyProactiveSnoozeTransition(state, ventRec, t0.getTime(), 4);
    state = {
      ...state,
      lastBaseline: buildForecastBaselineSnapshot(
        initialForecast,
        null,
        t0.toISOString()
      ),
    };

    // Reevaluate 1h later on SAME stable forecast -> all 3 hidden from pending & placed in history
    const tPlus1h = new Date(t0.getTime() + 60 * 60 * 1000);
    const sameLater = evaluateProactiveRecommendations({
      profile,
      forecast: initialForecast,
      activities: actAdded,
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      proactiveState: state,
      locale: "en",
      referenceDate: tPlus1h,
    });
    expect(
      sameLater.allActiveRecommendations.some((r) => r.id === indoorRec.id)
    ).toBe(false);
    expect(
      sameLater.allActiveRecommendations.some((r) => r.id === outdoorRec.id)
    ).toBe(false);
    expect(
      sameLater.allActiveRecommendations.some((r) => r.id === ventRec.id)
    ).toBe(false);
    expect(sameLater.historyItems.some((h) => h.status === "completed")).toBe(true);
    expect(sameLater.historyItems.some((h) => h.status === "dismissed")).toBe(true);
    expect(sameLater.historyItems.some((h) => h.status === "snoozed")).toBe(true);

    // 3. Reevaluate 5h later -> snoozed ventilation resurfaces, dismissed stays suppressed in 24h cooldown
    const tPlus5h = new Date(t0.getTime() + 5 * 60 * 60 * 1000);
    const afterSnooze = evaluateProactiveRecommendations({
      profile,
      forecast: initialForecast,
      activities: actAdded,
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      proactiveState: state,
      locale: "en",
      referenceDate: tPlus5h,
    });
    expect(
      afterSnooze.allActiveRecommendations.some((r) => r.id === ventRec.id)
    ).toBe(true);
    expect(
      afterSnooze.allActiveRecommendations.some((r) => r.id === outdoorRec.id)
    ).toBe(false);

    // 4. Material forecast jump (175 -> 238, health band shifts + rising trend) triggers forecast_change & reactivates outdoor alert!
    const spikedForecast = makeFreshForecast({
      usAqi: 238,
      hourlyAqis: Array.from({ length: 48 }, (_, i) => 195 + Math.min(80, i * 3)),
      modelTimestampIso: "2026-12-15T12:00:00.000Z",
    });
    const shiftCheck = detectMaterialForecastShift(
      state.lastBaseline,
      buildForecastBaselineSnapshot(spikedForecast, null, tPlus1h.toISOString())
    );
    expect(shiftCheck.materialChanged).toBe(true);

    const spikedBundle = evaluateProactiveRecommendations({
      profile,
      forecast: spikedForecast,
      activities: actAdded,
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      proactiveState: state,
      locale: "en",
      referenceDate: tPlus1h,
    });
    expect(spikedBundle.contextSummary.materialShiftDetected).toBe(true);
    expect(
      spikedBundle.allActiveRecommendations.some(
        (r) => r.category === "forecast_change"
      )
    ).toBe(true);
    expect(
      spikedBundle.allActiveRecommendations.some((r) => r.id === outdoorRec.id)
    ).toBe(true);

    // 5. After 24h dismiss cooldown expires, dismissed rec can re-emerge even without forecast jump
    const tPlus25h = new Date(t0.getTime() + 25 * 60 * 60 * 1000);
    const afterCooldown = evaluateProactiveRecommendations({
      profile,
      forecast: initialForecast,
      activities: actAdded,
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      proactiveState: state,
      locale: "en",
      referenceDate: tPlus25h,
    });
    expect(
      afterCooldown.allActiveRecommendations.some((r) => r.id === outdoorRec.id)
    ).toBe(true);
  });

  test("recovers safely from corrupted storage and enforces server-side Gemini consent & fallback on /api/ai/chat", async () => {
    expect(parseStoredProactiveState("not-json{")).toEqual(DEFAULT_PROACTIVE_STATE);
    expect(parseStoredProactiveState(JSON.stringify({ version: 99 }))).toEqual(
      DEFAULT_PROACTIVE_STATE
    );
    expect(parseStoredIndoorSources("{bad")).toBeNull();

    const forecast = makeFreshForecast({ usAqi: 192 });
    vi.spyOn(openMeteoAirQualityService, "getForecast").mockResolvedValue(
      forecast
    );

    const validReplyJson = JSON.stringify({
      reply: "Stay indoors and delay jogging until afternoon.",
      recommendations: [],
      cautions: ["Modeled forecast only."],
      sourceIds: ["OPEN_METEO_AQ", "WHO_AQG_2021"],
      dataBasis: "Open-Meteo CAMS regional model",
      whyThisRecommendation: "Elevated ambient PM2.5 triggers indoor substitution.",
      disclaimer: "Informational environmental guidance only.",
    });

    // 1. Without aiProfileSharingConsentAccepted, proactiveDigest is stripped on server
    generateContentMock.mockResolvedValueOnce({ text: validReplyJson });
    const resUnconsented = await chatPost(
      new NextRequest("http://localhost:3000/api/ai/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          locale: "en",
          location: delhiLoc,
          message: "Explain today's alerts",
          profile: {
            ...DEFAULT_FAMILY_PROFILE,
            aiProfileSharingConsentAccepted: false,
          },
          proactiveDigest: {
            topTriggers: [
              {
                id: "proactive-outdoor-exertion",
                category: "outdoor_pollution",
                priority: "high",
                priorityScore: 86,
                title: "Reduce Outdoor Exertion in New Delhi",
                whyRelevantNow: "US AQI 192 exceeds threshold",
                supportingEvidence: "PM25 112 ug/m3",
                dataSource: "Open-Meteo",
                observationOrForecastTimestamp: "2026-12-15T08:00:00Z",
              },
            ],
          },
        }),
      })
    );
    expect(resUnconsented.status).toBe(200);
    const extractAgentPrompt = (callArg: unknown): string => {
      const c = (
        callArg as {
          contents?: string | Array<{ parts?: Array<{ text?: string }> }>;
        }
      )?.contents;
      if (typeof c === "string") return c;
      if (Array.isArray(c)) {
        return c
          .flatMap((turn) => turn.parts ?? [])
          .map((part) => part.text ?? "")
          .join("\n");
      }
      return "";
    };

    const unconsentedPrompt = extractAgentPrompt(
      generateContentMock.mock.calls[0]?.[0]
    );
    expect(unconsentedPrompt.length).toBeGreaterThan(20);
    expect(unconsentedPrompt).not.toContain("<verified_proactive_triggers>\n");
    expect(unconsentedPrompt).not.toContain("proactive-outdoor-exertion");

    // 2. With consent enabled, verified proactive triggers reach Gemini
    generateContentMock.mockReset();
    generateContentMock.mockResolvedValueOnce({ text: validReplyJson });
    await chatPost(
      new NextRequest("http://localhost:3000/api/ai/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          locale: "en",
          location: delhiLoc,
          message: "Explain why outdoor jogging was paused",
          profile: {
            ...DEFAULT_FAMILY_PROFILE,
            aiProfileSharingConsentAccepted: true,
          },
          proactiveDigest: {
            topTriggers: [
              {
                id: "proactive-outdoor-exertion",
                category: "outdoor_pollution",
                priority: "high",
                priorityScore: 86,
                title: "Reduce Outdoor Exertion in New Delhi",
                whyRelevantNow: "US AQI 192 exceeds threshold",
                supportingEvidence: "PM25 112 ug/m3",
                dataSource: "Open-Meteo",
                observationOrForecastTimestamp: "2026-12-15T08:00:00Z",
              },
            ],
            completedCount: 1,
          },
        }),
      })
    );
    const consentedPrompt = extractAgentPrompt(
      generateContentMock.mock.calls[0]?.[0]
    );
    expect(consentedPrompt).toContain("<verified_proactive_triggers>\n");
    expect(consentedPrompt).toContain("proactive-outdoor-exertion");

    // 3. Unconfigured Gemini fallback preserves honest aiGenerated: false & deterministic payload
    process.env.GEMINI_API_KEY = "";
    const fbRes = await chatPost(
      new NextRequest("http://localhost:3000/api/ai/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          locale: "en",
          location: delhiLoc,
          message: "Explain alerts",
        }),
      })
    );
    expect(fbRes.status).toBe(503);
    const fbJson = (await fbRes.json()) as {
      aiGenerated: boolean;
      fallbackData: { reply: string };
    };
    const expectedFb = buildDeterministicChatFallback(
      buildGeminiAirQualityContext(forecast, DEFAULT_FAMILY_PROFILE, "en"),
      "en"
    );
    expect(fbJson.aiGenerated).toBe(false);
    expect(fbJson.fallbackData.reply).toBe(expectedFb.reply);
  });
});
