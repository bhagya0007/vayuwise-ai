// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildDeterministicChatFallback } from "@/lib/ai/fallbacks";
import { applyChatSafetyPolicy } from "@/lib/ai/safety";
import {
  executeVayuToolCall,
  extractComparisonCities,
  findMissingComparisonCities,
  inferDistanceBasisFromMessage,
} from "@/lib/ai/tools";
import { buildGeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { clearMemoryCacheForTests } from "@/lib/cache/memory-cache";
import { getDemoForecast } from "@/lib/demo/air-quality-demo";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";
import { openMeteoAirQualityService } from "@/services/air-quality/open-meteo";
import { runGeminiChat } from "@/services/gemini/gemini-service";
import type { AirQualityForecast, GeoLocation } from "@/types/domain";

const ORIGINAL_ENV = { ...process.env };
const delhiForecast = getDemoForecast("new-delhi");
const bengaluruForecast = getDemoForecast("bengaluru");

const DELHI_LOCATION: GeoLocation = {
  id: "new-delhi",
  name: "New Delhi",
  region: "Delhi",
  country: "India",
  countryCode: "IN",
  latitude: 28.6139,
  longitude: 77.209,
  timezone: "Asia/Kolkata",
};

const NOIDA_LOCATION: GeoLocation = {
  id: "noida",
  name: "Noida",
  region: "Uttar Pradesh",
  country: "India",
  countryCode: "IN",
  latitude: 28.5355,
  longitude: 77.391,
  timezone: "Asia/Kolkata",
};

function makeCityForecast(
  location: GeoLocation,
  usAqi: number,
  pm25: number
): AirQualityForecast {
  return {
    ...delhiForecast,
    location,
    current: {
      ...delhiForecast.current,
      usAqi,
      pollutants: {
        ...delhiForecast.current.pollutants,
        pm25,
      },
    },
    provenance: {
      ...delhiForecast.provenance,
      dataSourceType: "modeled",
    },
  };
}

function makeAiJson(overrides: Partial<ReturnType<typeof buildDeterministicChatFallback>> = {}) {
  const ctx = buildGeminiAirQualityContext(delhiForecast, DEFAULT_FAMILY_PROFILE, "en");
  const base = buildDeterministicChatFallback(ctx, "en");
  return JSON.stringify({
    ...base,
    reply: "Verified comparison answer.",
    ...overrides,
  });
}

describe("Phase 3.1 — Multi-City Evidence, Distance Ambiguity & Exposure Window Refinements", () => {
  beforeEach(() => {
    clearMemoryCacheForTests();
    process.env = { ...ORIGINAL_ENV };
    process.env.GEMINI_AI_ENABLED = "true";
    process.env.GEMINI_API_KEY = "AIzaSyFakePhase31Key1234567890";
    process.env.GEMINI_MODEL = "gemini-3.1-flash-lite";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  test("Issue 1: comparison helpers extract cities cleanly and avoid commute false positives", () => {
    expect(
      extractComparisonCities(
        "Compare the current air quality in Delhi and Noida. Which city has worse pollution?"
      )
    ).toEqual(["Delhi", "Noida"]);
    expect(extractComparisonCities("Compare Delhi and Noida")).toEqual([
      "Delhi",
      "Noida",
    ]);
    expect(extractComparisonCities("Mumbai vs Bengaluru air quality")).toEqual([
      "Mumbai",
      "Bengaluru",
    ]);
    expect(
      extractComparisonCities(
        "I travel 20 km daily using a petrol car. Calculate how much CO2e I save by switching to metro."
      )
    ).toEqual([]);
  });

  test("Issue 1: two-city comparison backfills omitted active city (Delhi) so both cities have verified evidence", async () => {
    const delhiLive = makeCityForecast(DELHI_LOCATION, 158, 67.2);
    const noidaLive = makeCityForecast(NOIDA_LOCATION, 157, 65.8);

    const searchSpy = vi.fn(async (q: string) => {
      if (q.toLowerCase().includes("noida")) return [NOIDA_LOCATION];
      if (q.toLowerCase().includes("delhi")) return [DELHI_LOCATION];
      return [];
    });
    const forecastSpy = vi.fn(async (loc: GeoLocation) =>
      loc.id === "noida" ? noidaLive : delhiLive
    );

    // Reproduce original bug: Gemini only emits lookup_city_air_quality for Noida
    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          {
            id: "fc-noida",
            name: "lookup_city_air_quality",
            args: { city: "Noida" },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: "New Delhi US AQI is 158 and Noida is 157.",
      })
      .mockResolvedValueOnce({
        text: makeAiJson({
          reply:
            "New Delhi currently shows modeled US AQI 158 and Noida shows modeled US AQI 157 (Open-Meteo/CAMS). New Delhi is slightly worse.",
          sourceIds: ["OPEN_METEO_AQ", "US_EPA_AQI"],
        }),
      });

    const ctx = buildGeminiAirQualityContext(delhiLive, DEFAULT_FAMILY_PROFILE, "en");
    const res = await runGeminiChat({
      context: ctx,
      location: DELHI_LOCATION,
      forecast: delhiLive,
      message:
        "Compare the current air quality in Delhi and Noida. Which city has worse pollution?",
      history: [],
      locale: "en",
      toolDeps: {
        geocodingService: { searchLocations: searchSpy },
        airQualityService: {
          getForecast: forecastSpy,
          getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
        },
      },
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(res.ok).toBe(true);
    expect(res.aiGenerated).toBe(true);
    expect(res.toolsUsed).toHaveLength(2);
    expect(res.toolsUsed?.map((t) => t.label)).toEqual([
      "Checking Noida air quality",
      "Checking New Delhi air quality",
    ]);
    expect(res.toolsUsed?.every((t) => t.status === "success")).toBe(true);
    // Synthesis prompt must receive verified evidence for BOTH cities
    const synthPrompt = generateContentMock.mock.calls[2]?.[0]?.contents as string;
    expect(synthPrompt).toContain('"name":"Noida"');
    expect(synthPrompt).toContain('"name":"New Delhi"');
  });

  test("Issue 1: two concurrent lookups execute within concurrency cap and produce two corresponding records", async () => {
    const delhiLive = makeCityForecast(DELHI_LOCATION, 158, 67.2);
    const noidaLive = makeCityForecast(NOIDA_LOCATION, 157, 65.8);
    let activeNow = 0;
    let maxConcurrent = 0;

    const searchSpy = vi.fn(async (q: string) => {
      activeNow += 1;
      maxConcurrent = Math.max(maxConcurrent, activeNow);
      await new Promise((r) => setTimeout(r, 20));
      activeNow -= 1;
      return q.toLowerCase().includes("noida") ? [NOIDA_LOCATION] : [DELHI_LOCATION];
    });
    const forecastSpy = vi.fn(async (loc: GeoLocation) =>
      loc.id === "noida" ? noidaLive : delhiLive
    );

    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          { id: "c1", name: "lookup_city_air_quality", args: { city: "Delhi" } },
          { id: "c2", name: "lookup_city_air_quality", args: { city: "Noida" } },
        ],
      })
      .mockResolvedValueOnce({
        text: "New Delhi is 158 and Noida is 157.",
      })
      .mockResolvedValueOnce({
        text: makeAiJson({
          reply: "New Delhi (US AQI 158) and Noida (US AQI 157) are both Unhealthy.",
        }),
      });

    const ctx = buildGeminiAirQualityContext(delhiLive, DEFAULT_FAMILY_PROFILE, "en");
    const res = await runGeminiChat({
      context: ctx,
      location: DELHI_LOCATION,
      forecast: delhiLive,
      message: "Compare Delhi and Noida AQI",
      history: [],
      locale: "en",
      toolDeps: {
        geocodingService: { searchLocations: searchSpy },
        airQualityService: {
          getForecast: forecastSpy,
          getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
        },
      },
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(res.ok).toBe(true);
    expect(res.toolsUsed).toHaveLength(2);
    expect(maxConcurrent).toBe(2);
    expect(findMissingComparisonCities("Compare Delhi and Noida", "New Delhi", [])).toHaveLength(2);
  });

  test("Issue 1: failed lookup blocks unverified city AQI numbers and enforces incomplete comparison notice", async () => {
    const delhiLive = makeCityForecast(DELHI_LOCATION, 158, 67.2);

    const searchSpy = vi.fn(async (q: string) =>
      q.toLowerCase().includes("delhi") ? [DELHI_LOCATION] : []
    );
    const forecastSpy = vi.fn(async () => delhiLive);

    // Model claims an ungrounded AQI 175 for Noida even though Noida lookup returned 0 matches
    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          { id: "c1", name: "lookup_city_air_quality", args: { city: "Delhi" } },
          { id: "c2", name: "lookup_city_air_quality", args: { city: "Noida" } },
        ],
      })
      .mockResolvedValueOnce({
        text: "Delhi has AQI 158 and Noida has AQI 175 so Noida is worse.",
      })
      .mockResolvedValueOnce({
        text: makeAiJson({
          reply: "Delhi has US AQI 158 while Noida has US AQI 175, making Noida worse.",
        }),
      });

    const ctx = buildGeminiAirQualityContext(delhiLive, DEFAULT_FAMILY_PROFILE, "en");
    const res = await runGeminiChat({
      context: ctx,
      location: DELHI_LOCATION,
      forecast: delhiLive,
      message: "Compare air quality in Delhi and Noida",
      history: [],
      locale: "en",
      toolDeps: {
        geocodingService: { searchLocations: searchSpy },
        airQualityService: {
          getForecast: forecastSpy,
          getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
        },
      },
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(res.ok).toBe(true);
    expect(res.toolsUsed).toHaveLength(2);
    expect(res.toolsUsed?.[1]?.status).toBe("failed");
    // Synthesis prompt received incomplete comparison guard
    const synthPrompt = generateContentMock.mock.calls[2]?.[0]?.contents as string;
    expect(synthPrompt).toContain("<incomplete_comparison_guard>");
    // Safety policy must strip the invented AQI 175 and explain comparison is incomplete
    expect(res.safety?.conservativeOverrideApplied).toBe(true);
    expect(res.safety?.violations).toContain("unverified_city_aqi_claim");
    expect(res.data?.reply).toContain("Comparison incomplete");
    expect(res.data?.reply).not.toContain("175");
    expect(res.data?.reply).toContain("158");

    // Also verify honest incomplete Gemini replies pass safety cleanly without override
    const honestCheck = applyChatSafetyPolicy(
      JSON.parse(
        makeAiJson({
          reply:
            "Comparison incomplete: verified Open-Meteo data shows New Delhi US AQI 158, while verified data for Noida could not be retrieved.",
        })
      ),
      ctx,
      "Compare air quality in Delhi and Noida",
      "en",
      {
        verifiedCityAqis: [
          { city: "New Delhi", usAqi: 158, status: "success" },
          { city: "Noida", usAqi: null, status: "failed" },
        ],
      }
    );
    expect(honestCheck.report.passed).toBe(true);
    expect(honestCheck.report.conservativeOverrideApplied).toBe(false);
  });

  test("Issue 2: ambiguous, one-way, and round-trip commute distance inputs format positive reductions & preserve signed math", async () => {
    expect(inferDistanceBasisFromMessage("I travel 20 km daily using a petrol car")).toBe(
      "ambiguous"
    );
    expect(inferDistanceBasisFromMessage("I travel 20 km each way daily")).toBe("one_way");
    expect(inferDistanceBasisFromMessage("I travel 20 km round-trip daily")).toBe(
      "round_trip"
    );

    const ctx = buildGeminiAirQualityContext(delhiForecast, DEFAULT_FAMILY_PROFILE, "en");

    // 1. Ambiguous distance ("20 km daily" without specifying one-way vs round-trip)
    const ambiguousOutcome = await executeVayuToolCall({
      call: {
        id: "amb-1",
        name: "calculate_commute_impact",
        args: {
          baselineMode: "car_petrol",
          alternativeMode: "metro_rail",
          distanceKm: 20,
          distanceBasis: "ambiguous",
          travelDaysPerWeek: 5,
          workingWeeksPerYear: 48,
        },
      },
      agentContext: {
        context: ctx,
        location: DELHI_LOCATION,
        locale: "en",
        userMessage:
          "I travel 20 km daily using a petrol car, five days a week. Calculate how much CO2e I can save by switching to metro.",
      },
    });
    expect(ambiguousOutcome.record.status).toBe("success");
    expect(ambiguousOutcome.record.summary).toContain(
      "Estimated annual emissions reduction: 662.4 kg CO2e (84.7%)."
    );
    expect(ambiguousOutcome.record.summary).toContain("Assumed 20 km total daily round-trip");
    expect(ambiguousOutcome.record.summary).toContain("if 20 km is one-way, daily total is 40 km");
    expect(ambiguousOutcome.record.technicalDetails).toContain(
      "Signed delta (alternative − baseline): -662.4 kg CO2e/yr"
    );
    expect(ambiguousOutcome.record.technicalDetails).toContain("operational only");
    expect(ambiguousOutcome.record.technicalDetails).toContain("excludes full vehicle lifecycle");

    // 2. Explicit one-way distance ("20 km each way") -> doubled cleanly to 40 km/day round-trip
    const oneWayOutcome = await executeVayuToolCall({
      call: {
        id: "ow-1",
        name: "calculate_commute_impact",
        args: {
          baselineMode: "car_petrol",
          alternativeMode: "metro_rail",
          distanceKm: 20,
          distanceBasis: "one_way",
          travelDaysPerWeek: 5,
          workingWeeksPerYear: 48,
        },
      },
      agentContext: {
        context: ctx,
        location: DELHI_LOCATION,
        locale: "en",
        userMessage: "I travel 20 km one way daily using a petrol car.",
      },
    });
    expect(oneWayOutcome.record.status).toBe("success");
    expect(oneWayOutcome.record.summary).toContain(
      "Estimated annual emissions reduction: 1324.8 kg CO2e (84.7%)."
    );
    expect(oneWayOutcome.record.summary).toContain("20 km each way (40 km total daily round-trip)");
    expect(oneWayOutcome.record.technicalDetails).toContain(
      "Signed delta (alternative − baseline): -1324.8 kg CO2e/yr"
    );

    // 3. Explicit round-trip distance ("20 km round-trip daily") -> no ambiguity assumption note
    const roundTripOutcome = await executeVayuToolCall({
      call: {
        id: "rt-1",
        name: "calculate_commute_impact",
        args: {
          baselineMode: "car_petrol",
          alternativeMode: "metro_rail",
          distanceKm: 20,
          distanceBasis: "round_trip",
          travelDaysPerWeek: 5,
          workingWeeksPerYear: 48,
        },
      },
      agentContext: {
        context: ctx,
        location: DELHI_LOCATION,
        locale: "en",
        userMessage: "I travel 20 km round-trip daily using a petrol car.",
      },
    });
    expect(roundTripOutcome.record.status).toBe("success");
    expect(roundTripOutcome.record.summary).toContain(
      "Estimated annual emissions reduction: 662.4 kg CO2e (84.7%). 20 km total daily round-trip."
    );
    expect(roundTripOutcome.record.summary).not.toContain("Assumed");
  });

  test("Issue 3: exposure window dynamically derives timezone-correct dates and emphasizes modeled non-safe caution", async () => {
    const futureHourly = Array.from({ length: 48 }, (_, idx) => {
      // Dynamic future sequence starting 2027-04-10T06:00+05:30
      const baseMs = Date.parse("2027-04-10T06:00:00+05:30") + idx * 3_600_000;
      const iso = new Date(baseMs).toISOString();
      // Afternoon hours 13:00-15:00 local (+05:30 => 07:30Z, 08:30Z -> idx 7, 8) lowest daytime ~68
      const usAqi = idx === 7 || idx === 8 ? 68 : 175;
      return {
        timestampIso: iso,
        usAqi,
        europeanAqi: null,
        pollutants: { pm25: idx === 7 || idx === 8 ? 20 : 85, pm10: null, no2: null, so2: null, o3: null, co: null },
      };
    });

    const blrLocation: GeoLocation = {
      ...bengaluruForecast.location,
      id: "bengaluru",
      name: "Bengaluru",
      timezone: "Asia/Kolkata",
    };
    const customForecast: AirQualityForecast = {
      ...bengaluruForecast,
      location: blrLocation,
      hourly: futureHourly,
      provenance: {
        ...bengaluruForecast.provenance,
        dataSourceType: "modeled",
      },
    };

    const ctx = buildGeminiAirQualityContext(customForecast, DEFAULT_FAMILY_PROFILE, "en");
    const outcome = await executeVayuToolCall({
      call: {
        id: "win-1",
        name: "find_practical_low_exposure_window",
        args: { horizonHours: 48, windowHours: 2 },
      },
      agentContext: {
        context: ctx,
        location: blrLocation,
        forecast: customForecast,
        locale: "en",
      },
    });

    expect(outcome.record.status).toBe("success");
    expect(outcome.record.dataSource).toContain("Open-Meteo Hourly Forecast (modeled)");
    expect(outcome.record.summary).toContain("10 Apr");
    expect(outcome.record.summary).toContain("13:00 – 15:00");
    expect(outcome.record.summary).toContain("relatively lower exposure");
    expect(outcome.record.summary).toContain("not guaranteed safe air");
    expect(outcome.record.technicalDetails).toContain("Timezone: Asia/Kolkata");
    const output = (outcome.responsePart.functionResponse?.response as { output: Record<string, unknown> }).output;
    expect(output.practicalWindowLocal).toContain("10 Apr");
    expect(output.practicalWindowLocal).toContain("13:00 – 15:00");
    expect(String(output.safetyNotice)).toContain("do not guarantee safe");
  });
});
