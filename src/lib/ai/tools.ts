import type { FunctionCall, FunctionDeclaration, Part, Type } from "@google/genai";
import { z } from "zod";
import { sanitizeModelText } from "@/lib/ai/safety";
import type { ToolExecutionRecord } from "@/lib/ai/schemas";
import type { GeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import {
  classifyUsAqi,
  findRelativelyLowerExposureWindows,
  formatDateTimeInTz,
  formatWindowWithDateAndTz,
  POLLUTANT_DISPLAY_META,
  summarizeForecast,
} from "@/lib/air-quality/intelligence";
import { EMISSION_FACTOR_REGISTRY_VERSION } from "@/lib/impact/emission-factors";
import { compareTransportScenarios } from "@/lib/impact/transport-calculator";
import { commuteModeSchema } from "@/lib/schemas";
import {
  normalizeLocationQuery,
  openMeteoAirQualityService,
  openMeteoGeocodingService,
  UpstreamApiError,
} from "@/services/air-quality/open-meteo";
import type { AirQualityService, GeocodingService } from "@/services/air-quality/types";
import type {
  AirQualityForecast,
  CommuteMode,
  FamilyProfile,
  GeoLocation,
  Locale,
} from "@/types/domain";

export const TOOL_TIMEOUT_MS = 8_000;
export const MAX_TOOL_CONCURRENCY = 2;
export const MAX_AGENT_TOOL_ROUNDS = 3;
export const MAX_AGENT_TOOL_CALLS = 5;

export const VAYU_TOOL_NAMES = [
  "lookup_city_air_quality",
  "calculate_commute_impact",
  "find_practical_low_exposure_window",
] as const;

export type VayuToolName = (typeof VAYU_TOOL_NAMES)[number];

const ALLOWED_TOOL_NAME_SET = new Set<string>(VAYU_TOOL_NAMES);

const SUPPORTED_TOOL_COMMUTE_MODES: readonly Exclude<CommuteMode, "walk_cycle">[] = [
  "car_petrol",
  "car_diesel",
  "car_cng",
  "car_electric",
  "two_wheeler",
  "two_wheeler_electric",
  "bus",
  "metro_rail",
  "carpool",
  "walk",
  "cycle",
  "work_from_home",
];

export const lookupCityAirQualityArgsSchema = z
  .object({
    city: z
      .string()
      .trim()
      .min(2, "City name must contain at least 2 characters.")
      .max(80, "City name must be 80 characters or fewer."),
  })
  .strict();

export const commuteDistanceBasisSchema = z.enum([
  "round_trip",
  "one_way",
  "ambiguous",
]);

export type CommuteDistanceBasis = z.infer<typeof commuteDistanceBasisSchema>;

export const calculateCommuteImpactArgsSchema = z
  .object({
    baselineMode: commuteModeSchema,
    alternativeMode: commuteModeSchema,
    distanceKm: z
      .number()
      .finite("Distance must be finite.")
      .min(0, "Distance cannot be negative.")
      .max(500, "Distance cannot exceed 500 km.")
      .optional(),
    roundTripDistanceKm: z
      .number()
      .finite("Round-trip distance must be finite.")
      .min(0, "Round-trip distance cannot be negative.")
      .max(500, "Daily round-trip distance cannot exceed 500 km.")
      .optional(),
    distanceBasis: commuteDistanceBasisSchema.optional(),
    travelDaysPerWeek: z.number().int().min(0).max(7).optional(),
    workingWeeksPerYear: z.number().int().min(1).max(52).optional(),
    baselineOccupancy: z.number().int().min(1).max(6).optional(),
    alternativeOccupancy: z.number().int().min(1).max(6).optional(),
  })
  .strict()
  .refine(
    (d) => d.distanceKm !== undefined || d.roundTripDistanceKm !== undefined,
    {
      message: "Either distanceKm or roundTripDistanceKm is required.",
    }
  );

export const findLowExposureWindowArgsSchema = z
  .object({
    city: z
      .string()
      .trim()
      .min(2, "City name must contain at least 2 characters.")
      .max(80, "City name must be 80 characters or fewer.")
      .optional(),
    horizonHours: z.union([z.literal(24), z.literal(48)]).default(24),
    windowHours: z.union([z.literal(1), z.literal(2)]).default(2),
  })
  .strict();

/**
 * Typed Gemini FunctionDeclarations strictly matching VayuWise AI's server-side
 * Open-Meteo, exposure-window, and deterministic CO2e services.
 */
export const VAYU_GEMINI_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "lookup_city_air_quality",
    description:
      "Fetch modeled US AQI, pollutant concentrations (PM2.5, PM10, NO2, O3, SO2, CO), dominant pollutant, provenance, and timestamps for a requested city using Open-Meteo geocoding and CAMS air quality services. Use when inspecting another city OR for EACH city in a multi-city comparison.",
    parameters: {
      type: "OBJECT" as Type,
      properties: {
        city: {
          type: "STRING" as Type,
          description:
            "Clean city or town name without temporal modifiers such as 'now' or 'today' (for example 'Delhi', 'Noida', 'Mumbai', 'Bengaluru', or 'London').",
        },
      },
      required: ["city"],
    },
  },
  {
    name: "calculate_commute_impact",
    description:
      "Deterministically compare operational CO2/CO2e commute emissions between a baseline transport mode and an alternative mode using VayuWise AI's audited emission factor registry (CEA v20.0, India GHG v1.0, UK DESNZ 2024). Always distinguish one_way vs round_trip vs ambiguous daily distance.",
    parameters: {
      type: "OBJECT" as Type,
      properties: {
        baselineMode: {
          type: "STRING" as Type,
          description: "Current or baseline transport mode.",
          format: "enum",
          enum: [...SUPPORTED_TOOL_COMMUTE_MODES],
        },
        alternativeMode: {
          type: "STRING" as Type,
          description: "Alternative transport mode to compare against baselineMode.",
          format: "enum",
          enum: [...SUPPORTED_TOOL_COMMUTE_MODES],
        },
        distanceKm: {
          type: "NUMBER" as Type,
          description:
            "Distance stated by the user in kilometers (0 to 500). Pass raw user distance here and set distanceBasis accurately.",
        },
        distanceBasis: {
          type: "STRING" as Type,
          description:
            "Set 'round_trip' ONLY if user explicitly confirmed total daily round-trip; set 'one_way' if user stated one-way/each-way distance (server doubles to daily round-trip); set 'ambiguous' if user said e.g. '20 km daily' without clarifying one-way vs round-trip.",
          format: "enum",
          enum: ["round_trip", "one_way", "ambiguous"],
        },
        travelDaysPerWeek: {
          type: "INTEGER" as Type,
          description: "Active commute days per week (0 to 7). Defaults to user profile or 5.",
        },
        workingWeeksPerYear: {
          type: "INTEGER" as Type,
          description: "Working/travel weeks per year (1 to 52). Defaults to user profile or 48.",
        },
        baselineOccupancy: {
          type: "INTEGER" as Type,
          description: "Passengers sharing baseline vehicle (for car/carpool/two-wheeler).",
        },
        alternativeOccupancy: {
          type: "INTEGER" as Type,
          description: "Passengers sharing alternative vehicle (2 to 5 for carpool).",
        },
      },
      required: ["baselineMode", "alternativeMode", "distanceKm", "distanceBasis"],
    },
  },
  {
    name: "find_practical_low_exposure_window",
    description:
      "Find relatively lower-exposure 1-hour or 2-hour contiguous forecast windows and practical daytime errand timing over a 24h or 48h horizon from modeled Open-Meteo hourly US AQI data. Never claim lower AQI hours guarantee safe air.",
    parameters: {
      type: "OBJECT" as Type,
      properties: {
        city: {
          type: "STRING" as Type,
          description:
            "Optional city name. Omit to analyze the user's currently selected location.",
        },
        horizonHours: {
          type: "INTEGER" as Type,
          description: "Forecast horizon in hours: 24 or 48.",
        },
        windowHours: {
          type: "INTEGER" as Type,
          description: "Contiguous window length in hours: 1 or 2.",
        },
      },
    },
  },
];

