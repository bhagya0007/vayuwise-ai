import { z } from "zod";
import { EMISSION_FACTOR_REGISTRY_VERSION } from "@/lib/impact/emission-factors";
import { calculateTransportScenario } from "@/lib/impact/transport-calculator";
import { commuteDistanceBasisSchema, commuteModeSchema } from "@/lib/schemas";
import type {
  ActivityLogRecord,
  ActivitySummary,
  ActivityType,
  CommuteDistanceBasis,
  CommuteMode,
  EnvironmentalGoalsConfig,
  Locale,
  TransportComparisonHistoryRecord,
} from "@/types/domain";

export const ACTIVITY_STORAGE_KEY = "vayuwise.activities.v1";
export const COMPARISON_HISTORY_STORAGE_KEY = "vayuwise.comparisons.v1";
export const GOALS_STORAGE_KEY = "vayuwise.goals.v1";

export const activityTypeSchema = z.enum([
  "used_public_transport",
  "carpooled",
  "avoided_travel",
  "indoor_air_action",
  "outdoor_exposure_action",
  "household_reduction_action",
  "ventilation_practice",
  "daily_planner_action",
  "community_action",
]);

export const activityRecordSchema = z.object({
  id: z.string().min(1),
  dedupeKey: z.string().min(1),
  activityType: activityTypeSchema,
  title: z.string().trim().min(1).max(160),
  status: z.literal("completed").optional(),
  completedAtIso: z.string().min(1),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  baselineMode: commuteModeSchema.optional(),
  alternativeMode: commuteModeSchema.optional(),
  distanceKm: z.number().min(0).max(500).optional(),
  distanceBasis: commuteDistanceBasisSchema.optional(),
  occupancy: z.number().int().min(1).max(6).optional(),
  calculatedSavingsKgCo2e: z.number().nullable(),
  emissionFactorVersion: z.string().nullable(),
  evidenceSummary: z.string().max(260).optional(),
  calculationMethod: z.string().max(260).optional(),
  limitations: z.string().max(300).optional(),
  notes: z.string().max(240).optional(),
});

export const comparisonHistoryRecordSchema = z.object({
  id: z.string().min(1),
  createdAtIso: z.string().min(1),
  baselineMode: commuteModeSchema.exclude(["walk_cycle"]),
  alternativeMode: commuteModeSchema.exclude(["walk_cycle"]),
  distanceKm: z.number().finite().min(0).max(500),
  distanceBasis: commuteDistanceBasisSchema,
  effectiveRoundTripKm: z.number().finite().min(0).max(500),
  baseDaysPerWeek: z.number().int().min(0).max(7),
  altDaysPerWeek: z.number().int().min(0).max(7),
  workingWeeksPerYear: z.number().int().min(1).max(52),
  baselineOccupancy: z.number().int().min(1).max(6),
  alternativeOccupancy: z.number().int().min(1).max(6),
  avoidedDailyKgCo2e: z.number().finite(),
  avoidedWeeklyKgCo2e: z.number().finite(),
  avoidedMonthlyKgCo2e: z.number().finite(),
  avoidedAnnualKgCo2e: z.number().finite(),
  registryVersion: z.string().min(1),
});

export const environmentalGoalsSchema = z.object({
  weeklyCommuteDaysTarget: z.number().int().min(1).max(7).nullable(),
  monthlyCo2eTargetKg: z.number().finite().min(1).max(2000).nullable(),
  weeklyIndoorActionsTarget: z.number().int().min(1).max(30).nullable(),
  habitConsistencyDaysTarget: z.number().int().min(1).max(7).nullable(),
  goalsConsentAccepted: z.boolean().optional(),
  updatedAtIso: z.string().max(64).optional(),
});

