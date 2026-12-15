import { z } from "zod";
import { classifyUsAqi, summarizeForecast } from "@/lib/air-quality/intelligence";
import type {
  AirQualityForecast,
  IndoorPollutionSourceKey,
  ProactiveBaselineSnapshot,
  ProactivePersistedState,
} from "@/types/domain";

export const PROACTIVE_STORAGE_KEY = "vayuwise.proactive.v1";
export const INDOOR_SOURCES_STORAGE_KEY = "vayuwise.indoor.v1";

export const PROACTIVE_DISMISS_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const PROACTIVE_DEFAULT_SNOOZE_HOURS = 4;

export const proactiveCategorySchema = z.enum([
  "outdoor_pollution",
  "smart_ventilation",
  "personalized_commute",
  "indoor_action",
  "sustainability_goal",
  "forecast_change",
]);

export const proactiveStatusSchema = z.enum([
  "viewed",
  "completed",
  "dismissed",
  "snoozed",
  "expired",
]);

export const proactiveLifecycleEntrySchema = z.object({
  id: z.string().min(1).max(120),
  category: proactiveCategorySchema,
  title: z.string().min(1).max(200),
  status: proactiveStatusSchema,
  updatedAtIso: z.string().min(4).max(64),
  expiresAtIso: z.string().max(64).nullable().optional(),
  snoozedUntilIso: z.string().max(64).nullable().optional(),
  cooldownUntilIso: z.string().max(64).nullable().optional(),
  evidenceFingerprint: z.string().min(1).max(240),
  statusNote: z.string().max(260).optional(),
});

export const proactiveBaselineSnapshotSchema = z.object({
  locationId: z.string().min(1).max(80),
  locationName: z.string().min(1).max(120),
  usAqi: z.number().finite().nullable(),
  aqiBandKey: z.string().max(40).nullable(),
  trend24h: z.enum(["rising", "falling", "steady", "insufficient_data", "unknown"]),
  peak24hUsAqi: z.number().finite().nullable(),
  practicalWindowStartIso: z.string().max(64).nullable(),
  modelTimestampIso: z.string().min(1).max(64),
  evaluatedAtIso: z.string().min(1).max(64),
});

export const proactivePersistedStateSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), proactiveLifecycleEntrySchema),
  lastBaseline: proactiveBaselineSnapshotSchema.nullable(),
});

export const indoorSourceKeySchema = z.enum([
  "cooking_emissions",
  "dust_accumulation",
  "poor_ventilation",
  "outdoor_infiltration",
  "incense_candles_combustion",
  "lack_of_filtration",
  "cleaning_household_activity",
]);

export const storedIndoorSourcesSchema = z.object({
  version: z.literal(1),
  sources: z.array(indoorSourceKeySchema).max(7),
});

export const DEFAULT_PROACTIVE_STATE: ProactivePersistedState = {
  version: 1,
  entries: {},
  lastBaseline: null,
};

/**
 * Safely parses `localStorage` JSON for proactive recommendation lifecycle state,
 * falling back cleanly to empty state on corruption or schema mismatch.
 */
export function parseStoredProactiveState(
  raw: string | null
): ProactivePersistedState {
  if (!raw) return DEFAULT_PROACTIVE_STATE;
  try {
    const parsed: unknown = JSON.parse(raw);
    const validated = proactivePersistedStateSchema.safeParse(parsed);
    if (!validated.success) {
      return DEFAULT_PROACTIVE_STATE;
    }
    return validated.data;
  } catch {
    return DEFAULT_PROACTIVE_STATE;
  }
}

/**
 * Safely parses user-confirmed indoor pollution source overrides if persisted locally.
 */
export function parseStoredIndoorSources(
  raw: string | null
): IndoorPollutionSourceKey[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const validated = storedIndoorSourcesSchema.safeParse(parsed);
    if (!validated.success) return null;
    return validated.data.sources;
  } catch {
    return null;
  }
}

/**
 * Captures a deterministic snapshot of forecast telemetry for material change detection.
 */
export function buildForecastBaselineSnapshot(
  forecast: AirQualityForecast | null,
  practicalWindowStartIso: string | null,
  referenceIso: string
): ProactiveBaselineSnapshot | null {
  if (!forecast || forecast.provenance.dataSourceType === "unavailable") {
    return null;
  }
  const summary24 = summarizeForecast(forecast.hourly, 24);
  const band = classifyUsAqi(forecast.current.usAqi);
  return {
    locationId: forecast.location.id,
    locationName: forecast.location.name,
    usAqi: forecast.current.usAqi,
    aqiBandKey: band.band?.id ?? null,
    trend24h: forecast.hourly.length > 0 ? summary24.trend : "unknown",
    peak24hUsAqi: summary24.highestPoint?.usAqi ?? null,
    practicalWindowStartIso,
    modelTimestampIso:
      forecast.provenance.modelTimestampIso ?? forecast.current.timestampIso,
    evaluatedAtIso: referenceIso,
  };
}

export interface ForecastShiftComparison {
  materialChanged: boolean;
  reasons: string[];
  aqiDelta: number | null;
  peakDelta: number | null;
}

/**
 * Evaluates whether refreshed telemetry materially changes compared to the previous
 * baseline for the same location (AQI delta >= 25, health band change, or trend shift).
 */
export function detectMaterialForecastShift(
  previous: ProactiveBaselineSnapshot | null,
  current: ProactiveBaselineSnapshot | null
): ForecastShiftComparison {
  if (!previous || !current || previous.locationId !== current.locationId) {
    return {
      materialChanged: false,
      reasons: [],
      aqiDelta: null,
      peakDelta: null,
    };
  }

  const reasons: string[] = [];
  const aqiDelta =
    previous.usAqi !== null && current.usAqi !== null
      ? Math.round(current.usAqi - previous.usAqi)
      : null;
  const peakDelta =
    previous.peak24hUsAqi !== null && current.peak24hUsAqi !== null
      ? Math.round(current.peak24hUsAqi - previous.peak24hUsAqi)
      : null;

  if (previous.aqiBandKey && current.aqiBandKey && previous.aqiBandKey !== current.aqiBandKey) {
    reasons.push(
      `US AQI category shifted (${previous.aqiBandKey} -> ${current.aqiBandKey})`
    );
  }
  if (aqiDelta !== null && Math.abs(aqiDelta) >= 25) {
    reasons.push(
      `Ambient US AQI shifted by ${aqiDelta > 0 ? `+${aqiDelta}` : aqiDelta} points`
    );
  }
  if (
    previous.trend24h !== "unknown" &&
    previous.trend24h !== "insufficient_data" &&
    current.trend24h !== "unknown" &&
    current.trend24h !== "insufficient_data" &&
    previous.trend24h !== current.trend24h &&
    (current.trend24h === "rising" || previous.trend24h === "rising")
  ) {
    reasons.push(
      `24h trajectory changed (${previous.trend24h} -> ${current.trend24h})`
    );
  }
  if (peakDelta !== null && Math.abs(peakDelta) >= 35) {
    reasons.push(
      `24h forecast peak shifted by ${peakDelta > 0 ? `+${peakDelta}` : peakDelta} AQI`
    );
  }

  return {
    materialChanged: reasons.length > 0,
    reasons,
    aqiDelta,
    peakDelta,
  };
}