export interface ToolExecutionDependencies {
  airQualityService?: AirQualityService;
  geocodingService?: GeocodingService;
}

export interface AgentToolContext {
  context: GeminiAirQualityContext;
  location: GeoLocation;
  forecast?: AirQualityForecast;
  profile?: FamilyProfile;
  locale: Locale;
  userMessage?: string;
  toolTimeoutMs?: number;
  deps?: ToolExecutionDependencies;
}

export interface VerifiedCityEvidence {
  city: string;
  queryCity: string;
  usAqi: number | null;
  status: "success" | "failed";
  resolvedLocationKey?: string;
}

export interface SingleToolExecutionOutcome {
  toolName: string;
  callId?: string;
  canonicalKey: string;
  deduplicated?: boolean;
  record: ToolExecutionRecord;
  responsePart: Part;
  groundedNumbers: number[];
  verifiedCityEvidence?: VerifiedCityEvidence;
}

const NON_CITY_WORDS =
  /\b(car|petrol|diesel|cng|metro|bus|bike|cycle|walk|ev|electric|commute|distance|daily|indoor|outdoor|air|quality|pollution|aqi|smog|exposure|window)\b/i;

export function isComparisonPrompt(message: string): boolean {
  return /(\bcompare\b|\bcomparison\b|\bversus\b|\bvs\.?\b|\bwhich\s+(?:city|one)\b|\bworse\s+(?:air|pollution|aqi)\b|\bbetter\s+(?:air|pollution|aqi)\b|\bcompared\s+to\b|\bतुलना\b)/i.test(
    message
  );
}

/**
 * Normalizes a city lookup string by removing temporal modifiers ("now",
 * "currently", "today"), noise labels ("air quality", "AQI"), punctuation,
 * and leading prepositions before geocoding or cache-key generation.
 */
