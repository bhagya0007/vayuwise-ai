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
import { serializeTrustedContextBlock } from "@/lib/ai/prompts";
import { buildGeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { clearMemoryCacheForTests } from "@/lib/cache/memory-cache";
import { getDemoForecast, getDemoLocationById } from "@/lib/demo/air-quality-demo";
import { buildNormalizedPersonalizationContext } from "@/lib/personalization/engine";
import {
  calculateProfileCompleteness,
  DEFAULT_FAMILY_PROFILE,
  migratePersistedProfile,
  resolveEffectiveRoundTripKm,
  resolvePreferredProfileLocation,
  toGeminiSharedProfile,
} from "@/lib/personalization/profile-storage";
import { generatePersonalizedRecommendations } from "@/lib/personalization/recommendations";
import { familyProfileSchema } from "@/lib/schemas";
import {
  openMeteoAirQualityService,
  openMeteoGeocodingService,
} from "@/services/air-quality/open-meteo";
import { runGeminiChat } from "@/services/gemini/gemini-service";
import type { AirQualityForecast, FamilyProfile } from "@/types/domain";

const ORIGINAL_ENV = { ...process.env };
const delhiLoc = getDemoLocationById("new-delhi");
const gurugramLoc = getDemoLocationById("gurugram");
const delhiForecast = getDemoForecast("new-delhi");
const gurugramForecast = getDemoForecast("gurugram");

describe("Phase 4.1 — Personalized Environmental Profile, Recommendations & Agent Integration", () => {
  beforeEach(() => {
    clearMemoryCacheForTests();
    process.env = { ...ORIGINAL_ENV };
    process.env.GEMINI_AI_ENABLED = "true";
    process.env.GEMINI_API_KEY = "AIzaSyFakeTestPhase41Key12345678";
    process.env.GEMINI_MODEL = "gemini-3.1-flash-lite";
    generateContentMock.mockReset();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  test("validates optional profile fields cleanly and rejects malformed values", () => {
    const emptyParsed = familyProfileSchema.safeParse({});
    expect(emptyParsed.success).toBe(true);
    if (emptyParsed.success) {
      expect(emptyParsed.data.householdAdults).toBe(2);
      expect(emptyParsed.data.preferredLocale).toBe("en");
    }

    const fullPartial = familyProfileSchema.safeParse({
      homeLocation: delhiLoc,
      workplaceLocation: gurugramLoc,
      preferredForecastLocation: "workplace",
      commuteDistanceBasis: "one_way",
      dailyCommuteKm: 20,
      primaryCommute: "car_petrol",
      commuteDaysPerWeek: 5,
      preferredOutdoorActivity: "running_jogging",
      outdoorPreference: "morning_walk",
      ventilationPreference: "keep_sealed_high_aqi",
      hasHepaPurifier: true,
      budgetTier: "low_cost",
      preferredLocale: "hi",
      storageConsentAccepted: true,
    });
    expect(fullPartial.success).toBe(true);

    expect(familyProfileSchema.safeParse({ householdAdults: 0 }).success).toBe(false);
    expect(familyProfileSchema.safeParse({ dailyCommuteKm: -5 }).success).toBe(false);
    expect(
      familyProfileSchema.safeParse({ preferredForecastLocation: "invalid_target" }).success
    ).toBe(false);
    expect(
      familyProfileSchema.safeParse({ preferredOutdoorActivity: "swimming_pool" }).success
    ).toBe(false);
    expect(
      familyProfileSchema.safeParse({
        workplaceLocation: { ...gurugramLoc, latitude: 180 },
      }).success
    ).toBe(false);
  });

  test("strips PII/unknown keys during migration, computes completeness, and resolves distance/location helpers", () => {
    const dirtyRaw = {
      name: "Rahul Sharma",
      email: "rahul@example.com",
      phone: "+919876543210",
      medicalRecord: "Inhaler twice daily",
      streetAddress: "Flat 42, Sector 18",
      homeLocation: delhiLoc,
      workplaceLocation: gurugramLoc,
      preferredForecastLocation: "workplace",
      primaryCommute: "car_petrol",
      dailyCommuteKm: 15,
      commuteDistanceBasis: "one_way",
      preferredOutdoorActivity: "cycling",
      storageConsentAccepted: true,
    };

    const migrated = migratePersistedProfile(dirtyRaw, DEFAULT_FAMILY_PROFILE);
    const serialized = JSON.stringify(migrated.profile);
    expect(serialized).not.toContain("Rahul");
    expect(serialized).not.toContain("rahul@example.com");
    expect(serialized).not.toContain("Inhaler");
    expect(serialized).not.toContain("Flat 42");
    expect(migrated.profile.workplaceLocation?.name).toBe("Gurugram");
    expect(migrated.profile.preferredForecastLocation).toBe("workplace");

    expect(resolveEffectiveRoundTripKm(migrated.profile)).toBe(30);
    expect(resolvePreferredProfileLocation(migrated.profile, delhiLoc).id).toBe(gurugramLoc.id);

    const ctx = buildNormalizedPersonalizationContext({
      profile: migrated.profile,
      location: delhiLoc,
      forecast: delhiForecast,
      locale: "en",
    });
    expect(ctx.transportationPreferences.commuteDistanceBasis).toBe("one_way");
    expect(ctx.transportationPreferences.effectiveRoundTripKm).toBe(30);
    expect(ctx.locationContext.workplaceCityName).toBe("Gurugram");
    expect(ctx.scheduleConstraints.preferredOutdoorActivity).toBe("cycling");

    const fullCompleteness = calculateProfileCompleteness(migrated.profile, {
      hasSavedProfile: true,
    });
    expect(fullCompleteness.percentage).toBe(100);
    expect(fullCompleteness.hasSavedProfile).toBe(true);
    expect(fullCompleteness.consentAccepted).toBe(true);

    const unsavedCompleteness = calculateProfileCompleteness(DEFAULT_FAMILY_PROFILE, {
      hasSavedProfile: false,
    });
    expect(unsavedCompleteness.percentage).toBeLessThan(100);
    expect(unsavedCompleteness.missingFields).toContain("workplaceLocation");
    expect(unsavedCompleteness.missingFields).toContain("storageConsentAccepted");
  });

  test("generates all 5 evidence-backed personalized recommendations honoring one-way distance and safety boundaries", () => {
    const commuterProfile: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      homeLocation: delhiLoc,
      workplaceLocation: gurugramLoc,
      preferredForecastLocation: "home",
      primaryCommute: "car_petrol",
      dailyCommuteKm: 20,
      commuteDistanceBasis: "one_way",
      commuteDaysPerWeek: 5,
      workingWeeksPerYear: 48,
      preferredOutdoorActivity: "running_jogging",
      outdoorPreference: "morning_walk",
      ventilationPreference: "keep_sealed_high_aqi",
      hasHepaPurifier: false,
      childrenCount: 1,
      storageConsentAccepted: true,
    };

    const workplaceHighForecast: AirQualityForecast = {
      ...gurugramForecast,
      current: { ...gurugramForecast.current, usAqi: 210 },
    };

    const bundle = generatePersonalizedRecommendations({
      profile: commuterProfile,
      hasSavedProfile: true,
      forecast: delhiForecast,
      workplaceForecast: workplaceHighForecast,
      weather: { temperatureC: 24.4, windSpeedKmh: 7.2 },
      locale: "en",
    });

    expect(bundle.recommendations).toHaveLength(5);
    expect(bundle.recommendations.map((r) => r.category)).toEqual([
      "daily_commuting",
      "outdoor_activity_scheduling",
      "indoor_environmental_habits",
      "pollution_exposure_reduction",
      "sustainable_transport_alternatives",
    ]);

    for (const rec of bundle.recommendations) {
      expect(rec.title.length).toBeGreaterThan(3);
      expect(rec.action.length).toBeGreaterThan(10);
      expect(rec.whyRecommended.length).toBeGreaterThan(10);
      expect(rec.supportingEvidence.length).toBeGreaterThan(5);
      expect(rec.dataSource.length).toBeGreaterThan(5);
      expect(rec.timeWindow.length).toBeGreaterThan(3);
      expect(rec.expectedBenefit.length).toBeGreaterThan(5);
      expect(rec.limitations.length).toBeGreaterThan(10);
    }

    // 20 km one-way = 40 km round-trip => petrol car (0.163) vs metro (0.025) * 40 * 5 * 48 = 1324.8 kg CO2e
    const sustainRec = bundle.recommendations.find(
      (r) => r.category === "sustainable_transport_alternatives"
    )!;
    expect(sustainRec.quantified).toBe(true);
    expect(sustainRec.expectedBenefit).toContain("1324.8 kg CO2e");
    expect(sustainRec.supportingEvidence).toContain("40 km/day");
    expect(sustainRec.limitations).toMatch(/operational/i);

    const indoorRec = bundle.recommendations.find(
      (r) => r.category === "indoor_environmental_habits"
    )!;
    expect(indoorRec.limitations).toMatch(/NOT represent measured indoor/i);

    const outdoorRec = bundle.recommendations.find(
      (r) => r.category === "outdoor_activity_scheduling"
    )!;
    expect(outdoorRec.limitations).toMatch(/NOT a guarantee of safe air/i);
    expect(bundle.locationSummary.weatherSummary).toContain("24.4°C");
    expect(bundle.locationSummary.workplaceCityName).toBe("Gurugram");
  });

  test("handles missing profile, already-clean commute, stale data, missing forecast, and Hindi localization cleanly", () => {
    const cleanProfile: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      primaryCommute: "walk",
      dailyCommuteKm: 4,
    };

    const staleForecast: AirQualityForecast = {
      ...delhiForecast,
      provenance: {
        ...delhiForecast.provenance,
        dataSourceType: "stale",
        freshnessStatus: "stale",
        isStale: true,
      },
    };

    const staleBundle = generatePersonalizedRecommendations({
      profile: cleanProfile,
      hasSavedProfile: false,
      forecast: staleForecast,
      locale: "en",
    });
    expect(staleBundle.locationSummary.isStale).toBe(true);
    expect(staleBundle.dataAvailabilityNotice).toMatch(/stale/i);
    const cleanSustain = staleBundle.recommendations.find(
      (r) => r.category === "sustainable_transport_alternatives"
    )!;
    expect(cleanSustain.quantified).toBe(false);
    expect(cleanSustain.limitations).toMatch(/Impact not quantified/i);

    const missingBundle = generatePersonalizedRecommendations({
      profile: cleanProfile,
      hasSavedProfile: false,
      forecast: null,
      locale: "en",
    });
    expect(missingBundle.locationSummary.usAqi).toBeNull();
    expect(missingBundle.locationSummary.dataSourceType).toBe("unavailable");
    expect(missingBundle.dataAvailabilityNotice).toMatch(/unavailable/i);
    expect(missingBundle.locationSummary.weatherAvailable).toBe(false);

    const hindiBundle = generatePersonalizedRecommendations({
      profile: DEFAULT_FAMILY_PROFILE,
      hasSavedProfile: true,
      forecast: delhiForecast,
      locale: "hi",
    });
    expect(hindiBundle.recommendations).toHaveLength(5);
    expect(hindiBundle.recommendations[0]?.title).toMatch(/[\u0900-\u097F]/);
    expect(hindiBundle.dataAvailabilityNotice).toMatch(/[\u0900-\u097F]/);
  });

  test("Gemini context includes non-PII routine fields and mocked agent runs profile-informed tools safely", async () => {
    const profile: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      homeLocation: delhiLoc,
      workplaceLocation: gurugramLoc,
      preferredForecastLocation: "home",
      primaryCommute: "car_petrol",
      dailyCommuteKm: 15,
      commuteDistanceBasis: "one_way",
      commuteDaysPerWeek: 5,
      preferredOutdoorActivity: "cycling",
      ventilationPreference: "lower_aqi_windows",
      hasHepaPurifier: false,
      budgetTier: "low_cost",
      storageConsentAccepted: true,
    };

    const context = buildGeminiAirQualityContext(delhiForecast, profile, "en");
    expect(context.nonSensitiveProfileSummary.homeCityName).toBe("New Delhi");
    expect(context.nonSensitiveProfileSummary.workplaceCityName).toBe("Gurugram");
    expect(context.nonSensitiveProfileSummary.commuteDistanceBasis).toBe("one_way");
    expect(context.nonSensitiveProfileSummary.effectiveRoundTripKm).toBe(30);
    expect(context.nonSensitiveProfileSummary.preferredOutdoorActivity).toBe("cycling");
    expect(context.nonSensitiveProfileSummary.ventilationPreference).toBe("lower_aqi_windows");

    const promptXml = serializeTrustedContextBlock(context);
    expect(promptXml).toContain("Gurugram");
    expect(promptXml).toContain("one_way");

    vi.spyOn(openMeteoGeocodingService, "searchLocations").mockResolvedValue([gurugramLoc]);
    vi.spyOn(openMeteoAirQualityService, "getForecast").mockResolvedValue(gurugramForecast);

    const fallbackTemplate = buildDeterministicChatFallback(context, "en");
    generateContentMock
      .mockResolvedValueOnce({
        functionCalls: [
          {
            id: "fc-work",
            name: "lookup_city_air_quality",
            args: { city: "Gurugram" },
          },
          {
            id: "fc-commute",
            name: "calculate_commute_impact",
            args: {
              baselineMode: "car_petrol",
              alternativeMode: "metro_rail",
              distanceKm: 15,
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: "Gurugram US AQI check complete and 15 km one-way shift calculated.",
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          ...fallbackTemplate,
          reply:
            "For your 15 km one-way commute between New Delhi and Gurugram, shifting from petrol car to Metro reduces operational emissions by 993.6 kg CO2e/yr (84.7%).",
        }),
      });

    const res = await runGeminiChat({
      context,
      location: delhiLoc,
      forecast: delhiForecast,
      profile,
      message: "Check air quality at my workplace and calculate if Metro helps my commute.",
      history: [],
      locale: "en",
    });

    expect(res.ok).toBe(true);
    expect(res.aiGenerated).toBe(true);
    expect(res.toolsUsed).toHaveLength(2);
    expect(res.toolsUsed?.[0]?.toolName).toBe("lookup_city_air_quality");
    expect(res.toolsUsed?.[1]?.toolName).toBe("calculate_commute_impact");
    // 15 km one-way => 30 km round-trip * (0.163 - 0.025) * 5 * 48 = 993.6 kg CO2e
    expect(res.toolsUsed?.[1]?.summary).toContain("993.6 kg CO2e");
    expect(res.data?.reply).toContain("993.6 kg CO2e");
  });

  test("POST /api/ai/chat returns deterministic fallback cleanly when Gemini returns invalid JSON", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(openMeteoAirQualityService, "getForecast").mockResolvedValue(delhiForecast);

    generateContentMock
      .mockResolvedValueOnce({ text: "Draft answer." })
      .mockResolvedValueOnce({ text: "NOT_VALID_JSON" })
      .mockResolvedValueOnce({ text: "{}" });

    const req = new NextRequest("http://localhost:3000/api/ai/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        message: "How should I schedule my outdoor run?",
        history: [],
        locale: "en",
        location: delhiLoc,
        profile: {
          ...DEFAULT_FAMILY_PROFILE,
          workplaceLocation: gurugramLoc,
          preferredOutdoorActivity: "running_jogging",
          commuteDistanceBasis: "one_way",
        },
      }),
    });

    const response = await chatPost(req);
    expect(response.status).toBe(502);
    const body = (await response.json()) as {
      ok: boolean;
      aiGenerated: boolean;
      errorCode: string;
      fallbackData?: { reply: string };
    };
    expect(body.ok).toBe(false);
    expect(body.aiGenerated).toBe(false);
    expect(body.errorCode).toBe("VALIDATION_ERROR");
    expect(body.fallbackData?.reply).toContain("Rule-Based");
    // Ensure private/profile values are not written into error logs
    for (const call of errorSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("AIzaSyFakeTestPhase41Key");
    }
  });

  test("Phase 4.1.1 — separates Gemini sharing consent from storage consent and blocks unconsented sharing server-side", async () => {
    const locallyConsentedOnly: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      homeLocation: delhiLoc,
      workplaceLocation: gurugramLoc,
      preferredForecastLocation: "workplace",
      primaryCommute: "car_petrol",
      dailyCommuteKm: 25,
      commuteDistanceBasis: "one_way",
      scheduleWindowSummary: "Secret Shift Note 999",
      storageConsentAccepted: true,
      aiProfileSharingConsentAccepted: false,
      profileUpdatedAtIso: "2026-12-15T12:00:00.000Z",
    };

    // 1. Client projection refuses sharing unless aiProfileSharingConsentAccepted === true
    expect(toGeminiSharedProfile(locallyConsentedOnly)).toBeUndefined();

    // 2. Local deterministic personalization continues working fully without Gemini sharing consent
    const localBundle = generatePersonalizedRecommendations({
      profile: locallyConsentedOnly,
      hasSavedProfile: true,
      forecast: delhiForecast,
      workplaceForecast: gurugramForecast,
      locale: "en",
    });
    expect(localBundle.locationSummary.workplaceCityName).toBe("Gurugram");
    expect(localBundle.recommendations[4]?.supportingEvidence).toContain("50 km/day");

    // 3. Server defense-in-depth rejects/strips unsanctioned profile context if sent directly
    vi.spyOn(openMeteoAirQualityService, "getForecast").mockResolvedValue(delhiForecast);
    const fallbackTemplate = buildDeterministicChatFallback(
      buildGeminiAirQualityContext(delhiForecast, DEFAULT_FAMILY_PROFILE, "en"),
      "en"
    );
    generateContentMock
      .mockResolvedValueOnce({ text: "General guidance without profile context." })
      .mockResolvedValueOnce({ text: JSON.stringify(fallbackTemplate) });

    await chatPost(
      new NextRequest("http://localhost:3000/api/ai/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          message: "Give me daily commute advice",
          history: [],
          locale: "en",
          location: delhiLoc,
          profile: locallyConsentedOnly,
        }),
      })
    );

    const promptWithoutConsent =
      (
        generateContentMock.mock.calls[0]?.[0] as
          | { contents?: Array<{ parts?: Array<{ text?: string }> }> }
          | undefined
      )?.contents?.[0]?.parts?.[0]?.text ?? "";
    expect(promptWithoutConsent).not.toContain("Secret Shift Note 999");
    expect(promptWithoutConsent).not.toContain("Gurugram");
    expect(promptWithoutConsent).not.toContain('"dailyCommuteKm": 25');

    // 4. With explicit aiProfileSharingConsentAccepted === true, minimal sanitized fields are shared
    const aiConsented: FamilyProfile = {
      ...locallyConsentedOnly,
      aiProfileSharingConsentAccepted: true,
    };
    const shared = toGeminiSharedProfile(aiConsented);
    expect(shared).toBeDefined();
    expect(shared?.workplaceLocation?.name).toBe("Gurugram");
    expect(shared?.dailyCommuteKm).toBe(25);
    expect(shared?.scheduleWindowSummary).toBeUndefined();
    expect(shared?.storageConsentAccepted).toBeUndefined();
    expect(shared?.profileUpdatedAtIso).toBeUndefined();

    generateContentMock.mockReset();
    generateContentMock
      .mockResolvedValueOnce({ text: "Tailored commute guidance." })
      .mockResolvedValueOnce({ text: JSON.stringify(fallbackTemplate) });

    await chatPost(
      new NextRequest("http://localhost:3000/api/ai/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          message: "Tailor to my Delhi to Gurugram commute",
          history: [],
          locale: "en",
          location: delhiLoc,
          profile: shared,
        }),
      })
    );

    const promptWithConsent =
      (
        generateContentMock.mock.calls[0]?.[0] as
          | { contents?: Array<{ parts?: Array<{ text?: string }> }> }
          | undefined
      )?.contents?.[0]?.parts?.[0]?.text ?? "";
    expect(promptWithConsent).toContain("Gurugram");
    expect(promptWithConsent).toContain('"dailyCommuteKm": 25');
    expect(promptWithConsent).not.toContain("Secret Shift Note 999");
  });

  test("Phase 4.1.1 — migration handles outdated v1 and malformed arrays safely; regression checks city, distance/basis & outdoor activity", () => {
    // Outdated v1 profile never auto-enables storage or Gemini sharing consent
    const legacyV1 = migratePersistedProfile(
      {
        profileVersion: 1,
        primaryCommute: "walk_cycle",
        dailyCommuteKm: 8,
      },
      DEFAULT_FAMILY_PROFILE
    );
    expect(legacyV1.valid).toBe(true);
    expect(legacyV1.migrated).toBe(true);
    expect(legacyV1.profile.primaryCommute).toBe("walk");
    expect(legacyV1.profile.storageConsentAccepted).toBe(false);
    expect(legacyV1.profile.aiProfileSharingConsentAccepted).toBe(false);

    // Malformed payloads fail cleanly with valid: false
    expect(migratePersistedProfile([], DEFAULT_FAMILY_PROFILE).valid).toBe(false);
    expect(
      migratePersistedProfile({ householdAdults: 0 }, DEFAULT_FAMILY_PROFILE).valid
    ).toBe(false);

    // Personalization regressions:
    // 1. Changing city updates recommendations
    const bengaluruLoc = getDemoLocationById("bengaluru");
    const bengaluruForecast = getDemoForecast("bengaluru");
    const baseProfile: FamilyProfile = {
      ...DEFAULT_FAMILY_PROFILE,
      homeLocation: delhiLoc,
      preferredForecastLocation: "home",
      primaryCommute: "car_petrol",
      dailyCommuteKm: 10,
      commuteDistanceBasis: "round_trip",
      preferredOutdoorActivity: "walking",
      outdoorPreference: "morning_walk",
      storageConsentAccepted: true,
    };

    const delhiBundle = generatePersonalizedRecommendations({
      profile: baseProfile,
      hasSavedProfile: true,
      forecast: delhiForecast,
      locale: "en",
    });
    const blrBundle = generatePersonalizedRecommendations({
      profile: {
        ...baseProfile,
        homeLocation: bengaluruLoc,
        cityId: bengaluruLoc.id,
        selectedLocation: bengaluruLoc,
      },
      hasSavedProfile: true,
      forecast: bengaluruForecast,
      locale: "en",
    });
    expect(delhiBundle.locationSummary.cityName).toBe("New Delhi");
    expect(blrBundle.locationSummary.cityName).toBe("Bengaluru");
    expect(blrBundle.recommendations[0]?.supportingEvidence).toContain("Bengaluru");

    // 2. Changing distance & one_way vs round_trip updates emissions & daily km proportionally
    const rt10 = delhiBundle.recommendations.find(
      (r) => r.category === "sustainable_transport_alternatives"
    )!;
    const oneWay10Bundle = generatePersonalizedRecommendations({
      profile: {
        ...baseProfile,
        dailyCommuteKm: 10,
        commuteDistanceBasis: "one_way",
      },
      hasSavedProfile: true,
      forecast: delhiForecast,
      locale: "en",
    });
    const ow10 = oneWay10Bundle.recommendations.find(
      (r) => r.category === "sustainable_transport_alternatives"
    )!;
    expect(rt10.expectedBenefit).toContain("331.2 kg CO2e");
    expect(ow10.expectedBenefit).toContain("662.4 kg CO2e");

    // 3. Changing outdoor activity preference updates outdoor scheduling advice
    const indoorOnlyBundle = generatePersonalizedRecommendations({
      profile: {
        ...baseProfile,
        preferredOutdoorActivity: "none_indoors",
        outdoorPreference: "mostly_indoors",
      },
      hasSavedProfile: true,
      forecast: delhiForecast,
      locale: "en",
    });
    const outdoorDefault = delhiBundle.recommendations.find(
      (r) => r.category === "outdoor_activity_scheduling"
    )!;
    const outdoorIndoors = indoorOnlyBundle.recommendations.find(
      (r) => r.category === "outdoor_activity_scheduling"
    )!;
    expect(outdoorDefault.title).not.toBe(outdoorIndoors.title);
    expect(outdoorIndoors.title).toContain("Indoor-First");

    // 4. Missing saved profile produces valid conservative default experience
    const missingProfileBundle = generatePersonalizedRecommendations({
      profile: DEFAULT_FAMILY_PROFILE,
      hasSavedProfile: false,
      forecast: delhiForecast,
      locale: "en",
    });
    expect(missingProfileBundle.completeness.hasSavedProfile).toBe(false);
    expect(missingProfileBundle.recommendations).toHaveLength(5);
  });
});
