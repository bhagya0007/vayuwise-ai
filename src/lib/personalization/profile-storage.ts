import { DEFAULT_DEMO_CITY_ID, DEMO_LOCATIONS } from "@/lib/demo/air-quality-demo";
import { familyProfileSchema, geoLocationSchema } from "@/lib/schemas";
import type {
  CommuteMode,
  FamilyProfile,
  GeoLocation,
  ProfileCompletenessSummary,
} from "@/types/domain";

export const CURRENT_PROFILE_VERSION = 2;

export const DEFAULT_LOCATION: GeoLocation = DEMO_LOCATIONS[0];

export const DEFAULT_FAMILY_PROFILE: FamilyProfile = {
  profileVersion: CURRENT_PROFILE_VERSION,
  onboardingCompleted: false,
  cityId: DEFAULT_DEMO_CITY_ID,
  selectedLocation: DEFAULT_LOCATION,
  homeLocation: DEFAULT_LOCATION,
  workplaceLocation: null,
  preferredForecastLocation: "home",
  householdAdults: 2,
  childrenCount: 1,
  seniorsCount: 0,
  hasRespiratorySensitivity: false,
  sensitivityOptIn: false,
  lifestyleCategory: "family_household",
  workScheduleMode: "onsite",
  outdoorPreference: "morning_walk",
  preferredOutdoorActivity: "walking",
  primaryCommute: "metro_rail",
  dailyCommuteKm: 14,
  commuteDistanceBasis: "round_trip",
  commuteDurationMinutes: 35,
  commuteDaysPerWeek: 5,
  workingWeeksPerYear: 48,
  vehicleOccupancy: 1,
  hasHepaPurifier: false,
  canCrossVentilate: true,
  ventilationPreference: "lower_aqi_windows",
  cookingPractice: "lpg_gas",
  budgetTier: "low_cost",
  sustainabilityGoals: ["cleaner_indoor_air", "reduce_commute_emissions"],
  preferredLocale: "en",
  storageConsentAccepted: false,
  aiProfileSharingConsentAccepted: false,
};

/**
 * Returns the minimal non-sensitive environmental routine context permitted for Gemini
 * requests strictly when the user has explicitly opted in via `aiProfileSharingConsentAccepted`.
 * Returns `undefined` when consent is declined so zero saved profile fields are transmitted.
 */
export function toGeminiSharedProfile(
  profile: FamilyProfile
): FamilyProfile | undefined {
  if (profile.aiProfileSharingConsentAccepted !== true) {
    return undefined;
  }

  return {
    householdAdults: profile.householdAdults,
    childrenCount: profile.childrenCount,
    seniorsCount: profile.seniorsCount,
    hasRespiratorySensitivity: Boolean(
      profile.sensitivityOptIn && profile.hasRespiratorySensitivity
    ),
    sensitivityOptIn: Boolean(profile.sensitivityOptIn),
    lifestyleCategory: profile.lifestyleCategory,
    workScheduleMode: profile.workScheduleMode,
    outdoorPreference: profile.outdoorPreference,
    preferredOutdoorActivity: profile.preferredOutdoorActivity,
    workplaceLocation: profile.workplaceLocation
      ? {
          id: profile.workplaceLocation.id,
          name: profile.workplaceLocation.name,
          region: profile.workplaceLocation.region,
          country: profile.workplaceLocation.country,
          countryCode: profile.workplaceLocation.countryCode,
          latitude: profile.workplaceLocation.latitude,
          longitude: profile.workplaceLocation.longitude,
          timezone: profile.workplaceLocation.timezone,
        }
      : null,
    preferredForecastLocation: profile.preferredForecastLocation,
    primaryCommute: profile.primaryCommute,
    dailyCommuteKm: profile.dailyCommuteKm,
    commuteDistanceBasis: profile.commuteDistanceBasis,
    commuteDaysPerWeek: profile.commuteDaysPerWeek,
    workingWeeksPerYear: profile.workingWeeksPerYear,
    vehicleOccupancy: profile.vehicleOccupancy,
    hasHepaPurifier: profile.hasHepaPurifier,
    canCrossVentilate: profile.canCrossVentilate,
    ventilationPreference: profile.ventilationPreference,
    cookingPractice: profile.cookingPractice,
    budgetTier: profile.budgetTier,
    sustainabilityGoals: profile.sustainabilityGoals,
    preferredLocale: profile.preferredLocale,
    aiProfileSharingConsentAccepted: true,
  };
}

/**
 * Converts a user-supplied commute distance and basis (`one_way` vs `round_trip`)
 * into the effective total daily round-trip distance used by deterministic impact math.
 */
export function resolveEffectiveRoundTripKm(
  profile: Pick<FamilyProfile, "dailyCommuteKm" | "commuteDistanceBasis">
): number {
  const baseKm = Number.isFinite(profile.dailyCommuteKm)
    ? Math.max(0, profile.dailyCommuteKm)
    : 0;
  if (profile.commuteDistanceBasis === "one_way") {
    return Number((baseKm * 2).toFixed(1));
  }
  return Number(baseKm.toFixed(1));
}