export function buildActivityAuditMetadata(params: {
  activityType: ActivityType;
  baselineMode?: CommuteMode;
  alternativeMode?: CommuteMode;
  distanceKm?: number;
  distanceBasis?: CommuteDistanceBasis;
  occupancy?: number;
  emissionFactorVersion?: string | null;
  locale?: Locale;
}): {
  evidenceSummary: string;
  calculationMethod: string;
  limitations: string;
} {
  const hi = params.locale === "hi";
  const hasTransport =
    Boolean(params.baselineMode) &&
    Boolean(params.alternativeMode) &&
    typeof params.distanceKm === "number";

  if (hasTransport) {
    const basis = params.distanceBasis ?? "round_trip";
    return {
      evidenceSummary: hi
        ? `${params.baselineMode} -> ${params.alternativeMode} · ${params.distanceKm} किमी (${basis}) · यात्री: ${params.occupancy ?? 1}`
        : `${params.baselineMode} -> ${params.alternativeMode} · ${params.distanceKm} km (${basis}) · occupancy ${params.occupancy ?? 1}`,
      calculationMethod: hi
        ? `सत्यापित उत्सर्जन कारक (${params.emissionFactorVersion ?? EMISSION_FACTOR_REGISTRY_VERSION}): परिचालन अंतर गणना`
        : `Deterministic transport delta via ${params.emissionFactorVersion ?? EMISSION_FACTOR_REGISTRY_VERSION} (CEA v20.0 / India GHG v1.0 / UK DESNZ 2024)`,
      limitations: hi
        ? "केवल परिचालन CO2e अनुमान; यह मापे गए AQI या स्वास्थ्य सुधार का प्रमाण नहीं है।"
        : "Operational CO2e estimate only; completing this trip does NOT measure ambient AQI reduction or health outcomes.",
    };
  }

  return {
    evidenceSummary: hi
      ? `उपयोगकर्ता द्वारा पूर्ण चिह्नित कार्य (${params.activityType})`
      : `User-confirmed action completion (${params.activityType.replace(/_/g, " ")})`,
    calculationMethod: hi
      ? "मात्रात्मक कार्बन दावा नहीं — केवल व्यवहारिक पूर्णता गिनती"
      : "Qualitative behavioral completion count only (no CO2e savings fabricated)",
    limitations: hi
      ? "कार्रवाई दर्ज करने से मापा गया इनडोर/बाहरी प्रदूषण स्तर स्वतः कम होने की पुष्टि नहीं होती।"
      : "Logging an action does NOT represent a measured indoor or outdoor pollution reduction.",
  };
}

export function getActivityAuditMetadata(
  record: ActivityLogRecord,
  locale: Locale = "en"
): {
  evidenceSummary: string;
  calculationMethod: string;
  limitations: string;
} {
  if (
    locale === "en" &&
    record.evidenceSummary &&
    record.calculationMethod &&
    record.limitations
  ) {
    return {
      evidenceSummary: record.evidenceSummary,
      calculationMethod: record.calculationMethod,
      limitations: record.limitations,
    };
  }
  return buildActivityAuditMetadata({
    activityType: record.activityType,
    baselineMode: record.baselineMode,
    alternativeMode: record.alternativeMode,
    distanceKm: record.distanceKm,
    distanceBasis: record.distanceBasis,
    occupancy: record.occupancy,
    emissionFactorVersion: record.emissionFactorVersion,
    locale,
  });
}

export function getLocalDateKey(isoOrDate: Date | string = new Date()): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Deterministically computes single-trip savings when baseline & alternative
 * transport parameters are supplied; returns null for non-CO2e indoor/community actions
 * so hypothetical numbers are never invented.
 */
export function computeDeterministicTripSavings(params: {
  baselineMode?: CommuteMode;
  alternativeMode?: CommuteMode;
  distanceKm?: number;
  occupancy?: number;
}): { savingsKgCo2e: number | null; factorVersion: string | null } {
  if (
    !params.baselineMode ||
    !params.alternativeMode ||
    typeof params.distanceKm !== "number" ||
    params.distanceKm < 0
  ) {
    return { savingsKgCo2e: null, factorVersion: null };
  }

  const base = calculateTransportScenario({
    mode: params.baselineMode,
    roundTripDistanceKm: params.distanceKm,
    travelDaysPerWeek: 1,
    workingWeeksPerYear: 1,
    occupancy: 1,
  });
  const alt = calculateTransportScenario({
    mode: params.alternativeMode,
    roundTripDistanceKm: params.distanceKm,
    travelDaysPerWeek: 1,
    workingWeeksPerYear: 1,
    occupancy: params.occupancy,
  });

  const saved = Math.round((base.dailyKgCo2e - alt.dailyKgCo2e) * 1000) / 1000;
  return {
    savingsKgCo2e: saved,
    factorVersion: EMISSION_FACTOR_REGISTRY_VERSION,
  };
}

