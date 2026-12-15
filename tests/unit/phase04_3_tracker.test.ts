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

import { POST as impactPost } from "@/app/api/ai/impact/route";
import { buildDeterministicImpactFallback } from "@/lib/ai/fallbacks";
import { buildGeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { clearMemoryCacheForTests } from "@/lib/cache/memory-cache";
import { getDemoForecast, getDemoLocationById } from "@/lib/demo/air-quality-demo";
import {
  addActivityRecord,
  getActivityAuditMetadata,
  parseStoredActivities,
  parseStoredComparisonHistory,
  parseStoredGoals,
  removeActivityRecord,
  summarizeActivities,
} from "@/lib/impact/activity-tracker";
import {
  computeSustainabilityProgressScore,
  DEFAULT_ENVIRONMENTAL_GOALS,
  deriveAchievementMilestones,
  evaluateEnvironmentalGoals,
  generateMonthlyEnvironmentalReport,
} from "@/lib/impact/progress-engine";
import { compareTransportScenarios } from "@/lib/impact/transport-calculator";
import {
  DEFAULT_FAMILY_PROFILE,
  resolveEffectiveRoundTripKm,
} from "@/lib/personalization/profile-storage";
import { openMeteoAirQualityService } from "@/services/air-quality/open-meteo";
import type { ActivityLogRecord, FamilyProfile } from "@/types/domain";

const ORIGINAL_ENV = { ...process.env };
const delhiLoc = getDemoLocationById("new-delhi");
const delhiForecast = getDemoForecast("new-delhi");

describe("Phase 4.3 — Environmental Impact Tracker, Score, Goals & Monthly Report", () => {
  beforeEach(() => {
    clearMemoryCacheForTests();
    process.env = { ...ORIGINAL_ENV };
    process.env.GEMINI_AI_ENABLED = "true";
    process.env.GEMINI_API_KEY = "AIzaSyFakePhase43TestKey1234567890";
    process.env.GEMINI_MODEL = "gemini-3.1-flash-lite";
    generateContentMock.mockReset();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  test("preserves deterministic transport emissions math, respects one_way doubling, prevents duplicates, and attaches audit metadata", () => {
    const profileOneWay: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      primaryCommute: "car_petrol",
      dailyCommuteKm: 10,
      commuteDistanceBasis: "one_way",
    };
    const effectiveKm = resolveEffectiveRoundTripKm(profileOneWay);
    expect(effectiveKm).toBe(20);

    const comp = compareTransportScenarios({
      baseline: {
        mode: "car_petrol",
        roundTripDistanceKm: effectiveKm,
        travelDaysPerWeek: 5,
        workingWeeksPerYear: 48,
        occupancy: 1,
      },
      alternative: {
        mode: "metro_rail",
        roundTripDistanceKm: effectiveKm,
        travelDaysPerWeek: 5,
        workingWeeksPerYear: 48,
        occupancy: 1,
      },
    });
    expect(comp.avoidedAnnualKgCo2e).toBeCloseTo(662.4, 2);

    const nowIso = "2026-12-15T10:00:00.000Z";
    const firstAdd = addActivityRecord([], {
      activityType: "used_public_transport",
      title: "Took Metro instead of petrol car",
      dedupeKey: "swap:car_petrol->metro:20",
      completedAtIso: nowIso,
      baselineMode: "car_petrol",
      alternativeMode: "metro_rail",
      distanceKm: effectiveKm,
      distanceBasis: "one_way",
      occupancy: 1,
    });
    expect(firstAdd.added).toBe(true);
    expect(firstAdd.record?.status).toBe("completed");
    expect(firstAdd.record?.distanceBasis).toBe("one_way");
    expect(firstAdd.record?.calculatedSavingsKgCo2e).toBeCloseTo(2.76, 2);
    expect(firstAdd.record?.evidenceSummary).toContain("one_way");
    expect(firstAdd.record?.limitations).toMatch(/does NOT measure ambient AQI/i);

    // Duplicate on same dateKey must be blocked cleanly
    const dupAdd = addActivityRecord(firstAdd.records, {
      activityType: "used_public_transport",
      title: "Took Metro instead of petrol car",
      dedupeKey: "swap:car_petrol->metro:20",
      completedAtIso: nowIso,
      baselineMode: "car_petrol",
      alternativeMode: "metro_rail",
      distanceKm: effectiveKm,
    });
    expect(dupAdd.added).toBe(false);
    expect(dupAdd.records).toHaveLength(1);

    // Non-transport categories log null CO2e and preserve qualitative audit metadata
    const outdoorAdd = addActivityRecord(firstAdd.records, {
      activityType: "outdoor_exposure_action",
      title: "Shifted run to lower-AQI afternoon window",
      dedupeKey: "outdoor:shift-run",
      completedAtIso: nowIso,
    });
    expect(outdoorAdd.added).toBe(true);
    expect(outdoorAdd.record?.calculatedSavingsKgCo2e).toBeNull();
    const auditHi = getActivityAuditMetadata(outdoorAdd.record!, "hi");
    expect(auditHi.limitations).toMatch(/[\u0900-\u097F]/);

    // Summary & deletion remove record impact immediately
    const sumBeforeDelete = summarizeActivities(
      outdoorAdd.records,
      new Date("2026-12-15T12:00:00.000Z")
    );
    expect(sumBeforeDelete.totalRecords).toBe(2);
    expect(sumBeforeDelete.dailySavingsKgCo2e).toBeCloseTo(2.76, 2);

    const afterDelete = removeActivityRecord(
      outdoorAdd.records,
      firstAdd.record!.id
    );
    const sumAfterDelete = summarizeActivities(
      afterDelete,
      new Date("2026-12-15T12:00:00.000Z")
    );
    expect(sumAfterDelete.dailySavingsKgCo2e).toBe(0);
    expect(sumAfterDelete.totalRecords).toBe(1);
  });

  test("computes documented Sustainability Score fairly without penalizing remote/zero-commute profiles", () => {
    const refDate = new Date("2026-12-15T12:00:00.000Z");
    const indoorOnlyProfile = {
      primaryCommute: "work_from_home" as const,
      dailyCommuteKm: 0,
    };

    const records: ActivityLogRecord[] = [
      ...addActivityRecord([], {
        activityType: "indoor_air_action",
        title: "Ran range exhaust only while cooking",
        dedupeKey: "in-1",
        completedAtIso: "2026-12-14T10:00:00.000Z",
      }).records,
      ...addActivityRecord([], {
        activityType: "ventilation_practice",
        title: "Sealed gaps during morning smog",
        dedupeKey: "in-2",
        completedAtIso: "2026-12-14T11:00:00.000Z",
      }).records,
      ...addActivityRecord([], {
        activityType: "daily_planner_action",
        title: "Completed midday indoor workout",
        dedupeKey: "in-3",
        completedAtIso: "2026-12-15T09:00:00.000Z",
      }).records,
    ];

    const scoreRemote = computeSustainabilityProgressScore({
      records,
      profile: indoorOnlyProfile,
      referenceDate: refDate,
      locale: "en",
    });

    // Transport category is excluded cleanly so remote user denominator is 60, not 100
    const transportCat = scoreRemote.categories.find(
      (c) => c.categoryKey === "transport"
    )!;
    expect(transportCat.applicable).toBe(false);
    expect(transportCat.maxPoints).toBe(0);
    expect(scoreRemote.applicableMaxPoints).toBe(60);
    expect(scoreRemote.earnedPoints).toBe(25);
    expect(scoreRemote.percentage).toBe(42);
    expect(scoreRemote.limitationNote).toMatch(/does NOT measure ambient or indoor AQI/i);
  });

  test("evaluates goals, derives real achievement milestones, and enforces prior-month comparability in monthly reports", () => {
    const refDate = new Date("2026-12-15T12:00:00.000Z");

    let recs: ActivityLogRecord[] = [];
    for (const day of ["11", "12", "13"]) {
      recs = addActivityRecord(recs, {
        activityType: "used_public_transport",
        title: `Metro trip Dec ${day}`,
        dedupeKey: `metro-${day}`,
        completedAtIso: `2026-12-${day}T09:00:00.000Z`,
        baselineMode: "car_petrol",
        alternativeMode: "metro_rail",
        distanceKm: 20,
      }).records;
    }

    const goalsProgress = evaluateEnvironmentalGoals({
      goals: {
        ...DEFAULT_ENVIRONMENTAL_GOALS,
        weeklyCommuteDaysTarget: 3,
        monthlyCo2eTargetKg: 25,
      },
      records: recs,
      referenceDate: refDate,
      locale: "en",
    });

    const commuteGoal = goalsProgress.find((g) => g.key === "weekly_commute")!;
    expect(commuteGoal.completed).toBe(true);
    expect(commuteGoal.currentValue).toBe(3);
    expect(commuteGoal.remaining).toBe(0);

    const co2Goal = goalsProgress.find((g) => g.key === "monthly_co2e")!;
    expect(co2Goal.completed).toBe(false);
    expect(co2Goal.currentValue).toBeCloseTo(8.3, 1);
    expect(co2Goal.remaining).toBeGreaterThan(15);

    const milestones = deriveAchievementMilestones({
      records: recs,
      goalProgress: goalsProgress,
      locale: "en",
    });
    expect(milestones.some((m) => m.id === "ms-3-commutes")).toBe(true);
    expect(milestones.some((m) => m.id === "ms-goal-weekly_commute")).toBe(true);

    // Without enough prior-month (2026-11) data (< 2 records), comparison stays insufficient
    const decReportNoHistory = generateMonthlyEnvironmentalReport({
      monthKey: "2026-12",
      records: recs,
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      profile: DEFAULT_FAMILY_PROFILE,
      referenceDate: refDate,
      locale: "en",
    });
    expect(decReportNoHistory.comparisonStatus).toBe("insufficient_prior_data");
    expect(decReportNoHistory.previousMonthCo2eSavedKg).toBeNull();
    expect(decReportNoHistory.comparisonSummary).toMatch(/Insufficient historical data/i);

    // Adding 2 genuine prior-month records makes 2026-11 vs 2026-12 comparable cleanly
    recs = addActivityRecord(recs, {
      activityType: "used_public_transport",
      title: "Nov Metro 1",
      dedupeKey: "nov-1",
      completedAtIso: "2026-11-10T09:00:00.000Z",
      baselineMode: "car_petrol",
      alternativeMode: "metro_rail",
      distanceKm: 20,
    }).records;
    recs = addActivityRecord(recs, {
      activityType: "used_public_transport",
      title: "Nov Metro 2",
      dedupeKey: "nov-2",
      completedAtIso: "2026-11-18T09:00:00.000Z",
      baselineMode: "car_petrol",
      alternativeMode: "metro_rail",
      distanceKm: 20,
    }).records;

    const decReportComparable = generateMonthlyEnvironmentalReport({
      monthKey: "2026-12",
      records: recs,
      goals: DEFAULT_ENVIRONMENTAL_GOALS,
      profile: DEFAULT_FAMILY_PROFILE,
      referenceDate: refDate,
      locale: "en",
    });
    expect(decReportComparable.comparisonStatus).toBe("comparable");
    expect(decReportComparable.previousMonthActionsCount).toBe(2);
    expect(decReportComparable.previousMonthCo2eSavedKg).toBeCloseTo(5.52, 2);
  });

  test("recovers safely from corrupted storage JSON and enforces Gemini sharing consent on /api/ai/impact progressSummary", async () => {
    expect(parseStoredActivities("{corrupt-json")).toEqual([]);
    expect(parseStoredComparisonHistory("[]")).toEqual([]);
    expect(parseStoredComparisonHistory("{bad")).toEqual([]);
    expect(parseStoredGoals("{bad", DEFAULT_ENVIRONMENTAL_GOALS)).toEqual(
      DEFAULT_ENVIRONMENTAL_GOALS
    );
    expect(
      parseStoredGoals(
        JSON.stringify({ weeklyCommuteDaysTarget: 99 }),
        DEFAULT_ENVIRONMENTAL_GOALS
      )
    ).toEqual(DEFAULT_ENVIRONMENTAL_GOALS);

    vi.spyOn(openMeteoAirQualityService, "getForecast").mockResolvedValue(delhiForecast);
    const ctx = buildGeminiAirQualityContext(delhiForecast, DEFAULT_FAMILY_PROFILE, "en");
    const comp = compareTransportScenarios({
      baseline: {
        mode: "car_petrol",
        roundTripDistanceKm: 20,
        travelDaysPerWeek: 5,
        workingWeeksPerYear: 48,
        occupancy: 1,
      },
      alternative: {
        mode: "metro_rail",
        roundTripDistanceKm: 20,
        travelDaysPerWeek: 5,
        workingWeeksPerYear: 48,
        occupancy: 1,
      },
    });
    const fallbackData = buildDeterministicImpactFallback(ctx, comp, "en");

    // 1. Without aiProfileSharingConsentAccepted, server omits progressSummary from Gemini prompt
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        headline: "Car to Metro comparison",
        whatItMeans: fallbackData.whatItMeans,
        practicalTradeOffs: fallbackData.practicalTradeOffs,
        exposureVsClimateNote: fallbackData.exposureVsClimateNote,
        nextSteps: fallbackData.nextSteps,
        whyThisRecommendation: fallbackData.whyThisRecommendation,
        dataBasis: fallbackData.dataBasis,
        sourceIds: fallbackData.sourceIds,
        disclaimer: fallbackData.disclaimer,
      }),
    });

    await impactPost(
      new NextRequest("http://localhost:3000/api/ai/impact", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({
          locale: "en",
          location: delhiLoc,
          profile: { ...DEFAULT_FAMILY_PROFILE, aiProfileSharingConsentAccepted: false },
          baseline: comp.baseline,
          alternative: comp.alternative,
          progressSummary: {
            scorePercentage: 77,
            completedActionsCount: 9,
            achievedMonthlyCo2eKg: 19.4,
            goalsMetCount: 2,
            comparisonStatus: "comparable",
          },
        }),
      })
    );

    const rawUnconsentedContents = (
      generateContentMock.mock.calls[0]?.[0] as
        | { contents?: string | Array<{ parts?: Array<{ text?: string }> }> }
        | undefined
    )?.contents;
    const promptUnconsented =
      typeof rawUnconsentedContents === "string"
        ? rawUnconsentedContents
        : rawUnconsentedContents?.[0]?.parts?.[0]?.text ?? "";
    expect(promptUnconsented.length).toBeGreaterThan(20);
    expect(promptUnconsented).not.toContain("<verified_progress_snapshot>\n");
    expect(promptUnconsented).not.toContain('"scorePercentage": 77');

    // 2. With aiProfileSharingConsentAccepted === true, verified progress snapshot reaches Gemini cleanly
    generateContentMock.mockReset();
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        headline: "Car to Metro progress summary",
        whatItMeans: fallbackData.whatItMeans,
        practicalTradeOffs: fallbackData.practicalTradeOffs,
        exposureVsClimateNote: fallbackData.exposureVsClimateNote,
        nextSteps: fallbackData.nextSteps,
        whyThisRecommendation: fallbackData.whyThisRecommendation,
        dataBasis: fallbackData.dataBasis,
        sourceIds: fallbackData.sourceIds,
        disclaimer: fallbackData.disclaimer,
      }),
    });

    await impactPost(
      new NextRequest("http://localhost:3000/api/ai/impact", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({
          locale: "en",
          location: delhiLoc,
          profile: { ...DEFAULT_FAMILY_PROFILE, aiProfileSharingConsentAccepted: true },
          baseline: {
            mode: "car_petrol",
            roundTripDistanceKm: 20,
            travelDaysPerWeek: 5,
            workingWeeksPerYear: 48,
            occupancy: 1,
          },
          alternative: {
            mode: "metro_rail",
            roundTripDistanceKm: 20,
            travelDaysPerWeek: 5,
            workingWeeksPerYear: 48,
            occupancy: 1,
          },
          progressSummary: {
            scorePercentage: 77,
            completedActionsCount: 9,
            achievedMonthlyCo2eKg: 19.4,
            goalsMetCount: 2,
            comparisonStatus: "comparable",
          },
        }),
      })
    );

    const rawConsentedContents = (
      generateContentMock.mock.calls[0]?.[0] as
        | { contents?: string | Array<{ parts?: Array<{ text?: string }> }> }
        | undefined
    )?.contents;
    const promptConsented =
      typeof rawConsentedContents === "string"
        ? rawConsentedContents
        : rawConsentedContents?.[0]?.parts?.[0]?.text ?? "";
    expect(promptConsented).toContain("<verified_progress_snapshot>\n");
    expect(promptConsented).toContain('"scorePercentage": 77');
  });
});