/**
 * Resolves the active target city from the user's location preference (`home`,
 * `workplace`, or `custom` active selection).
 */
export function resolvePreferredProfileLocation(
  profile: Pick<
    FamilyProfile,
    "homeLocation" | "workplaceLocation" | "selectedLocation" | "preferredForecastLocation"
  >,
  fallbackSelection: GeoLocation
): GeoLocation {
  const home = profile.homeLocation ?? profile.selectedLocation ?? fallbackSelection;
  if (profile.preferredForecastLocation === "workplace" && profile.workplaceLocation) {
    return profile.workplaceLocation;
  }
  if (profile.preferredForecastLocation === "home") {
    return home;
  }
  return fallbackSelection;
}

/**
 * Calculates deterministic, zero-PII profile completeness percentage and lists
 * optional dimensions not yet customized.
 */
export function calculateProfileCompleteness(
  profile: FamilyProfile,
  options: { hasSavedProfile?: boolean } = {}
): ProfileCompletenessSummary {
  const hasSavedProfile = Boolean(options.hasSavedProfile);
  const checks: readonly { key: string; label: string; filled: boolean }[] = [
    {
      key: "homeLocation",
      label: "Home city",
      filled: Boolean(profile.homeLocation ?? profile.selectedLocation ?? profile.cityId),
    },
    {
      key: "workplaceLocation",
      label: "Workplace city (optional)",
      filled: Boolean(profile.workplaceLocation),
    },
    {
      key: "preferredForecastLocation",
      label: "Preferred forecast location",
      filled: Boolean(profile.preferredForecastLocation),
    },
    {
      key: "primaryCommute",
      label: "Commute mode & distance",
      filled: Boolean(profile.primaryCommute) && profile.dailyCommuteKm >= 0,
    },
    {
      key: "commuteDistanceBasis",
      label: "One-way or round-trip basis",
      filled: Boolean(profile.commuteDistanceBasis),
    },
    {
      key: "commuteDaysPerWeek",
      label: "Commuting days per week",
      filled: typeof profile.commuteDaysPerWeek === "number",
    },
    {
      key: "preferredOutdoorActivity",
      label: "Preferred outdoor activity & time",
      filled: Boolean(profile.preferredOutdoorActivity && profile.outdoorPreference),
    },
    {
      key: "indoorEnvironment",
      label: "Filtration & ventilation preference",
      filled:
        typeof profile.hasHepaPurifier === "boolean" &&
        Boolean(profile.ventilationPreference),
    },
    {
      key: "budgetTier",
      label: "Budget & language preference",
      filled: Boolean(profile.budgetTier && profile.preferredLocale),
    },
    {
      key: "storageConsentAccepted",
      label: "Privacy storage consent",
      filled: Boolean(profile.storageConsentAccepted),
    },
  ];

  const completedCount = checks.filter((c) => c.filled).length;
  const totalCount = checks.length;
  const percentage = Math.round((completedCount / totalCount) * 100);
  const missingFields = checks.filter((c) => !c.filled).map((c) => c.key);

  return {
    completedCount,
    totalCount,
    percentage,
    hasSavedProfile,
    consentAccepted: Boolean(profile.storageConsentAccepted),
    missingFields,
  };
}

export function normalizeLegacyCommuteMode(
  mode: CommuteMode | undefined
): Exclude<CommuteMode, "walk_cycle"> {
  if (!mode || mode === "walk_cycle") return "walk";
  return mode;
}

function pickBoolean(val: unknown, fallback: boolean): boolean {
  return typeof val === "boolean" ? val : fallback;
}

function pickOptString(val: unknown): string | undefined {
  return typeof val === "string" ? val : undefined;
}

/**
 * Strips unknown/sensitive fields (names, exact street addresses, medical records)
 * and migrates Phase 01-03 v1 profiles to version 2 cleanly without losing saved data.
 */