export function normalizeCityLookupInput(raw: string): string {
  return sanitizeModelText(raw)
    .replace(
      /\b(?:right\s+now|at\s+the\s+moment|this\s+(?:morning|afternoon|evening|week)|currently|presently|today|tonight|tomorrow|yesterday|now)\b/gi,
      " "
    )
    .replace(
      /\b(?:city|cities|the|current|latest|live|real[- ]?time|air\s+quality|aqi|pollution|level|levels|smog)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .replace(/^[\s"'`.,:;!?()\-]+|[\s"'`.,:;!?()\-]+$/g, "")
    .replace(/^(?:in|of|for|at|from|between)\s+/i, "")
    .replace(/\s+(?:in|of|for|at|from)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanMatchedCityCandidate(raw: string): string | null {
  const cleaned = normalizeCityLookupInput(raw);
  if (cleaned.length < 2 || cleaned.length > 45 || NON_CITY_WORDS.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Extracts up to 2 explicitly compared city names when a user prompt asks for
 * a multi-city air-quality comparison (e.g., "Compare Delhi and Noida").
 */
export function extractComparisonCities(message: string): string[] {
  if (!isComparisonPrompt(message)) return [];

  const patterns = [
    /\bcompare\s+(?:(?:the\s+)?(?:current\s+)?(?:air\s+quality|aqi|pollution|smog)\s+)?(?:(?:right\s+now|currently|today|now)\s+)?(?:(?:in|of|for|between)\s+)?([A-Za-z][A-Za-z\s.-]{1,40}?)\s+(?:and|vs\.?|versus|with|to)\s+([A-Za-z][A-Za-z\s.-]{1,40}?)(?=[?.!,;:]|\s+(?:air\s+quality|aqi|pollution|smog|right\s+now|currently|today|now|this|which|what|who|for)\b|$)/i,
    /\bbetween\s+([A-Za-z][A-Za-z\s.-]{1,40}?)\s+and\s+([A-Za-z][A-Za-z\s.-]{1,40}?)(?=[?.!,;:]|\s+(?:air\s+quality|aqi|pollution|smog|right\s+now|currently|today|now|which|what)\b|$)/i,
    /(?:in|of)\s+([A-Za-z][A-Za-z\s.-]{1,35}?)\s+(?:and|vs\.?|versus|compared\s+to|with)\s+([A-Za-z][A-Za-z\s.-]{1,35}?)(?=[?.!,;:]|\s+(?:air\s+quality|aqi|pollution|smog|right\s+now|currently|today|now|which|what|who|for|is|has)\b|$)/i,
    /\b([A-Za-z][A-Za-z\s.-]{1,30}?)\s+(?:vs\.?|versus)\s+([A-Za-z][A-Za-z\s.-]{1,30}?)(?=[?.!,;:]|\s+(?:air\s+quality|aqi|pollution|smog|right\s+now|currently|today|now|which)\b|$)/i,
  ];

  for (const regex of patterns) {
    const match = regex.exec(message);
    if (!match?.[1] || !match[2]) continue;
    const cityA = cleanMatchedCityCandidate(match[1]);
    const cityB = cleanMatchedCityCandidate(match[2]);
    if (cityA && cityB) {
      const normA = normalizeLocationQuery(cityA).toLowerCase();
      const normB = normalizeLocationQuery(cityB).toLowerCase();
      if (normA !== normB) {
        return [cityA, cityB];
      }
    }
  }
  return [];
}

/**
 * Returns comparison target city names that do not yet have an independent
 * `lookup_city_air_quality` record in the current request.
 */
export function findMissingComparisonCities(
  message: string,
  activeLocationName: string,
  executedOutcomes: readonly SingleToolExecutionOutcome[]
): string[] {
  const targets = extractComparisonCities(message);
  const queriedCanonical = new Set<string>();

  for (const outcome of executedOutcomes) {
    if (outcome.toolName !== "lookup_city_air_quality") continue;
    if (outcome.verifiedCityEvidence?.queryCity) {
      const cleanQ = normalizeCityLookupInput(outcome.verifiedCityEvidence.queryCity);
      if (cleanQ) {
        queriedCanonical.add(normalizeLocationQuery(cleanQ).toLowerCase());
        queriedCanonical.add(cleanQ.toLowerCase());
      }
    }
    if (outcome.verifiedCityEvidence?.city) {
      const cleanC = normalizeCityLookupInput(outcome.verifiedCityEvidence.city);
      if (cleanC) {
        queriedCanonical.add(normalizeLocationQuery(cleanC).toLowerCase());
        queriedCanonical.add(cleanC.toLowerCase());
      }
    }
  }

  if (targets.length >= 2) {
    return targets.filter((city) => {
      const cleaned = normalizeCityLookupInput(city) || city.trim();
      const canonical = normalizeLocationQuery(cleaned).toLowerCase();
      return (
        !queriedCanonical.has(canonical) &&
        !queriedCanonical.has(cleaned.toLowerCase())
      );
    });
  }

  // Fallback check: if user asked to compare active city + 1 tool lookup already ran
  if (isComparisonPrompt(message) && queriedCanonical.size === 1) {
    const activeCanonical = normalizeLocationQuery(activeLocationName).toLowerCase();
    const activeShort = activeLocationName.trim().toLowerCase();
    const mentionsActive =
      message.toLowerCase().includes(activeShort) ||
      (activeCanonical === "new delhi" && /\bdelhi\b/i.test(message)) ||
      (activeCanonical === "bengaluru" && /\bbangalore\b/i.test(message)) ||
      (activeCanonical === "mumbai" && /\bbombay\b/i.test(message));

    if (mentionsActive && !queriedCanonical.has(activeCanonical)) {
      return [activeLocationName];
    }
  }

  return [];
}

export function inferDistanceBasisFromMessage(
  message?: string
): CommuteDistanceBasis | null {
  if (!message || !message.trim()) return null;
  if (/\b(?:one[- ]?way|each[- ]?way|single[- ]?trip)\b|एक तरफ/i.test(message)) {
    return "one_way";
  }
  if (
    /\b(?:round[- ]?trip|both[- ]?ways|to[- ]?and[- ]?from|total\s+daily|return\s+trip)\b|दोनों तरफ/i.test(
      message
    )
  ) {
    return "round_trip";
  }
  if (/\b\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?)\b/i.test(message)) {
    return "ambiguous";
  }
  return null;
}

function sanitizeSafeLabelToken(raw: string): string {
  return sanitizeModelText(raw).replace(/[\r\n\t]+/g, " ").slice(0, 60);
}

/**
 * Deterministic key-sorted serializer so identical tool calls share an exact
 * deduplication fingerprint regardless of argument key order.
 */
export function stableSerializeArgs(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerializeArgs(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableSerializeArgs(v)}`)
    .join(",")}}`;
}

export function buildFunctionResponsePart(params: {
  id?: string;
  name: string;
  response: Record<string, unknown>;
}): Part {
  return {
    functionResponse: params.id
      ? { id: params.id, name: params.name, response: params.response }
      : { name: params.name, response: params.response },
  };
}

function makeToolLabel(
  toolName: string,
  locale: Locale,
  cityLabel?: string
): string {
  const safeCity = cityLabel ? sanitizeSafeLabelToken(cityLabel) : "";
  if (toolName === "lookup_city_air_quality") {
    if (safeCity) {
      return locale === "hi"
        ? `${safeCity} की वायु गुणवत्ता जांच`
        : `Checking ${safeCity} air quality`;
    }
    return locale === "hi" ? "शहर की वायु गुणवत्ता जांच" : "Checking city air quality";
  }
  if (toolName === "calculate_commute_impact") {
    return locale === "hi" ? "आवागमन उत्सर्जन तुलना" : "Comparing commute emissions";
  }
  if (toolName === "find_practical_low_exposure_window") {
    if (safeCity) {
      return locale === "hi"
        ? `${safeCity} में कम-प्रदूषण अवधि जांच`
        : `Finding lower-exposure windows in ${safeCity}`;
    }
    return locale === "hi"
      ? "कम-प्रदूषण समय अवधि जांच"
      : "Finding lower-exposure windows";
  }
  return locale === "hi" ? "अमान्य टूल अनुरोध अस्वीकृत" : "Rejected unsupported tool call";
}

function classifySafeToolError(err: unknown): {
  code: string;
  message: string;
} {
  if (err instanceof UpstreamApiError) {
    return {
      code: err.code,
      message:
        err.code === "TIMEOUT"
          ? "External air-quality lookup timed out."
          : err.code === "RATE_LIMITED"
            ? "Open-Meteo rate limit reached; try again shortly."
            : "External air-quality data service is temporarily unavailable.",
    };
  }
  if (err instanceof Error && err.name === "AbortError") {
    return {
      code: "TIMEOUT",
      message: "Tool execution timed out or was cancelled.",
    };
  }
  return {
    code: "TOOL_EXECUTION_ERROR",
    message: "Tool could not complete with the supplied inputs.",
  };
}

async function runWithLinkedTimeout<T>(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      const abortErr = new Error("Request cancelled.");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(10, timeoutMs));

  let abortRejector: ((reason?: unknown) => void) | null = null;
  const abortPromise = new Promise<never>((_, reject) => {
    abortRejector = reject;
  });

  const onLocalAbort = () => {
    const abortErr = new Error(
      timedOut ? "Tool request timed out." : "Request cancelled."
    );
    abortErr.name = "AbortError";
    abortRejector?.(abortErr);
  };
  controller.signal.addEventListener("abort", onLocalAbort, { once: true });

  try {
    return await Promise.race([fn(controller.signal), abortPromise]);
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener("abort", onLocalAbort);
    if (parentSignal) {
      parentSignal.removeEventListener("abort", onParentAbort);
    }
  }
}

interface HandlerResult {
  status: "success" | "failed";
  label: string;
  dataSource: string;
  summary: string;
  technicalDetails?: string;
  output: Record<string, unknown>;
  groundedNumbers: number[];
  verifiedCityEvidence?: VerifiedCityEvidence;
}

async function handleLookupCityAirQuality(
  rawArgs: unknown,
  ctx: AgentToolContext,
  signal: AbortSignal
): Promise<HandlerResult> {
  const parsed = lookupCityAirQualityArgsSchema.safeParse(rawArgs ?? {});
  const rawCity =
    typeof rawArgs === "object" &&
    rawArgs !== null &&
    "city" in rawArgs &&
    typeof (rawArgs as { city?: unknown }).city === "string"
      ? (rawArgs as { city: string }).city
      : undefined;

  const label = makeToolLabel("lookup_city_air_quality", ctx.locale, rawCity);
  const dataSource = "Open-Meteo Geocoding & Air Quality API (Copernicus CAMS Modeled)";

  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message ?? "Invalid city argument.";
    return {
      status: "failed",
      label,
      dataSource,
      summary: sanitizeModelText(`Invalid city input: ${issue}`),
      output: { error: { code: "INVALID_ARGUMENTS", message: issue } },
      groundedNumbers: [],
      verifiedCityEvidence: rawCity
        ? {
            city: sanitizeSafeLabelToken(rawCity),
            queryCity: sanitizeSafeLabelToken(rawCity),
            usAqi: null,
            status: "failed",
          }
        : undefined,
    };
  }

  const normalizedInput = normalizeCityLookupInput(parsed.data.city);
  if (normalizedInput.length < 2) {
    return {
      status: "failed",
      label,
      dataSource: "Open-Meteo Geocoding API (GeoNames)",
      summary: sanitizeModelText("City name is empty after removing temporal words."),
      output: {
        error: {
          code: "INVALID_ARGUMENTS",
          message: "Provide a valid city name without temporal modifiers alone.",
        },
      },
      groundedNumbers: [],
      verifiedCityEvidence: rawCity
        ? {
            city: sanitizeSafeLabelToken(rawCity),
            queryCity: sanitizeSafeLabelToken(rawCity),
            usAqi: null,
            status: "failed",
          }
        : undefined,
    };
  }

  const cleanCityQuery = sanitizeSafeLabelToken(normalizedInput);
  const resolvedLabel = makeToolLabel("lookup_city_air_quality", ctx.locale, cleanCityQuery);
  const geocoder = ctx.deps?.geocodingService ?? openMeteoGeocodingService;
  const aqService = ctx.deps?.airQualityService ?? openMeteoAirQualityService;

  const matches = await geocoder.searchLocations(cleanCityQuery, 3, signal);
  const match = matches[0];
  if (!match) {
    return {
      status: "failed",
      label: resolvedLabel,
      dataSource: "Open-Meteo Geocoding API (GeoNames)",
      summary:
        ctx.locale === "hi"
          ? `${cleanCityQuery} के लिए कोई मिलान स्थान नहीं मिला।`
          : `No matching location found for "${cleanCityQuery}".`,
      output: {
        error: {
          code: "CITY_NOT_FOUND",
          message: `No matching city found in Open-Meteo geocoding for "${cleanCityQuery}".`,
        },
      },
      groundedNumbers: [],
      verifiedCityEvidence: {
        city: cleanCityQuery,
        queryCity: cleanCityQuery,
        usAqi: null,
        status: "failed",
      },
    };
  }

  const forecast = await aqService.getForecast(match, {
    forecastDays: 1,
    signal,
  });

  const aqiBand = classifyUsAqi(forecast.current.usAqi);
  const roundedAqi = aqiBand.roundedValue;
  const severity =
    ctx.locale === "hi"
      ? (aqiBand.band?.labelHi ?? "अनुपलब्ध")
      : (aqiBand.band?.labelEn ?? "Unavailable");
  const safeMatchedCity = sanitizeSafeLabelToken(forecast.location.name);
  const pm25 = forecast.current.pollutants.pm25;
  const pm25Text = pm25 !== null ? `, PM2.5 ${pm25.toFixed(1)} µg/m³` : "";
  const sourceLabel = `Open-Meteo / CAMS (${forecast.provenance.dataSourceType})`;
  const localModelTime = forecast.provenance.modelTimestampIso
    ? formatDateTimeInTz(
        forecast.provenance.modelTimestampIso,
        forecast.location.timezone
      )
    : undefined;

  const summary =
    roundedAqi !== null
      ? `${safeMatchedCity}: US AQI ${roundedAqi} (${severity})${pm25Text} · ${forecast.provenance.dataSourceType}`
      : `${safeMatchedCity}: US AQI unavailable (${forecast.provenance.dataSourceType})`;

  const technicalDetails = [
    `Standard: ${forecast.provenance.aqiStandard} (modeled CAMS, not CPCB station)`,
    localModelTime
      ? `Model time (${forecast.location.timezone}): ${localModelTime}`
      : undefined,
    `Coords: ${forecast.location.latitude.toFixed(2)}, ${forecast.location.longitude.toFixed(2)}`,
  ]
    .filter(Boolean)
    .join(" | ");

  const payload = {
    untrustedExternalObservation: true,
    city: {
      name: safeMatchedCity,
      region: forecast.location.region ? sanitizeSafeLabelToken(forecast.location.region) : undefined,
      country: sanitizeSafeLabelToken(forecast.location.country),
      countryCode: sanitizeSafeLabelToken(forecast.location.countryCode),
    },
    coordinates: {
      latitude: forecast.location.latitude,
      longitude: forecast.location.longitude,
      timezone: forecast.location.timezone,
    },
    usAqi: roundedAqi,
    severityLabel: aqiBand.band?.labelEn ?? "Unavailable",
    aqiStandard: forecast.provenance.aqiStandard,
    standardDistinction:
      "US_AQI modeled from Copernicus CAMS via Open-Meteo — distinct from official Indian CPCB NAQI station measurements. Never present as ground-station CPCB NAQI.",
    dominantPollutant: forecast.dominantPollutant
      ? {
          key: forecast.dominantPollutant,
          symbol: POLLUTANT_DISPLAY_META[forecast.dominantPollutant].symbol,
          reason: forecast.dominantPollutantReason,
        }
      : null,
    pollutants: forecast.current.pollutants,
    units: forecast.units,
    provenance: {
      sourceName: forecast.provenance.sourceName,
      sourceUrl: forecast.provenance.sourceUrl,
      dataSourceType: forecast.provenance.dataSourceType,
      observationBasis: "modeled_regional_cams_forecast_not_station_measured",
      modelTimestampIso: forecast.provenance.modelTimestampIso,
      modelTimestampLocal: localModelTime,
      fetchedAtIso: forecast.provenance.fetchedAtIso,
      freshnessStatus: forecast.provenance.freshnessStatus,
      isStale: forecast.provenance.isStale,
    },
  };

  return {
    status: "success",
    label: makeToolLabel("lookup_city_air_quality", ctx.locale, safeMatchedCity),
    dataSource: sourceLabel,
    summary: sanitizeModelText(summary),
    technicalDetails: sanitizeModelText(technicalDetails),
    output: { output: payload },
    groundedNumbers: roundedAqi !== null ? [roundedAqi] : [],
    verifiedCityEvidence: {
      city: safeMatchedCity,
      queryCity: cleanCityQuery,
      usAqi: roundedAqi,
      status: "success",
      resolvedLocationKey: `${match.id}:${normalizeLocationQuery(match.name).toLowerCase()}`,
    },
  };
}

function resolveCommuteDistanceScenario(
  data: z.infer<typeof calculateCommuteImpactArgsSchema>,
  userMessage?: string,
  profile?: FamilyProfile
):
  | {
      ok: true;
      rawInputDistanceKm: number;
      roundTripDistanceKm: number;
      distanceBasis: CommuteDistanceBasis;
      assumptionDisclosure: string | null;
      distanceBasisNoteEn: string;
      distanceBasisNoteHi: string;
    }
  | { ok: false; message: string } {
  const inferred = inferDistanceBasisFromMessage(userMessage);
  const usingLegacyRoundTripField =
    data.distanceKm === undefined && data.roundTripDistanceKm !== undefined;
  const rawInputDistanceKm = data.distanceKm ?? data.roundTripDistanceKm ?? 0;

  let resolvedBasis: CommuteDistanceBasis;
  if (data.distanceBasis === "one_way") {
    resolvedBasis = "one_way";
  } else if (data.distanceBasis === "ambiguous") {
    resolvedBasis = "ambiguous";
  } else if (data.distanceBasis === "round_trip") {
    resolvedBasis = inferred === "ambiguous" ? "ambiguous" : "round_trip";
  } else if (usingLegacyRoundTripField) {
    resolvedBasis = inferred === "ambiguous" ? "ambiguous" : "round_trip";
  } else {
    resolvedBasis = inferred ?? profile?.commuteDistanceBasis ?? "round_trip";
  }

  const roundTripDistanceKm =
    resolvedBasis === "one_way" ? rawInputDistanceKm * 2 : rawInputDistanceKm;

  if (roundTripDistanceKm > 500) {
    return {
      ok: false,
      message: "Daily round-trip distance after one-way doubling cannot exceed 500 km.",
    };
  }

  if (resolvedBasis === "one_way") {
    return {
      ok: true,
      rawInputDistanceKm,
      roundTripDistanceKm,
      distanceBasis: "one_way",
      assumptionDisclosure: null,
      distanceBasisNoteEn: `${rawInputDistanceKm} km each way (${roundTripDistanceKm} km total daily round-trip).`,
      distanceBasisNoteHi: `${rawInputDistanceKm} km एक तरफ (${roundTripDistanceKm} km कुल दैनिक आवागमन)।`,
    };
  }

  if (resolvedBasis === "ambiguous") {
    const doubled = Number((rawInputDistanceKm * 2).toFixed(2));
    return {
      ok: true,
      rawInputDistanceKm,
      roundTripDistanceKm,
      distanceBasis: "ambiguous",
      assumptionDisclosure: `Distance basis not specified; assumed ${rawInputDistanceKm} km is total daily round-trip. If ${rawInputDistanceKm} km is one-way, total daily distance would be ${doubled} km and estimated savings would double.`,
      distanceBasisNoteEn: `Assumed ${roundTripDistanceKm} km total daily round-trip (if ${rawInputDistanceKm} km is one-way, daily total is ${doubled} km).`,
      distanceBasisNoteHi: `${roundTripDistanceKm} km को कुल दैनिक आवागमन माना गया है (यदि ${rawInputDistanceKm} km एक तरफ है, तो कुल दूरी ${doubled} km होगी और अनुमान दोगुना होगा)।`,
    };
  }

  return {
    ok: true,
    rawInputDistanceKm,
    roundTripDistanceKm,
    distanceBasis: "round_trip",
    assumptionDisclosure: null,
    distanceBasisNoteEn: `${roundTripDistanceKm} km total daily round-trip.`,
    distanceBasisNoteHi: `${roundTripDistanceKm} km कुल दैनिक आवागमन।`,
  };
}

function handleCalculateCommuteImpact(
  rawArgs: unknown,
  ctx: AgentToolContext
): HandlerResult {
  const label = makeToolLabel("calculate_commute_impact", ctx.locale);
  const dataSource = `VayuWise Deterministic Engine (${EMISSION_FACTOR_REGISTRY_VERSION}: CEA v20.0 / India GHG v1.0 / UK DESNZ 2024)`;

  const parsed = calculateCommuteImpactArgsSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message ?? "Invalid commute comparison arguments.";
    return {
      status: "failed",
      label,
      dataSource,
      summary: sanitizeModelText(`Invalid transport parameters: ${issue}`),
      output: { error: { code: "INVALID_ARGUMENTS", message: issue } },
      groundedNumbers: [],
    };
  }

  const distanceResolution = resolveCommuteDistanceScenario(
    parsed.data,
    ctx.userMessage,
    ctx.profile
  );
  if (!distanceResolution.ok) {
    return {
      status: "failed",
      label,
      dataSource,
      summary: sanitizeModelText(distanceResolution.message),
      output: {
        error: {
          code: "INVALID_ARGUMENTS",
          message: distanceResolution.message,
        },
      },
      groundedNumbers: [],
    };
  }

  const defaultDays = ctx.profile?.commuteDaysPerWeek ?? ctx.context.nonSensitiveProfileSummary.commuteDaysPerWeek ?? 5;
  const defaultWeeks = ctx.profile?.workingWeeksPerYear ?? 48;
  const travelDaysPerWeek = parsed.data.travelDaysPerWeek ?? defaultDays;
  const workingWeeksPerYear = parsed.data.workingWeeksPerYear ?? defaultWeeks;

  try {
    const comparison = compareTransportScenarios({
      baseline: {
        mode: parsed.data.baselineMode,
        roundTripDistanceKm: distanceResolution.roundTripDistanceKm,
        travelDaysPerWeek,
        workingWeeksPerYear,
        occupancy: parsed.data.baselineOccupancy,
      },
      alternative: {
        mode: parsed.data.alternativeMode,
        roundTripDistanceKm: distanceResolution.roundTripDistanceKm,
        travelDaysPerWeek,
        workingWeeksPerYear,
        occupancy: parsed.data.alternativeOccupancy,
      },
    });

    const pctText =
      comparison.percentageChange !== null
        ? ` (${Math.abs(comparison.percentageChange).toFixed(1)}%)`
        : "";
    const absAnnual = Math.abs(comparison.avoidedAnnualKgCo2e).toFixed(1);
    const signedAltMinusBaseAnnual = -comparison.avoidedAnnualKgCo2e;
    const signedAltMinusBaseDaily = -comparison.avoidedDailyKgCo2e;
    const signedAnnualStr = `${signedAltMinusBaseAnnual > 0 ? "+" : ""}${signedAltMinusBaseAnnual.toFixed(1)}`;
    const signedDailyStr = `${signedAltMinusBaseDaily > 0 ? "+" : ""}${signedAltMinusBaseDaily.toFixed(3)}`;

    let headlineSummary: string;
    if (comparison.avoidedAnnualKgCo2e > 0) {
      headlineSummary =
        ctx.locale === "hi"
          ? `अनुमानित वार्षिक परिचालन उत्सर्जन कमी: ${absAnnual} kg CO2e${pctText}। ${distanceResolution.distanceBasisNoteHi}`
          : `Estimated annual emissions reduction: ${absAnnual} kg CO2e${pctText}. ${distanceResolution.distanceBasisNoteEn}`;
    } else if (comparison.isNegativeSavings) {
      headlineSummary =
        ctx.locale === "hi"
          ? `अनुमानित वार्षिक परिचालन उत्सर्जन वृद्धि: +${absAnnual} kg CO2e${pctText}। ${distanceResolution.distanceBasisNoteHi}`
          : `Estimated annual emissions increase: +${absAnnual} kg CO2e${pctText}. ${distanceResolution.distanceBasisNoteEn}`;
    } else {
      headlineSummary =
        ctx.locale === "hi"
          ? `अनुमानित परिचालन उत्सर्जन में कोई बदलाव नहीं (0.0 kg CO2e/वर्ष)। ${distanceResolution.distanceBasisNoteHi}`
          : `No change in estimated operational emissions (0.0 kg CO2e/yr). ${distanceResolution.distanceBasisNoteEn}`;
    }

    const technicalDetails = [
      `Signed delta (alternative − baseline): ${signedAnnualStr} kg CO2e/yr (${signedDailyStr} kg/day)`,
      `Distance basis: ${distanceResolution.distanceBasis} (${distanceResolution.roundTripDistanceKm} km/day round-trip × ${travelDaysPerWeek}d × ${workingWeeksPerYear}w)`,
      `Scope: operational only (${comparison.baseline.factor.calculationBoundary} vs ${comparison.alternative.factor.calculationBoundary}; excludes full vehicle lifecycle)`,
    ].join(" | ");

    const groundedNumbers = [
      comparison.baseline.dailyKgCo2e,
      comparison.baseline.weeklyKgCo2e,
      comparison.baseline.monthlyKgCo2e,
      comparison.baseline.annualKgCo2e,
      comparison.alternative.dailyKgCo2e,
      comparison.alternative.weeklyKgCo2e,
      comparison.alternative.monthlyKgCo2e,
      comparison.alternative.annualKgCo2e,
      comparison.avoidedDailyKgCo2e,
      comparison.avoidedWeeklyKgCo2e,
      comparison.avoidedMonthlyKgCo2e,
      comparison.avoidedAnnualKgCo2e,
      comparison.percentageChange,
      Math.round(comparison.avoidedAnnualKgCo2e),
    ].filter((n): n is number => typeof n === "number" && Number.isFinite(n));

    return {
      status: "success",
      label,
      dataSource,
      summary: sanitizeModelText(headlineSummary),
      technicalDetails: sanitizeModelText(technicalDetails),
      output: {
        output: {
          registryVersion: comparison.registryVersion,
          distanceResolution: {
            statedDistanceKm: distanceResolution.rawInputDistanceKm,
            distanceBasis: distanceResolution.distanceBasis,
            effectiveRoundTripKm: distanceResolution.roundTripDistanceKm,
            assumptionDisclosure: distanceResolution.assumptionDisclosure,
            basisNote: distanceResolution.distanceBasisNoteEn,
          },
          presentation: {
            headlineReductionLabel:
              comparison.avoidedAnnualKgCo2e > 0
                ? `Estimated annual emissions reduction: ${absAnnual} kg CO2e${pctText}.`
                : comparison.isNegativeSavings
                  ? `Estimated annual emissions increase: +${absAnnual} kg CO2e${pctText}.`
                  : "No change in estimated annual operational emissions (0.0 kg CO2e).",
            signedAlternativeMinusBaselineKgCo2ePerYear: Number(
              signedAltMinusBaseAnnual.toFixed(3)
            ),
            signedAlternativeMinusBaselineKgCo2ePerDay: Number(
              signedAltMinusBaseDaily.toFixed(4)
            ),
            scopeNote:
              "Operational tailpipe/grid-electricity emissions only — excludes vehicle manufacturing, battery production, and fuel refining (not full lifecycle).",
          },
          baseline: {
            mode: comparison.baseline.mode,
            label: comparison.baseline.factor.labelEn,
            factorId: comparison.baseline.factor.factorId,
            factorKgCo2e: comparison.baseline.factor.numericalFactorKgCo2e,
            unit: comparison.baseline.factor.unit,
            gasBasis: comparison.baseline.factor.gasBasis,
            calculationBoundary: comparison.baseline.factor.calculationBoundary,
            appliedOccupancy: comparison.baseline.appliedOccupancy,
            dailyKgCo2e: comparison.baseline.dailyKgCo2e,
            weeklyKgCo2e: comparison.baseline.weeklyKgCo2e,
            monthlyKgCo2e: comparison.baseline.monthlyKgCo2e,
            annualKgCo2e: comparison.baseline.annualKgCo2e,
          },
          alternative: {
            mode: comparison.alternative.mode,
            label: comparison.alternative.factor.labelEn,
            factorId: comparison.alternative.factor.factorId,
            factorKgCo2e: comparison.alternative.factor.numericalFactorKgCo2e,
            unit: comparison.alternative.factor.unit,
            gasBasis: comparison.alternative.factor.gasBasis,
            calculationBoundary: comparison.alternative.factor.calculationBoundary,
            appliedOccupancy: comparison.alternative.appliedOccupancy,
            dailyKgCo2e: comparison.alternative.dailyKgCo2e,
            weeklyKgCo2e: comparison.alternative.weeklyKgCo2e,
            monthlyKgCo2e: comparison.alternative.monthlyKgCo2e,
            annualKgCo2e: comparison.alternative.annualKgCo2e,
          },
          avoidedDailyKgCo2e: comparison.avoidedDailyKgCo2e,
          avoidedWeeklyKgCo2e: comparison.avoidedWeeklyKgCo2e,
          avoidedMonthlyKgCo2e: comparison.avoidedMonthlyKgCo2e,
          avoidedAnnualKgCo2e: comparison.avoidedAnnualKgCo2e,
          percentageChange: comparison.percentageChange,
          percentageNote: comparison.percentageNote,
          isNegativeSavings: comparison.isNegativeSavings,
          boundaryNotice: {
            sameBoundary: comparison.boundaryNotice.sameBoundary,
            summary: comparison.boundaryNotice.summaryEn,
          },
          limitations: comparison.limitations,
          verifiedSourceIds: ["CEA_INDIA_CO2_V20", "INDIA_GHG_TRANSPORT", "UK_DESNZ_GHG_2024"],
        },
      },
      groundedNumbers,
    };
  } catch (err) {
    const safeMsg =
      err instanceof Error
        ? sanitizeModelText(err.message)
        : "Unsupported occupancy or transport scenario.";
    return {
      status: "failed",
      label,
      dataSource,
      summary: safeMsg,
      output: { error: { code: "INVALID_SCENARIO", message: safeMsg } },
      groundedNumbers: [],
    };
  }
}

async function handleFindPracticalLowExposureWindow(
  rawArgs: unknown,
  ctx: AgentToolContext,
  signal: AbortSignal
): Promise<HandlerResult> {
  const rawCity =
    typeof rawArgs === "object" &&
    rawArgs !== null &&
    "city" in rawArgs &&
    typeof (rawArgs as { city?: unknown }).city === "string"
      ? (rawArgs as { city: string }).city
      : undefined;

  const fallbackLabel = makeToolLabel(
    "find_practical_low_exposure_window",
    ctx.locale,
    rawCity ?? ctx.location.name
  );
  const dataSource = "Open-Meteo Hourly Forecast (Copernicus CAMS Modeled)";

  const parsed = findLowExposureWindowArgsSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message ?? "Invalid window query parameters.";
    return {
      status: "failed",
      label: fallbackLabel,
      dataSource,
      summary: sanitizeModelText(`Invalid window input: ${issue}`),
      output: { error: { code: "INVALID_ARGUMENTS", message: issue } },
      groundedNumbers: [],
    };
  }

  const geocoder = ctx.deps?.geocodingService ?? openMeteoGeocodingService;
  const aqService = ctx.deps?.airQualityService ?? openMeteoAirQualityService;

  let targetLocation: GeoLocation = ctx.location;
  const cleanedRequested = parsed.data.city
    ? normalizeCityLookupInput(parsed.data.city)
    : undefined;
  const requestedCity =
    cleanedRequested && cleanedRequested.length >= 2
      ? sanitizeSafeLabelToken(cleanedRequested)
      : undefined;

  if (
    requestedCity &&
    requestedCity.toLowerCase() !== ctx.location.name.trim().toLowerCase()
  ) {
    const matches = await geocoder.searchLocations(requestedCity, 3, signal);
    if (!matches[0]) {
      return {
        status: "failed",
        label: makeToolLabel("find_practical_low_exposure_window", ctx.locale, requestedCity),
        dataSource: "Open-Meteo Geocoding API (GeoNames)",
        summary:
          ctx.locale === "hi"
            ? `${requestedCity} के लिए पूर्वानुमान स्थान नहीं मिला।`
            : `No matching location found for "${requestedCity}".`,
        output: {
          error: {
            code: "CITY_NOT_FOUND",
            message: `No matching location found for "${requestedCity}".`,
          },
        },
        groundedNumbers: [],
      };
    }
    targetLocation = matches[0];
  }

  const canReusePrimaryForecast =
    !requestedCity &&
    ctx.forecast &&
    ctx.forecast.hourly.length >= parsed.data.horizonHours &&
    ctx.forecast.provenance.dataSourceType !== "demonstration";

  const forecast = canReusePrimaryForecast && ctx.forecast
    ? ctx.forecast
    : await aqService.getForecast(targetLocation, {
        forecastDays: 3,
        signal,
      });

  const windowAnalysis = findRelativelyLowerExposureWindows(
    forecast.hourly,
    parsed.data.windowHours,
    parsed.data.horizonHours,
    {
      timezone: forecast.location.timezone,
      profile: ctx.profile,
    }
  );
  const summaryStats = summarizeForecast(
    forecast.hourly,
    parsed.data.horizonHours
  );

  const cityDisplay = sanitizeSafeLabelToken(forecast.location.name);
  const tz = forecast.location.timezone || "UTC";
  const practicalWindowLocal = windowAnalysis.practicalWindow
    ? formatWindowWithDateAndTz(
        windowAnalysis.practicalWindow.startIso,
        windowAnalysis.practicalWindow.endIso,
        tz
      )
    : null;
  const lowestDaytimeWindowLocal = windowAnalysis.lowestDaytimeWindow
    ? formatWindowWithDateAndTz(
        windowAnalysis.lowestDaytimeWindow.startIso,
        windowAnalysis.lowestDaytimeWindow.endIso,
        tz
      )
    : null;
  const lowestOverallWindowLocal = windowAnalysis.bestWindow
    ? formatWindowWithDateAndTz(
        windowAnalysis.bestWindow.startIso,
        windowAnalysis.bestWindow.endIso,
        tz
      )
    : null;
  const peakWindowLocal = windowAnalysis.peakWindow
    ? formatWindowWithDateAndTz(
        windowAnalysis.peakWindow.startIso,
        windowAnalysis.peakWindow.endIso,
        tz
      )
    : null;
  const practicalAvg = windowAnalysis.practicalWindow?.averageUsAqi ?? null;
  const fallbackLowestWindow = windowAnalysis.lowestDaytimeWindow ?? windowAnalysis.bestWindow;
  const fallbackLowestLocal = lowestDaytimeWindowLocal ?? lowestOverallWindowLocal;
  const summaryText =
    practicalAvg !== null && practicalWindowLocal
      ? ctx.locale === "hi"
        ? `${cityDisplay} (${parsed.data.horizonHours}h): अपेक्षाकृत कम-प्रदूषण अवधि ${practicalWindowLocal} · मॉडल्ड औसत US AQI ${practicalAvg} (सुरक्षित हवा की गारंटी नहीं)`
        : `${cityDisplay} (${parsed.data.horizonHours}h): relatively lower exposure window ${practicalWindowLocal} · modeled avg US AQI ${practicalAvg} (not guaranteed safe air)`
      : fallbackLowestWindow && fallbackLowestLocal
        ? ctx.locale === "hi"
          ? `${cityDisplay} (${parsed.data.horizonHours}h): सबसे कम सापेक्ष अवधि ${fallbackLowestLocal} · मॉडल्ड औसत US AQI ${fallbackLowestWindow.averageUsAqi} (सुरक्षित हवा की गारंटी नहीं; बाहरी श्रम टालें)`
          : `${cityDisplay} (${parsed.data.horizonHours}h): lowest relative exposure window ${fallbackLowestLocal} · modeled avg US AQI ${fallbackLowestWindow.averageUsAqi} (still elevated — not guaranteed safe air; postpone strenuous outdoor exertion)`
        : ctx.locale === "hi"
          ? `${cityDisplay} (${parsed.data.horizonHours}h): कोई वैध कम-प्रदूषण अवधि नहीं (${tz}); बाहरी श्रम टालें`
          : `${cityDisplay} (${parsed.data.horizonHours}h): no valid lower-AQI forecast window (${tz}); postpone exertion`;

  const technicalDetails = [
    `Timezone: ${tz}`,
    `Modeled horizon: ${parsed.data.horizonHours}h (${summaryStats.availableHours} valid hours)`,
    lowestOverallWindowLocal && windowAnalysis.bestWindow
      ? `Lowest overall: ${lowestOverallWindowLocal} (US AQI ${windowAnalysis.bestWindow.averageUsAqi})`
      : undefined,
    `Source: modeled Open-Meteo/CAMS (never implies safe air)`,
  ]
    .filter(Boolean)
    .join(" | ");

  return {
    status: "success",
    label: makeToolLabel("find_practical_low_exposure_window", ctx.locale, cityDisplay),
    dataSource: `Open-Meteo Hourly Forecast (${forecast.provenance.dataSourceType})`,
    summary: sanitizeModelText(summaryText),
    technicalDetails: sanitizeModelText(technicalDetails),
    output: {
      output: {
        untrustedExternalObservation: true,
        city: cityDisplay,
        timezone: tz,
        horizonHours: parsed.data.horizonHours,
        windowHours: parsed.data.windowHours,
        available: windowAnalysis.available,
        practicalWindow: windowAnalysis.practicalWindow,
        practicalWindowLocal,
        lowestDaytimeWindow: windowAnalysis.lowestDaytimeWindow ?? null,
        lowestDaytimeWindowLocal,
        practicalWindowGuidance:
          ctx.locale === "hi"
            ? windowAnalysis.practicalWindowNoteHi
            : windowAnalysis.practicalWindowNoteEn,
        lowestOverallWindow: windowAnalysis.bestWindow,
        lowestOverallWindowLocal,
        peakWindow: windowAnalysis.peakWindow,
        peakWindowLocal,
        postponeOutdoorExercise: windowAnalysis.postponeOutdoorExercise,
        horizonSummary: {
          availableHours: summaryStats.availableHours,
          unhealthyOrWorseHours: summaryStats.unhealthyOrWorseHours,
          lowestPoint: summaryStats.lowestPoint,
          lowestPointLocal: summaryStats.lowestPoint
            ? formatDateTimeInTz(summaryStats.lowestPoint.timestampIso, tz)
            : null,
          highestPoint: summaryStats.highestPoint,
          highestPointLocal: summaryStats.highestPoint
            ? formatDateTimeInTz(summaryStats.highestPoint.timestampIso, tz)
            : null,
          trend: summaryStats.trend,
        },
        caution:
          ctx.locale === "hi"
            ? windowAnalysis.cautionHi
            : windowAnalysis.cautionEn,
        safetyNotice:
          "Modeled Copernicus CAMS/Open-Meteo forecast comparison only — relatively lower exposure hours do not guarantee safe or clean air and may differ from street-level traffic exposure or official CPCB stations.",
        provenance: {
          sourceName: forecast.provenance.sourceName,
          dataSourceType: forecast.provenance.dataSourceType,
          aqiStandard: forecast.provenance.aqiStandard,
          modelTimestampIso: forecast.provenance.modelTimestampIso,
          isStale: forecast.provenance.isStale,
        },
      },
    },
    groundedNumbers:
      practicalAvg !== null ? [practicalAvg] : [],
    verifiedCityEvidence: {
      city: cityDisplay,
      queryCity: requestedCity ?? cityDisplay,
      usAqi: forecast.current.usAqi !== null ? Math.round(forecast.current.usAqi) : null,
      status: "success",
    },
  };
}

type AllowlistedHandler = (
  rawArgs: unknown,
  ctx: AgentToolContext,
  signal: AbortSignal
) => Promise<HandlerResult>;

const ALLOWLISTED_TOOL_DISPATCHERS: Record<VayuToolName, AllowlistedHandler> = {
  lookup_city_air_quality: handleLookupCityAirQuality,
  calculate_commute_impact: async (rawArgs, ctx) =>
    handleCalculateCommuteImpact(rawArgs, ctx),
  find_practical_low_exposure_window: handleFindPracticalLowExposureWindow,
};

/**
 * Validates and dispatches a single Gemini `FunctionCall` strictly through the
 * explicit allowlist, never trusting model-supplied tool names or arguments.
 */
export async function executeVayuToolCall(params: {
  call: FunctionCall;
  agentContext: AgentToolContext;
  signal?: AbortSignal;
}): Promise<SingleToolExecutionOutcome> {
  const startedAt = Date.now();
  const rawName = typeof params.call.name === "string" ? params.call.name.trim() : "";
  const safeName = sanitizeSafeLabelToken(rawName || "unknown_tool");
  const canonicalKey = `${rawName}:${stableSerializeArgs(params.call.args ?? {})}`;

  if (!ALLOWED_TOOL_NAME_SET.has(rawName) || !Object.hasOwn(ALLOWLISTED_TOOL_DISPATCHERS, rawName)) {
    const label = makeToolLabel(safeName, params.agentContext.locale);
    const summary =
      params.agentContext.locale === "hi"
        ? `अमान्य टूल "${safeName}" सुरक्षा नीति द्वारा अस्वीकृत।`
        : `Rejected unallowlisted tool "${safeName}".`;
    const record: ToolExecutionRecord = {
      toolName: safeName,
      label,
      status: "rejected",
      dataSource: "VayuWise Tool Policy Gate",
      summary: sanitizeModelText(summary),
      durationMs: Math.max(0, Date.now() - startedAt),
    };
    return {
      toolName: safeName,
      callId: params.call.id,
      canonicalKey,
      record,
      responsePart: buildFunctionResponsePart({
        id: params.call.id,
        name: rawName || "unknown_tool",
        response: {
          error: {
            code: "UNKNOWN_TOOL",
            message: "Requested tool is not registered in VayuWise allowlist.",
          },
        },
      }),
      groundedNumbers: [],
    };
  }

  const toolName = rawName as VayuToolName;
  const handler = ALLOWLISTED_TOOL_DISPATCHERS[toolName];
  const timeoutMs = params.agentContext.toolTimeoutMs ?? TOOL_TIMEOUT_MS;

  try {
    const result = await runWithLinkedTimeout(params.signal, timeoutMs, (toolSignal) =>
      handler(params.call.args ?? {}, params.agentContext, toolSignal)
    );
    const durationMs = Math.max(0, Date.now() - startedAt);
    return {
      toolName,
      callId: params.call.id,
      canonicalKey,
      record: {
        toolName,
        label: sanitizeModelText(result.label),
        status: result.status,
        dataSource: sanitizeModelText(result.dataSource),
        summary: sanitizeModelText(result.summary),
        ...(result.technicalDetails
          ? { technicalDetails: sanitizeModelText(result.technicalDetails) }
          : {}),
        durationMs,
      },
      responsePart: buildFunctionResponsePart({
        id: params.call.id,
        name: toolName,
        response: result.output,
      }),
      groundedNumbers: result.groundedNumbers,
      verifiedCityEvidence: result.verifiedCityEvidence,
    };
  } catch (err) {
    const classified = classifySafeToolError(err);
    const durationMs = Math.max(0, Date.now() - startedAt);
    const label = makeToolLabel(toolName, params.agentContext.locale);
    const failedCity =
      toolName === "lookup_city_air_quality" &&
      typeof params.call.args === "object" &&
      params.call.args !== null &&
      "city" in params.call.args &&
      typeof (params.call.args as { city?: unknown }).city === "string"
        ? sanitizeSafeLabelToken((params.call.args as { city: string }).city)
        : undefined;
    return {
      toolName,
      callId: params.call.id,
      canonicalKey,
      record: {
        toolName,
        label,
        status: "failed",
        dataSource: "VayuWise Tool Runtime",
        summary: sanitizeModelText(classified.message),
        durationMs,
      },
      responsePart: buildFunctionResponsePart({
        id: params.call.id,
        name: toolName,
        response: {
          error: {
            code: classified.code,
            message: classified.message,
          },
        },
      }),
      groundedNumbers: [],
      verifiedCityEvidence: failedCity
        ? {
            city: failedCity,
            queryCity: failedCity,
            usAqi: null,
            status: "failed",
          }
        : undefined,
    };
  }
}

/**
 * Canonicalizes tool arguments before deduplication so equivalent calls
 * (e.g. "Delhi", "Delhi now", "New Delhi") share one verified lookup.
 */
function buildCanonicalToolCacheKey(name: string, rawArgs: unknown): string {
  if (
    (name === "lookup_city_air_quality" ||
      name === "find_practical_low_exposure_window") &&
    typeof rawArgs === "object" &&
    rawArgs !== null &&
    "city" in rawArgs &&
    typeof (rawArgs as { city?: unknown }).city === "string"
  ) {
    const cleanedCity = normalizeCityLookupInput((rawArgs as { city: string }).city);
    const canonicalCity =
      cleanedCity.length >= 2
        ? normalizeLocationQuery(cleanedCity).toLowerCase()
        : (rawArgs as { city: string }).city.trim().toLowerCase();
    return `${name}:${stableSerializeArgs({
      ...(rawArgs as Record<string, unknown>),
      city: canonicalCity,
    })}`;
  }
  return `${name}:${stableSerializeArgs(rawArgs ?? {})}`;
}

/**
 * Executes a batch of model-requested function calls within strict per-request
 * budget (`MAX_AGENT_TOOL_CALLS`), duplicate-call prevention, and small bounded
 * read-only concurrency (`MAX_TOOL_CONCURRENCY`).
 */
export async function executeToolCallsBatch(params: {
  calls: FunctionCall[];
  agentContext: AgentToolContext;
  executedCache: Map<string, SingleToolExecutionOutcome>;
  remainingCallBudget: number;
  signal?: AbortSignal;
}): Promise<{
  outcomes: SingleToolExecutionOutcome[];
  newExecutions: number;
  budgetExceeded: boolean;
}> {
  const outcomes = new Array<SingleToolExecutionOutcome>(params.calls.length);
  const pendingSlots: { index: number; call: FunctionCall; cacheKey: string }[] = [];
  let budgetLeft = Math.max(0, params.remainingCallBudget);
  let newExecutions = 0;
  let budgetExceeded = false;

  // Assign cached/budget-rejected outcomes deterministically before launching concurrent workers
  const batchKeysInFlight = new Map<string, Promise<SingleToolExecutionOutcome>>();
  const batchUniqueKeys = new Set<string>();
  const deferredBatchDuplicates: { index: number; call: FunctionCall; cacheKey: string }[] = [];

  for (let i = 0; i < params.calls.length; i++) {
    const call = params.calls[i];
    const name = typeof call.name === "string" ? call.name.trim() : "";
    const cacheKey = buildCanonicalToolCacheKey(name, call.args ?? {});

    const cached = params.executedCache.get(cacheKey);
    if (cached) {
      outcomes[i] = {
        ...cached,
        callId: call.id,
        deduplicated: true,
        responsePart: buildFunctionResponsePart({
          id: call.id,
          name: name || cached.toolName,
          response:
            cached.record.status === "success"
              ? {
                  deduplicatedFromCurrentRequest: true,
                  ...(cached.responsePart.functionResponse?.response ?? {}),
                }
              : cached.responsePart.functionResponse?.response ?? {
                  error: { code: "DUPLICATE_FAILED_CALL", message: cached.record.summary },
                },
        }),
      };
      continue;
    }

    if (batchUniqueKeys.has(cacheKey)) {
      deferredBatchDuplicates.push({ index: i, call, cacheKey });
      continue;
    }

    if (budgetLeft <= 0) {
      budgetExceeded = true;
      const safeName = sanitizeSafeLabelToken(name || "tool");
      outcomes[i] = {
        toolName: safeName,
        callId: call.id,
        canonicalKey: cacheKey,
        record: {
          toolName: safeName,
          label: makeToolLabel(safeName, params.agentContext.locale),
          status: "rejected",
          dataSource: "VayuWise Agent Budget Guard",
          summary:
            params.agentContext.locale === "hi"
              ? "अधिकतम 5 टूल कॉल सीमा पूर्ण हुई; आगे कॉल नहीं चलाया गया।"
              : "Maximum 5 tool calls per request reached; skipped execution.",
          durationMs: 0,
        },
        responsePart: buildFunctionResponsePart({
          id: call.id,
          name: name || "unknown_tool",
          response: {
            error: {
              code: "MAX_TOOL_CALLS_REACHED",
              message:
                "Maximum tool call budget reached for this request. Do not invoke more tools.",
            },
          },
        }),
        groundedNumbers: [],
      };
      continue;
    }

    batchUniqueKeys.add(cacheKey);
    budgetLeft -= 1;
    newExecutions += 1;
    pendingSlots.push({ index: i, call, cacheKey });
  }

  let cursor = 0;
  const workerCount = Math.min(MAX_TOOL_CONCURRENCY, pendingSlots.length);

  const runWorker = async () => {
    while (cursor < pendingSlots.length) {
      const slot = pendingSlots[cursor];
      cursor += 1;
      if (!slot) break;

      let sharedPromise = batchKeysInFlight.get(slot.cacheKey);
      if (!sharedPromise) {
        sharedPromise = executeVayuToolCall({
          call: slot.call,
          agentContext: params.agentContext,
          signal: params.signal,
        });
        batchKeysInFlight.set(slot.cacheKey, sharedPromise);
      }

      const outcome = await sharedPromise;
      params.executedCache.set(slot.cacheKey, outcome);
      outcomes[slot.index] = {
        ...outcome,
        callId: slot.call.id,
        responsePart: buildFunctionResponsePart({
          id: slot.call.id,
          name:
            typeof slot.call.name === "string" && slot.call.name.trim()
              ? slot.call.name.trim()
              : outcome.toolName,
          response: outcome.responsePart.functionResponse?.response ?? {},
        }),
      };
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  for (const dup of deferredBatchDuplicates) {
    const completed = params.executedCache.get(dup.cacheKey);
    const name = typeof dup.call.name === "string" ? dup.call.name.trim() : "";
    if (completed) {
      outcomes[dup.index] = {
        ...completed,
        callId: dup.call.id,
        deduplicated: true,
        responsePart: buildFunctionResponsePart({
          id: dup.call.id,
          name: name || completed.toolName,
          response: {
            deduplicatedFromCurrentRequest: true,
            ...(completed.responsePart.functionResponse?.response ?? {}),
          },
        }),
      };
    }
  }

  return { outcomes, newExecutions, budgetExceeded };
}
