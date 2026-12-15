// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { defaultGenerateContentMock } = vi.hoisted(() => ({
  defaultGenerateContentMock: vi.fn(),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    models = {
      generateContent: defaultGenerateContentMock,
    };
  },
}));

import { POST as chatPost } from "@/app/api/ai/chat/route";
import { buildDeterministicChatFallback } from "@/lib/ai/fallbacks";
import { applyChatSafetyPolicy } from "@/lib/ai/safety";
import {
  calculateCommuteImpactArgsSchema,
  executeVayuToolCall,
  findLowExposureWindowArgsSchema,
  lookupCityAirQualityArgsSchema,
  VAYU_GEMINI_TOOL_DECLARATIONS,
} from "@/lib/ai/tools";
import { buildGeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { clearMemoryCacheForTests } from "@/lib/cache/memory-cache";
import { getDemoForecast } from "@/lib/demo/air-quality-demo";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";
import {
  openMeteoAirQualityService,
  openMeteoGeocodingService,
  UpstreamApiError,
} from "@/services/air-quality/open-meteo";
import { runGeminiChat } from "@/services/gemini/gemini-service";
import type { GeoLocation } from "@/types/domain";

const ORIGINAL_ENV = { ...process.env };
const delhiForecast = getDemoForecast("new-delhi");
const mumbaiForecast = getDemoForecast("mumbai");

const DELHI_LOCATION: GeoLocation = {
  ...delhiForecast.location,
  id: "new-delhi",
  name: "New Delhi",
  region: "Delhi",
  country: "India",
  countryCode: "IN",
  latitude: 28.6139,
  longitude: 77.209,
  timezone: "Asia/Kolkata",
};

const MUMBAI_LOCATION: GeoLocation = {
  ...mumbaiForecast.location,
  id: "mumbai",
  name: "Mumbai",
  region: "Maharashtra",
  country: "India",
  countryCode: "IN",
  latitude: 19.076,
  longitude: 72.8777,
  timezone: "Asia/Kolkata",
};

function makeContext(locale: "en" | "hi" = "en") {
  return buildGeminiAirQualityContext(delhiForecast, DEFAULT_FAMILY_PROFILE, locale);
}

function makeAiJson(overrides: Partial<ReturnType<typeof buildDeterministicChatFallback>> = {}) {
  const base = buildDeterministicChatFallback(makeContext("en"), "en");
  return JSON.stringify({
    ...base,
    reply: "Indoor filtration and sealed windows help lower fine particle entry in Delhi.",
    ...overrides,
  });
}

describe("Phase 3 — Gemini Tool-Using Agent Engine", () => {
  beforeEach(() => {
    clearMemoryCacheForTests();
    process.env = { ...ORIGINAL_ENV };
    process.env.GEMINI_AI_ENABLED = "true";
    process.env.GEMINI_API_KEY = "AIzaSyFakeTestAgentKey1234567890";
    process.env.GEMINI_MODEL = "gemini-3.1-flash-lite";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  test("declares exactly 3 valid OpenAPI tool definitions and handles direct answer without tool execution", async () => {
    expect(VAYU_GEMINI_TOOL_DECLARATIONS.map((d) => d.name)).toEqual([
      "lookup_city_air_quality",
      "calculate_commute_impact",
      "find_practical_low_exposure_window",
    ]);

    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({
        text: "PM2.5 refers to inhalable fine particles 2.5 micrometers or smaller.",
        candidates: [
          {
            content: {
              role: "model",
              parts: [{ text: "PM2.5 refers to inhalable fine particles 2.5 micrometers or smaller." }],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: makeAiJson({
          reply: "PM2.5 refers to inhalable fine particles 2.5 micrometers or smaller.",
        }),
      });

    const result = await runGeminiChat({
      context: makeContext("en"),
      location: DELHI_LOCATION,
      forecast: delhiForecast,
      message: "What does PM2.5 mean?",
      history: [],
      locale: "en",
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(result.ok).toBe(true);
    expect(result.aiGenerated).toBe(true);
    expect(result.toolsUsed).toBeUndefined();
    expect(generateContentMock).toHaveBeenCalledTimes(2);
    // Tool round did not pass JSON schema config; final synthesis round did
    const round1Config = generateContentMock.mock.calls[0]?.[0]?.config;
    const synthConfig = generateContentMock.mock.calls[1]?.[0]?.config;
    expect(round1Config.tools).toBeDefined();
    expect(round1Config.responseMimeType).toBeUndefined();
    expect(synthConfig.tools).toBeUndefined();
    expect(synthConfig.responseMimeType).toBe("application/json");
  });

  test("executes one successful tool call with accurate SDK history preservation and Open-Meteo distinction", async () => {
    const getForecastSpy = vi.fn().mockResolvedValue({
      ...mumbaiForecast,
      provenance: { ...mumbaiForecast.provenance, dataSourceType: "modeled" as const },
    });
    const searchSpy = vi.fn().mockResolvedValue([MUMBAI_LOCATION]);

    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          {
            id: "fc-1",
            name: "lookup_city_air_quality",
            args: { city: "Mumbai" },
          },
        ],
        candidates: [
          {
            content: {
              role: "model",
              thoughtSignature: "sig-opaque-xyz",
              parts: [
                {
                  thoughtSignature: "sig-opaque-xyz",
                  functionCall: {
                    id: "fc-1",
                    name: "lookup_city_air_quality",
                    args: { city: "Mumbai" },
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: "Mumbai modeled Open-Meteo US AQI is currently Moderate.",
      })
      .mockResolvedValueOnce({
        text: makeAiJson({
          reply: "Mumbai modeled Open-Meteo US AQI is currently Moderate; keep cross-ventilation brief near traffic.",
          sourceIds: ["OPEN_METEO_AQ", "US_EPA_AQI"],
        }),
      });

    const result = await runGeminiChat({
      context: makeContext("en"),
      location: DELHI_LOCATION,
      forecast: delhiForecast,
      message: "What is the air quality in Mumbai right now?",
      history: [],
      locale: "en",
      toolDeps: {
        airQualityService: {
          getForecast: getForecastSpy,
          getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
        },
        geocodingService: { searchLocations: searchSpy },
      },
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(result.ok).toBe(true);
    expect(result.aiGenerated).toBe(true);
    expect(result.toolsUsed).toHaveLength(1);
    expect(result.toolsUsed?.[0]).toMatchObject({
      toolName: "lookup_city_air_quality",
      label: "Checking Mumbai air quality",
      status: "success",
    });
    expect(result.toolsUsed?.[0]?.dataSource).toContain("Open-Meteo");

    // Check Round 2 history preserves model turn & matching FunctionResponse
    const round2Contents = generateContentMock.mock.calls[1]?.[0]?.contents;
    expect(round2Contents).toHaveLength(3);
    expect(round2Contents[1].role).toBe("model");
    expect(round2Contents[1].parts[0].thoughtSignature).toBe("sig-opaque-xyz");
    expect(round2Contents[2].role).toBe("user");
    expect(round2Contents[2].parts[0].functionResponse).toMatchObject({
      id: "fc-1",
      name: "lookup_city_air_quality",
    });
    const fnOutput = round2Contents[2].parts[0].functionResponse.response.output;
    expect(fnOutput.aqiStandard).toBe("US_AQI");
    expect(fnOutput.standardDistinction).toContain("distinct from official Indian CPCB NAQI");
    expect(fnOutput.provenance.observationBasis).toContain("modeled");
  });

  test("executes multiple tool calls concurrently in one round, avoids duplicate execution, and grounds CO2e math", async () => {
    let activeNow = 0;
    let maxConcurrent = 0;
    const searchSpy = vi.fn(async (query: string) => {
      activeNow += 1;
      maxConcurrent = Math.max(maxConcurrent, activeNow);
      await new Promise((r) => setTimeout(r, 25));
      activeNow -= 1;
      return query.toLowerCase().includes("mumbai") ? [MUMBAI_LOCATION] : [DELHI_LOCATION];
    });
    const getForecastSpy = vi.fn().mockResolvedValue({
      ...mumbaiForecast,
      provenance: { ...mumbaiForecast.provenance, dataSourceType: "modeled" as const },
    });

    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          { id: "c1", name: "lookup_city_air_quality", args: { city: "Mumbai" } },
          {
            id: "c2",
            name: "calculate_commute_impact",
            args: {
              baselineMode: "car_petrol",
              alternativeMode: "metro_rail",
              roundTripDistanceKm: 20,
              travelDaysPerWeek: 5,
              workingWeeksPerYear: 48,
            },
          },
          // Accidental identical call in same batch must NOT execute a second time
          { id: "c3-dup", name: "lookup_city_air_quality", args: { city: "Mumbai" } },
        ],
      })
      .mockResolvedValueOnce({
        text: "Mumbai AQI checked and switching 20 km petrol car commute to metro avoids 662.4 kg CO2e/yr.",
      })
      .mockResolvedValueOnce({
        text: makeAiJson({
          reply:
            "Switching your 20 km petrol car commute to metro rail avoids about 662.4 kg of CO2e per year (84.7%).",
          sourceIds: ["OPEN_METEO_AQ", "CEA_INDIA_CO2_V20", "INDIA_GHG_TRANSPORT"],
        }),
      });

    const res = await runGeminiChat({
      context: makeContext("en"),
      location: DELHI_LOCATION,
      forecast: delhiForecast,
      message: "Check Mumbai air quality and compare a 20 km petrol car vs metro commute.",
      history: [],
      locale: "en",
      toolDeps: {
        airQualityService: {
          getForecast: getForecastSpy,
          getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
        },
        geocodingService: { searchLocations: searchSpy },
      },
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(res.ok).toBe(true);
    expect(res.aiGenerated).toBe(true);
    expect(res.safety?.conservativeOverrideApplied).toBe(false);
    // Deduped duplicate call ran once -> 2 unique tools recorded, 3 functionResponse parts sent
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(res.toolsUsed).toHaveLength(2);
    expect(res.toolsUsed?.map((t) => t.toolName)).toEqual([
      "lookup_city_air_quality",
      "calculate_commute_impact",
    ]);
    expect(maxConcurrent).toBeLessThanOrEqual(2);
    const round2Parts = generateContentMock.mock.calls[1]?.[0]?.contents?.[2]?.parts;
    expect(round2Parts).toHaveLength(3);
  });

  test("handles multiple sequential tool rounds cleanly including find_practical_low_exposure_window", async () => {
    const searchSpy = vi.fn().mockResolvedValue([MUMBAI_LOCATION]);
    const getForecastSpy = vi.fn().mockResolvedValue({
      ...mumbaiForecast,
      provenance: { ...mumbaiForecast.provenance, dataSourceType: "modeled" as const },
    });

    const generateContentMock = vi
      .fn()
      // Round 1: city lookup
      .mockResolvedValueOnce({
        functionCalls: [{ id: "r1", name: "lookup_city_air_quality", args: { city: "Mumbai" } }],
      })
      // Round 2: low-exposure window over 48h
      .mockResolvedValueOnce({
        functionCalls: [
          {
            id: "r2",
            name: "find_practical_low_exposure_window",
            args: { city: "Mumbai", horizonHours: 48, windowHours: 2 },
          },
        ],
      })
      // Round 3: natural language synthesis
      .mockResolvedValueOnce({
        text: "Based on the 48-hour forecast, midday offers relatively lower exposure windows, though lower AQI does not guarantee safe air.",
      })
      // Structured synthesis
      .mockResolvedValueOnce({
        text: makeAiJson({
          reply:
            "Based on the modeled 48-hour forecast for Mumbai, pick the daytime relatively lower-exposure window; note lower modeled AQI is never a guarantee of clean air.",
        }),
      });

    const res = await runGeminiChat({
      context: makeContext("en"),
      location: DELHI_LOCATION,
      forecast: delhiForecast,
      message: "Check Mumbai air and best 48h window.",
      history: [],
      locale: "en",
      toolDeps: {
        airQualityService: {
          getForecast: getForecastSpy,
          getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
        },
        geocodingService: { searchLocations: searchSpy },
      },
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(res.ok).toBe(true);
    expect(res.toolsUsed?.map((t) => t.toolName)).toEqual([
      "lookup_city_air_quality",
      "find_practical_low_exposure_window",
    ]);
    expect(generateContentMock).toHaveBeenCalledTimes(4);
  });

  test("rejects unknown tool names, invalid Zod arguments, missing params, and out-of-range occupancy", async () => {
    expect(lookupCityAirQualityArgsSchema.safeParse({}).success).toBe(false);
    expect(
      calculateCommuteImpactArgsSchema.safeParse({
        baselineMode: "car_petrol",
        alternativeMode: "metro_rail",
        roundTripDistanceKm: -5,
      }).success
    ).toBe(false);
    expect(
      findLowExposureWindowArgsSchema.safeParse({ horizonHours: 72 }).success
    ).toBe(false);

    const ctx = {
      context: makeContext("en"),
      location: DELHI_LOCATION,
      locale: "en" as const,
    };

    const unknown = await executeVayuToolCall({
      call: { id: "u1", name: "run_shell_command", args: { cmd: "cat .env.local" } },
      agentContext: ctx,
    });
    expect(unknown.record.status).toBe("rejected");
    expect(unknown.responsePart.functionResponse?.response).toMatchObject({
      error: { code: "UNKNOWN_TOOL" },
    });

    const missingCity = await executeVayuToolCall({
      call: { id: "m1", name: "lookup_city_air_quality", args: {} },
      agentContext: ctx,
    });
    expect(missingCity.record.status).toBe("failed");
    expect(missingCity.responsePart.functionResponse?.response).toMatchObject({
      error: { code: "INVALID_ARGUMENTS" },
    });

    const invalidCarpool = await executeVayuToolCall({
      call: {
        id: "occ1",
        name: "calculate_commute_impact",
        args: {
          baselineMode: "car_petrol",
          alternativeMode: "carpool",
          roundTripDistanceKm: 15,
          alternativeOccupancy: 1, // Carpool min occupancy is 2
        },
      },
      agentContext: ctx,
    });
    expect(invalidCarpool.record.status).toBe("failed");
    expect(invalidCarpool.responsePart.functionResponse?.response).toMatchObject({
      error: { code: "INVALID_SCENARIO" },
    });
  });

  test("handles external Open-Meteo failures and genuine tool AbortSignal timeouts safely", async () => {
    const failingGeo = {
      searchLocations: vi.fn().mockRejectedValue(
        new UpstreamApiError("Open-Meteo outage", 503, "UPSTREAM_ERROR")
      ),
    };
    const failedOutcome = await executeVayuToolCall({
      call: { id: "fail-1", name: "lookup_city_air_quality", args: { city: "Jaipur" } },
      agentContext: {
        context: makeContext("en"),
        location: DELHI_LOCATION,
        locale: "en",
        deps: { geocodingService: failingGeo },
      },
    });
    expect(failedOutcome.record.status).toBe("failed");
    expect(failedOutcome.record.summary).toContain("temporarily unavailable");

    let receivedSignal: AbortSignal | undefined;
    const hangingGeo = {
      searchLocations: vi.fn(
        (_q: string, _limit?: number, signal?: AbortSignal) =>
          new Promise<GeoLocation[]>((_resolve, reject) => {
            receivedSignal = signal;
            signal?.addEventListener("abort", () => {
              const e = new Error("Aborted");
              e.name = "AbortError";
              reject(e);
            });
          })
      ),
    };
    const timedOutOutcome = await executeVayuToolCall({
      call: { id: "to-1", name: "lookup_city_air_quality", args: { city: "Jaipur" } },
      agentContext: {
        context: makeContext("en"),
        location: DELHI_LOCATION,
        locale: "en",
        toolTimeoutMs: 25,
        deps: { geocodingService: hangingGeo },
      },
    });
    expect(receivedSignal?.aborted).toBe(true);
    expect(timedOutOutcome.record.status).toBe("failed");
    expect(timedOutOutcome.record.summary).toContain("timed out");
  });

  test("respects overall Gemini timeout with genuine AbortSignal cancellation and fallback", async () => {
    let sdkSignal: AbortSignal | undefined;
    const generateContentMock = vi.fn(
      ({ config }: { config?: { abortSignal?: AbortSignal } }) =>
        new Promise((_resolve, reject) => {
          sdkSignal = config?.abortSignal;
          sdkSignal?.addEventListener("abort", () => {
            const e = new Error("Aborted");
            e.name = "AbortError";
            reject(e);
          });
        })
    );

    const res = await runGeminiChat({
      context: makeContext("en"),
      location: DELHI_LOCATION,
      message: "How is Delhi air today?",
      history: [],
      locale: "en",
      agentTimeoutMs: 35,
      turnTimeoutMs: 35,
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(sdkSignal?.aborted).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.aiGenerated).toBe(false);
    expect(res.errorCode).toBe("TIMEOUT");
  });

  test("enforces maximum 3 tool-calling rounds and returns controlled fallback", async () => {
    const getForecastSpy = vi.fn().mockResolvedValue(mumbaiForecast);
    const searchSpy = vi.fn().mockImplementation(async (city: string) => [
      { ...MUMBAI_LOCATION, id: `city-${city}`, name: city },
    ]);

    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [{ id: "1", name: "lookup_city_air_quality", args: { city: "Mumbai" } }],
      })
      .mockResolvedValueOnce({
        functionCalls: [{ id: "2", name: "lookup_city_air_quality", args: { city: "Pune" } }],
      })
      .mockResolvedValueOnce({
        functionCalls: [{ id: "3", name: "lookup_city_air_quality", args: { city: "Jaipur" } }],
      })
      // Must never reach a 4th Gemini turn
      .mockResolvedValueOnce({
        text: makeAiJson(),
      });

    const res = await runGeminiChat({
      context: makeContext("en"),
      location: DELHI_LOCATION,
      message: "Check multiple cities endlessly",
      history: [],
      locale: "en",
      toolDeps: {
        airQualityService: {
          getForecast: getForecastSpy,
          getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
        },
        geocodingService: { searchLocations: searchSpy },
      },
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(res.ok).toBe(false);
    expect(res.aiGenerated).toBe(false);
    expect(res.errorCode).toBe("AGENT_BUDGET_EXCEEDED");
    expect(generateContentMock).toHaveBeenCalledTimes(3);
    expect(res.toolsUsed).toHaveLength(3);
  });

  test("enforces maximum 5 tool calls across one request without running excess calls", async () => {
    const getForecastSpy = vi.fn().mockResolvedValue(mumbaiForecast);
    const searchSpy = vi.fn().mockImplementation(async (city: string) => [
      { ...MUMBAI_LOCATION, id: `c-${city}`, name: city },
    ]);

    const generateContentMock = vi.fn().mockResolvedValueOnce({
      functionCalls: [
        { id: "1", name: "lookup_city_air_quality", args: { city: "Mumbai" } },
        { id: "2", name: "lookup_city_air_quality", args: { city: "Pune" } },
        { id: "3", name: "lookup_city_air_quality", args: { city: "Jaipur" } },
        { id: "4", name: "lookup_city_air_quality", args: { city: "Chennai" } },
        { id: "5", name: "lookup_city_air_quality", args: { city: "Kolkata" } },
        { id: "6", name: "lookup_city_air_quality", args: { city: "Lucknow" } },
      ],
    });

    const res = await runGeminiChat({
      context: makeContext("en"),
      location: DELHI_LOCATION,
      message: "Check 6 cities at once",
      history: [],
      locale: "en",
      toolDeps: {
        airQualityService: {
          getForecast: getForecastSpy,
          getDemonstrationFallback: openMeteoAirQualityService.getDemonstrationFallback,
        },
        geocodingService: { searchLocations: searchSpy },
      },
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });

    expect(searchSpy).toHaveBeenCalledTimes(5);
    expect(res.ok).toBe(false);
    expect(res.aiGenerated).toBe(false);
    expect(res.errorCode).toBe("AGENT_BUDGET_EXCEEDED");
    expect(res.toolsUsed).toHaveLength(6);
    expect(res.toolsUsed?.[5]?.status).toBe("rejected");
    expect(res.toolsUsed?.[5]?.summary).toContain("Maximum 5 tool calls");
  });

  test("handles malformed Gemini synthesis response cleanly with VALIDATION_ERROR and preserves safety post-checks", async () => {
    const generateContentMock = vi
      .fn()
      .mockResolvedValueOnce({ text: "Here is my response draft." })
      .mockResolvedValueOnce({ text: "{not-valid-json" })
      .mockResolvedValueOnce({ text: JSON.stringify({ missing: "fields" }) });

    const malformedRes = await runGeminiChat({
      context: makeContext("en"),
      location: DELHI_LOCATION,
      message: "Protect my family",
      history: [],
      locale: "en",
      clientFactory: () => ({ models: { generateContent: generateContentMock } }) as never,
    });
    expect(malformedRes.ok).toBe(false);
    expect(malformedRes.aiGenerated).toBe(false);
    expect(malformedRes.errorCode).toBe("VALIDATION_ERROR");

    // Safety policy must STILL block ungrounded/unsafe advice even with grounded CO2e numbers
    const unsafe = buildDeterministicChatFallback(makeContext("en"), "en");
    unsafe.reply =
      "Go for a run outdoors and use an ozone-generating cleaner; saves 5000 kg of CO2e.";
    const checked = applyChatSafetyPolicy(unsafe, makeContext("en"), "exercise indoor", "en", {
      allowedGroundedNumbers: [662.4, 84.7],
    });
    expect(checked.report.passed).toBe(false);
    expect(checked.report.conservativeOverrideApplied).toBe(true);
    expect(checked.report.fullReplacement).toBe(true);
  });

  test("POST /api/ai/chat route returns toolsUsed metadata with valid provenance and preserves fallback truthfulness", async () => {
    defaultGenerateContentMock.mockReset();
    vi.spyOn(openMeteoAirQualityService, "getForecast").mockResolvedValue({
      ...delhiForecast,
      provenance: { ...delhiForecast.provenance, dataSourceType: "modeled" },
    });
    vi.spyOn(openMeteoGeocodingService, "searchLocations").mockResolvedValue([MUMBAI_LOCATION]);

    defaultGenerateContentMock
      .mockResolvedValueOnce({
        functionCalls: [
          {
            id: "route-fc-1",
            name: "calculate_commute_impact",
            args: {
              baselineMode: "car_petrol",
              alternativeMode: "metro_rail",
              roundTripDistanceKm: 12,
              travelDaysPerWeek: 5,
              workingWeeksPerYear: 48,
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: "Switching a 12 km petrol car commute to metro avoids 397.4 kg CO2e/yr.",
      })
      .mockResolvedValueOnce({
        text: makeAiJson({
          reply: "Switching your 12 km petrol car commute to metro rail avoids 397.4 kg of CO2e per year (84.7%).",
          sourceIds: ["CEA_INDIA_CO2_V20", "INDIA_GHG_TRANSPORT"],
        }),
      });

    const routePayload = {
      message: "Compare a 12 km petrol car commute vs metro rail.",
      history: [],
      locale: "en",
      location: {
        id: DELHI_LOCATION.id,
        name: DELHI_LOCATION.name,
        region: DELHI_LOCATION.region,
        country: DELHI_LOCATION.country,
        countryCode: DELHI_LOCATION.countryCode,
        latitude: DELHI_LOCATION.latitude,
        longitude: DELHI_LOCATION.longitude,
        timezone: DELHI_LOCATION.timezone,
      },
    };

    const okRes = await chatPost(
      new NextRequest("http://localhost:3000/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(routePayload),
      })
    );
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.ok).toBe(true);
    expect(okJson.aiGenerated).toBe(true);
    expect(okJson.provenanceMode).toBe("gemini");
    expect(okJson.toolsUsed).toHaveLength(1);
    expect(okJson.toolsUsed[0]).toMatchObject({
      toolName: "calculate_commute_impact",
      label: "Comparing commute emissions",
      status: "success",
    });
    expect(typeof okJson.toolsUsed[0].durationMs).toBe("number");
    expect(okJson.toolsUsed[0].dataSource).toContain("VayuWise Deterministic Engine");

    // Budget exhaustion on /api/ai/chat preserves partial toolsUsed & truthful aiGenerated=false
    defaultGenerateContentMock
      .mockResolvedValueOnce({
        functionCalls: [{ id: "b1", name: "lookup_city_air_quality", args: { city: "Mumbai" } }],
      })
      .mockResolvedValueOnce({
        functionCalls: [{ id: "b2", name: "find_practical_low_exposure_window", args: { horizonHours: 24 } }],
      })
      .mockResolvedValueOnce({
        functionCalls: [{ id: "b3", name: "find_practical_low_exposure_window", args: { horizonHours: 48 } }],
      });

    const budgetRes = await chatPost(
      new NextRequest("http://localhost:3000/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...routePayload, message: "Endless tool loop test" }),
      })
    );
    expect(budgetRes.status).toBe(502);
    const budgetJson = await budgetRes.json();
    expect(budgetJson.ok).toBe(false);
    expect(budgetJson.aiGenerated).toBe(false);
    expect(budgetJson.errorCode).toBe("AGENT_BUDGET_EXCEEDED");
    expect(budgetJson.toolsUsed).toHaveLength(3);
    expect(budgetJson.fallbackData.reply).toContain("Deterministic Rule-Based Guidance");

    // Unconfigured key still preserves honest aiGenerated=false fallback
    process.env.GEMINI_API_KEY = "";
    const unconfRes = await chatPost(
      new NextRequest("http://localhost:3000/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...routePayload, message: "How should I protect my family in Delhi?" }),
      })
    );
    expect(unconfRes.status).toBe(503);
    const fbJson = await unconfRes.json();
    expect(fbJson.ok).toBe(false);
    expect(fbJson.aiGenerated).toBe(false);
    expect(fbJson.fallbackData.reply).toContain("Deterministic Rule-Based Guidance");
  });
});