export function migratePersistedProfile(
  raw: unknown,
  fallbackProfile: FamilyProfile
): { profile: FamilyProfile; migrated: boolean; valid: boolean; version: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      profile: {
        ...fallbackProfile,
        profileVersion: CURRENT_PROFILE_VERSION,
        aiProfileSharingConsentAccepted: false,
      },
      migrated: false,
      valid: false,
      version: CURRENT_PROFILE_VERSION,
    };
  }

  const record = raw as Record<string, unknown>;
  const rawVersion =
    typeof record.profileVersion === "number" ? record.profileVersion : 1;
  const sensitivityEnabled =
    typeof record.sensitivityOptIn === "boolean"
      ? sensitivityOptInFromRecord(record)
      : Boolean(record.hasRespiratorySensitivity);

  const parsedSelectedLoc = geoLocationSchema.safeParse(record.selectedLocation);
  const parsedHomeLoc = geoLocationSchema.safeParse(record.homeLocation);
  const parsedWorkLoc =
    record.workplaceLocation === null || record.workplaceLocation === undefined
      ? null
      : geoLocationSchema.safeParse(record.workplaceLocation);

  // Pick only validated non-sensitive allowlisted fields
  const sanitizedInput: Record<string, unknown> = {
    profileVersion: CURRENT_PROFILE_VERSION,
    onboardingCompleted:
      typeof record.onboardingCompleted === "boolean"
        ? record.onboardingCompleted
        : undefined,
    cityId: pickOptString(record.cityId),
    selectedLocation: parsedSelectedLoc.success ? parsedSelectedLoc.data : undefined,
    homeLocation: parsedHomeLoc.success ? parsedHomeLoc.data : undefined,
    workplaceLocation:
      parsedWorkLoc && parsedWorkLoc.success ? parsedWorkLoc.data : null,
    preferredForecastLocation:
      record.preferredForecastLocation ?? fallbackProfile.preferredForecastLocation ?? "home",
    householdAdults: record.householdAdults ?? fallbackProfile.householdAdults,
    childrenCount: record.childrenCount ?? fallbackProfile.childrenCount,
    seniorsCount: record.seniorsCount ?? fallbackProfile.seniorsCount,
    sensitivityOptIn: pickBoolean(
      record.sensitivityOptIn,
      Boolean(record.hasRespiratorySensitivity)
    ),
    hasRespiratorySensitivity: sensitivityEnabled,
    lifestyleCategory:
      record.lifestyleCategory ?? fallbackProfile.lifestyleCategory,
    workScheduleMode:
      record.workScheduleMode ?? fallbackProfile.workScheduleMode ?? "onsite",
    scheduleWindowSummary: pickOptString(record.scheduleWindowSummary),
    outdoorPreference:
      record.outdoorPreference ?? fallbackProfile.outdoorPreference,
    preferredOutdoorActivity:
      record.preferredOutdoorActivity ??
      fallbackProfile.preferredOutdoorActivity ??
      "walking",
    primaryCommute:
      record.primaryCommute === "walk_cycle"
        ? "walk"
        : (record.primaryCommute ?? fallbackProfile.primaryCommute),
    dailyCommuteKm: record.dailyCommuteKm ?? fallbackProfile.dailyCommuteKm,
    commuteDistanceBasis:
      record.commuteDistanceBasis ?? fallbackProfile.commuteDistanceBasis ?? "round_trip",
    commuteDurationMinutes:
      record.commuteDurationMinutes ??
      fallbackProfile.commuteDurationMinutes ??
      35,
    commuteDaysPerWeek:
      record.commuteDaysPerWeek ?? fallbackProfile.commuteDaysPerWeek ?? 5,
    workingWeeksPerYear:
      record.workingWeeksPerYear ?? fallbackProfile.workingWeeksPerYear ?? 48,
    vehicleOccupancy:
      record.vehicleOccupancy ?? fallbackProfile.vehicleOccupancy ?? 1,
    hasHepaPurifier: pickBoolean(
      record.hasHepaPurifier,
      fallbackProfile.hasHepaPurifier
    ),
    canCrossVentilate: pickBoolean(
      record.canCrossVentilate,
      fallbackProfile.canCrossVentilate
    ),
    ventilationPreference:
      record.ventilationPreference ??
      fallbackProfile.ventilationPreference ??
      "lower_aqi_windows",
    cookingPractice:
      record.cookingPractice ?? fallbackProfile.cookingPractice ?? "lpg_gas",
    budgetTier: record.budgetTier ?? fallbackProfile.budgetTier,
    sustainabilityGoals: Array.isArray(record.sustainabilityGoals)
      ? record.sustainabilityGoals
      : fallbackProfile.sustainabilityGoals,
    preferredLocale: record.preferredLocale ?? fallbackProfile.preferredLocale,
    storageConsentAccepted: pickBoolean(
      record.storageConsentAccepted,
      Boolean(fallbackProfile.storageConsentAccepted)
    ),
    aiProfileSharingConsentAccepted: pickBoolean(
      record.aiProfileSharingConsentAccepted,
      false
    ),
    profileUpdatedAtIso: pickOptString(record.profileUpdatedAtIso),
  };

  const validated = familyProfileSchema.safeParse(sanitizedInput);
  if (!validated.success) {
    return {
      profile: {
        ...fallbackProfile,
        profileVersion: CURRENT_PROFILE_VERSION,
        aiProfileSharingConsentAccepted: false,
      },
      migrated: false,
      valid: false,
      version: rawVersion,
    };
  }

  return {
    profile: validated.data,
    migrated:
      rawVersion < CURRENT_PROFILE_VERSION ||
      record.primaryCommute === "walk_cycle",
    valid: true,
    version: CURRENT_PROFILE_VERSION,
  };
}

function sensitivityOptInFromRecord(record: Record<string, unknown>): boolean {
  return Boolean(record.sensitivityOptIn && record.hasRespiratorySensitivity);
}