/**
 * Inserts a completed activity record while strictly blocking duplicate dedupeKeys on the same day.
 */
export function addActivityRecord(
  existing: ActivityLogRecord[],
  input: {
    activityType: ActivityType;
    title: string;
    dedupeKey: string;
    completedAtIso?: string;
    baselineMode?: CommuteMode;
    alternativeMode?: CommuteMode;
    distanceKm?: number;
    distanceBasis?: CommuteDistanceBasis;
    occupancy?: number;
    notes?: string;
  }
): {
  records: ActivityLogRecord[];
  added: boolean;
  duplicateReason?: string;
  record?: ActivityLogRecord;
} {
  const completedAtIso = input.completedAtIso ?? new Date().toISOString();
  const dateKey = getLocalDateKey(completedAtIso);
  const canonicalDedupe = `${dateKey}:${input.dedupeKey}`;

  if (existing.some((r) => r.dedupeKey === canonicalDedupe)) {
    return {
      records: existing,
      added: false,
      duplicateReason:
        "This action has already been recorded for today (duplicate counting prevented).",
    };
  }

  const savings = computeDeterministicTripSavings({
    baselineMode: input.baselineMode,
    alternativeMode: input.alternativeMode,
    distanceKm: input.distanceKm,
    occupancy: input.occupancy,
  });

  const auditMeta = buildActivityAuditMetadata({
    activityType: input.activityType,
    baselineMode: input.baselineMode,
    alternativeMode: input.alternativeMode,
    distanceKm: input.distanceKm,
    distanceBasis: input.distanceBasis,
    occupancy: input.occupancy,
    emissionFactorVersion: savings.factorVersion,
  });

  const record: ActivityLogRecord = {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    dedupeKey: canonicalDedupe,
    activityType: input.activityType,
    title: input.title.trim().slice(0, 160),
    status: "completed",
    completedAtIso,
    dateKey,
    baselineMode:
      input.baselineMode === "walk_cycle" ? "walk" : input.baselineMode,
    alternativeMode:
      input.alternativeMode === "walk_cycle" ? "walk" : input.alternativeMode,
    distanceKm: input.distanceKm,
    distanceBasis: input.distanceBasis,
    occupancy: input.occupancy,
    calculatedSavingsKgCo2e: savings.savingsKgCo2e,
    emissionFactorVersion: savings.factorVersion,
    evidenceSummary: auditMeta.evidenceSummary,
    calculationMethod: auditMeta.calculationMethod,
    limitations: auditMeta.limitations,
    notes: input.notes?.trim().slice(0, 240) || undefined,
  };

  return {
    records: [record, ...existing],
    added: true,
    record,
  };
}

export function updateActivityRecord(
  existing: ActivityLogRecord[],
  id: string,
  patch: {
    title?: string;
    distanceKm?: number;
    notes?: string;
  }
): ActivityLogRecord[] {
  return existing.map((rec) => {
    if (rec.id !== id) return rec;
    const nextDistance =
      typeof patch.distanceKm === "number" ? patch.distanceKm : rec.distanceKm;
    const savings = computeDeterministicTripSavings({
      baselineMode: rec.baselineMode,
      alternativeMode: rec.alternativeMode,
      distanceKm: nextDistance,
      occupancy: rec.occupancy,
    });
    return {
      ...rec,
      title: patch.title !== undefined ? patch.title.trim() || rec.title : rec.title,
      distanceKm: nextDistance,
      notes: patch.notes !== undefined ? patch.notes.trim() || undefined : rec.notes,
      calculatedSavingsKgCo2e:
        rec.baselineMode && rec.alternativeMode
          ? savings.savingsKgCo2e
          : rec.calculatedSavingsKgCo2e,
    };
  });
}

export function removeActivityRecord(
  existing: ActivityLogRecord[],
  id: string
): ActivityLogRecord[] {
  return existing.filter((r) => r.id !== id);
}

export function summarizeActivities(
  records: ActivityLogRecord[],
  referenceDate: Date | null = null
): ActivitySummary {
  const countsByType: Record<ActivityType, number> = {
    used_public_transport: 0,
    carpooled: 0,
    avoided_travel: 0,
    indoor_air_action: 0,
    outdoor_exposure_action: 0,
    household_reduction_action: 0,
    ventilation_practice: 0,
    daily_planner_action: 0,
    community_action: 0,
  };

  if (!referenceDate || records.length === 0) {
    for (const r of records) {
      countsByType[r.activityType] = (countsByType[r.activityType] ?? 0) + 1;
    }
    return {
      totalRecords: records.length,
      dailySavingsKgCo2e: 0,
      weeklySavingsKgCo2e: 0,
      monthlySavingsKgCo2e: 0,
      countsByType,
    };
  }

  const refMs = referenceDate.getTime();
  const todayKey = getLocalDateKey(referenceDate);
  const weekCutoff = refMs - 7 * 86_400_000;
  const monthCutoff = refMs - 30 * 86_400_000;

  let daily = 0;
  let weekly = 0;
  let monthly = 0;

  for (const r of records) {
    countsByType[r.activityType] = (countsByType[r.activityType] ?? 0) + 1;
    const val = r.calculatedSavingsKgCo2e ?? 0;
    const t = new Date(r.completedAtIso).getTime();

    if (r.dateKey === todayKey) {
      daily += val;
    }
    if (!Number.isNaN(t) && t >= weekCutoff && t <= refMs + 86_400_000) {
      weekly += val;
    }
    if (!Number.isNaN(t) && t >= monthCutoff && t <= refMs + 86_400_000) {
      monthly += val;
    }
  }

  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    totalRecords: records.length,
    dailySavingsKgCo2e: r3(daily),
    weeklySavingsKgCo2e: r3(weekly),
    monthlySavingsKgCo2e: r3(monthly),
    countsByType,
  };
}

export function parseStoredActivities(raw: string | null): ActivityLogRecord[] {
  if (!raw) return [];
  try {
    const json: unknown = JSON.parse(raw);
    if (!Array.isArray(json)) return [];
    const results: ActivityLogRecord[] = [];
    for (const item of json) {
      const parsed = activityRecordSchema.safeParse(item);
      if (!parsed.success) continue;
      const d = parsed.data;
      results.push({
        ...d,
        status: d.status ?? "completed",
        baselineMode:
          d.baselineMode === "walk_cycle" ? "walk" : d.baselineMode,
        alternativeMode:
          d.alternativeMode === "walk_cycle" ? "walk" : d.alternativeMode,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export function parseStoredComparisonHistory(
  raw: string | null
): TransportComparisonHistoryRecord[] {
  if (!raw) return [];
  try {
    const json: unknown = JSON.parse(raw);
    if (!Array.isArray(json)) return [];
    const results: TransportComparisonHistoryRecord[] = [];
    for (const item of json) {
      const parsed = comparisonHistoryRecordSchema.safeParse(item);
      if (parsed.success) results.push(parsed.data);
    }
    return results.slice(0, 20);
  } catch {
    return [];
  }
}

export function parseStoredGoals(
  raw: string | null,
  fallback: EnvironmentalGoalsConfig
): EnvironmentalGoalsConfig {
  if (!raw) return fallback;
  try {
    const json: unknown = JSON.parse(raw);
    const parsed = environmentalGoalsSchema.safeParse(json);
    if (!parsed.success) return fallback;
    return parsed.data;
  } catch {
    return fallback;
  }
}
