export type Locale = "en" | "hi";

export type ThemeMode = "light" | "dark";

export type DataSourceType =
  | "live"
  | "modeled"
  | "cached"
  | "stale"
  | "demonstration"
  | "unavailable";

export type FreshnessStatus =
  | "fresh"
  | "cached"
  | "stale"
  | "demonstration"
  | "unavailable";

export type AqiStandard = "US_AQI" | "EAQI" | "INDIA_CPCB_REFERENCE";

export type BudgetTier = "free" | "low_cost" | "investment";

export type LifestyleCategory =
  | "individual"
  | "student"
  | "working_professional"
  | "family_household"
  | "senior_citizen"
  | "community_representative"
  | "outdoor_fitness";

export type OutdoorActivityPreference =
  | "morning_walk"
  | "evening_exercise"
  | "mixed_errands"
  | "mostly_indoors";

export type PreferredOutdoorActivity =
  | "walking"
  | "running_jogging"
  | "cycling"
  | "outdoor_errands"
  | "none_indoors";

export type CommuteDistanceBasis = "round_trip" | "one_way";

export type PreferredForecastTarget = "home" | "workplace" | "custom";

export type VentilationPreference =
  | "lower_aqi_windows"
  | "keep_sealed_high_aqi"
  | "natural_cross_ventilation";

export type WorkScheduleMode =
  | "onsite"
  | "hybrid"
  | "remote"
  | "student_schedule"
  | "flexible";

export type CookingPractice =
  | "lpg_gas"
  | "electric_induction"
  | "mixed"
  | "solid_fuel_nearby";

export type SustainabilityGoal =
  | "reduce_commute_emissions"
  | "cleaner_indoor_air"
  | "low_cost_swaps"
  | "protect_vulnerable_members"
  | "community_action";

export type CommuteMode =
  | "car_petrol"
  | "car_diesel"
  | "car_cng"
  | "car_electric"
  | "two_wheeler"
  | "two_wheeler_electric"
  | "bus"
  | "metro_rail"
  | "carpool"
  | "walk"
  | "cycle"
  | "work_from_home"
  | "walk_cycle";

export type PollutantKey = "pm25" | "pm10" | "no2" | "o3" | "so2" | "co";

export interface GeoLocation {
  id: string;
  name: string;
  region?: string;
  country: string;
  countryCode: string;
  latitude: number;
  longitude: number;
  timezone: string;
  population?: number;
  isCurrentCoordinates?: boolean;
}

export interface PollutantSnapshot {
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  so2: number | null;
  o3: number | null;
  co: number | null;
}

export type PollutantUnits = Record<PollutantKey, string>;

export type UsAqiSubindices = Record<PollutantKey, number | null>;

export interface AirQualityPoint {
  timestampIso: string;
  usAqi: number | null;
  europeanAqi: number | null;
  pollutants: PollutantSnapshot;
  subindices?: UsAqiSubindices;
}

export interface DataProvenance {
  sourceName: string;
  sourceUrl: string;
  attributionLabel?: string;
  dataSourceType: DataSourceType;
  aqiStandard: AqiStandard;
  aqiStandardNote: string;
  modelTimestampIso?: string;
  fetchedAtIso: string;
  lastSuccessfulFetchIso?: string;
  cacheAgeSeconds?: number;
  freshnessStatus?: FreshnessStatus;
  isStale: boolean;
}

export interface AirQualityForecast {
  location: GeoLocation;
  current: AirQualityPoint;
  hourly: AirQualityPoint[];
  provenance: DataProvenance;
  units?: PollutantUnits;
  utcOffsetSeconds?: number;
  dominantPollutant?: PollutantKey | null;
  dominantPollutantReason?: string;
}

export interface FamilyProfile {
  profileVersion?: number;
  onboardingCompleted?: boolean;
  cityId?: string;
  selectedLocation?: GeoLocation;
  homeLocation?: GeoLocation;
  workplaceLocation?: GeoLocation | null;
  preferredForecastLocation?: PreferredForecastTarget;
  householdAdults: number;
  childrenCount: number;
  seniorsCount: number;
  hasRespiratorySensitivity: boolean;
  sensitivityOptIn?: boolean;
  lifestyleCategory?: LifestyleCategory;
  workScheduleMode?: WorkScheduleMode;
  scheduleWindowSummary?: string;
  outdoorPreference?: OutdoorActivityPreference;
  preferredOutdoorActivity?: PreferredOutdoorActivity;
  primaryCommute: CommuteMode;
  dailyCommuteKm: number;
  commuteDistanceBasis?: CommuteDistanceBasis;
  commuteDurationMinutes?: number;
  commuteDaysPerWeek?: number;
  workingWeeksPerYear?: number;
  vehicleOccupancy?: number;
  hasHepaPurifier: boolean;
  canCrossVentilate: boolean;
  ventilationPreference?: VentilationPreference;
  cookingPractice?: CookingPractice;
  budgetTier: BudgetTier;
  sustainabilityGoals?: SustainabilityGoal[];
  preferredLocale: Locale;
  storageConsentAccepted?: boolean;
  aiProfileSharingConsentAccepted?: boolean;
  profileUpdatedAtIso?: string;
}

export type PersonalizedRecommendationCategory =
  | "daily_commuting"
  | "outdoor_activity_scheduling"
  | "indoor_environmental_habits"
  | "pollution_exposure_reduction"
  | "sustainable_transport_alternatives";

export interface PersonalizedRecommendation {
  id: string;
  category: PersonalizedRecommendationCategory;
  title: string;
  action: string;
  whyRecommended: string;
  supportingEvidence: string;
  dataSource: string;
  timeWindow: string;
  expectedBenefit: string;
  limitations: string;
  priority: "high" | "medium" | "low";
  quantified: boolean;
}

export interface ProfileCompletenessSummary {
  completedCount: number;
  totalCount: number;
  percentage: number;
  hasSavedProfile: boolean;
  consentAccepted: boolean;
  missingFields: string[];
}

export interface RoutineTimeBlock {
  window: "morning" | "midday" | "evening";
  recommendedActivity: string;
  outdoorSafetyAdvice: string;
  indoorAction: string;
  rationale: string;
}

export interface DailyRoutinePlan {
  headline: string;
  healthProtectionPriority: boolean;
  blocks: RoutineTimeBlock[];
  safetyDisclaimer: string;
  aiGenerated: boolean;
  modelUsed?: string;
  generatedAtIso: string;
}

export interface IndoorCoachGuidance {
  ventilationWindow: string;
  filtrationChecklist: string[];
  lowSmokeCookingTips: string[];
  disclaimer: string;
  aiGenerated: boolean;
  modelUsed?: string;
}

export interface SustainableAlternative {
  id: string;
  title: string;
  category: "commute" | "home_energy" | "indoor_air" | "community";
  budgetTier: BudgetTier;
  estimatedMonthlyCostInr: number;
  summary: string;
  healthCaveat?: string;
}

/**
 * Deterministic impact calculation keeps climate savings (CO2e) strictly
 * separate from personal local pollution exposure guidance.
 */
export interface DeterministicImpactEstimate {
  climateImpact: {
    dailyCo2eSavedKg: number;
    monthlyCo2eSavedKg: number;
    annualCo2eSavedKg: number;
    methodologyNote: string;
  };
  localExposureContext: {
    ambientUsAqi: number;
    ambientPm25UgM3: number | null;
    outdoorSwitchSafeToday: boolean;
    exposureGuidance: string;
  };
}

export type CalculationBoundary =
  | "tailpipe_ttw"
  | "electricity_generation_scope2"
  | "passenger_transit_operational"
  | "operational_transport_zero";

export type EmissionFactorBasis =
  | "vehicle_km"
  | "passenger_km"
  | "operational_zero";

export interface EmissionFactorEntry {
  factorId: string;
  mode: Exclude<CommuteMode, "walk_cycle">;
  category: "private_car" | "two_wheeler" | "shared_carpool" | "public_transit" | "active_or_remote";
  labelEn: string;
  labelHi: string;
  numericalFactorKgCo2e: number;
  gasBasis: "CO2" | "CO2e" | "zero_operational";
  isDerivedEstimate: boolean;
  uncertaintyRangeKg: readonly [number, number];
  unit: "kg CO2e/vkm" | "kg CO2e/pkm" | "kg CO2e/day" | "kg CO2/vkm" | "kg CO2/pkm";
  basis: EmissionFactorBasis;
  defaultOccupancy: number;
  minOccupancy: number;
  maxOccupancy: number;
  sourceTitle: string;
  tableReference: string;
  sourceUrl: string;
  publicationYear: number;
  geographicApplicability: string;
  indianSpecific: boolean;
  calculationBoundary: CalculationBoundary;
  scopeDescription: string;
  limitations: string;
}

export interface TransportScenarioInput {
  mode: CommuteMode;
  roundTripDistanceKm: number;
  travelDaysPerWeek: number;
  workingWeeksPerYear: number;
  occupancy?: number;
}

export interface TransportScenarioResult {
  mode: Exclude<CommuteMode, "walk_cycle">;
  factor: EmissionFactorEntry;
  roundTripDistanceKm: number;
  travelDaysPerWeek: number;
  workingWeeksPerYear: number;
  appliedOccupancy: number;
  formulaDescription: string;
  dailyKgCo2e: number;
  weeklyKgCo2e: number;
  monthlyKgCo2e: number;
  annualKgCo2e: number;
  annualUncertaintyRangeKg: readonly [number, number];
}

export interface BoundaryCompatibilityNotice {
  compatible: boolean;
  sameBoundary: boolean;
  summaryEn: string;
  summaryHi: string;
  baselineBoundary: CalculationBoundary;
  alternativeBoundary: CalculationBoundary;
}

export interface TransportComparisonResult {
  registryVersion: string;
  baseline: TransportScenarioResult;
  alternative: TransportScenarioResult;
  avoidedDailyKgCo2e: number;
  avoidedWeeklyKgCo2e: number;
  avoidedMonthlyKgCo2e: number;
  avoidedAnnualKgCo2e: number;
  percentageChange: number | null;
  percentageNote: string;
  isNegativeSavings: boolean;
  boundaryNotice: BoundaryCompatibilityNotice;
  assumptions: string[];
  limitations: string[];
}

export interface OutdoorExposureComparisonInput {
  baselineHourIso: string;
  baselinePm25UgM3: number | null;
  baselineUsAqi: number | null;
  alternativeHourIso: string;
  alternativePm25UgM3: number | null;
  alternativeUsAqi: number | null;
  durationHours: number;
  alternativeDurationHours?: number;
  isStaleForecast: boolean;
  dataSourceType: DataSourceType;
  locale?: Locale;
}

export interface OutdoorExposureComparisonResult {
  valid: boolean;
  warningMessage: string | null;
  healthProtectionPriority: boolean;
  baselineDurationHours: number;
  alternativeDurationHours: number;
  baselineConcentrationTimeUgHrM3: number | null;
  alternativeConcentrationTimeUgHrM3: number | null;
  differenceUgHrM3: number | null;
  unit: "µg·h/m³";
  scientificDisclosure: string;
  healthTradeOffNote: string;
}

export type ActivityType =
  | "used_public_transport"
  | "carpooled"
  | "avoided_travel"
  | "indoor_air_action"
  | "outdoor_exposure_action"
  | "household_reduction_action"
  | "ventilation_practice"
  | "daily_planner_action"
  | "community_action";

export interface ActivityLogRecord {
  id: string;
  dedupeKey: string;
  activityType: ActivityType;
  title: string;
  status?: "completed";
  completedAtIso: string;
  dateKey: string;
  baselineMode?: Exclude<CommuteMode, "walk_cycle">;
  alternativeMode?: Exclude<CommuteMode, "walk_cycle">;
  distanceKm?: number;
  distanceBasis?: CommuteDistanceBasis;
  occupancy?: number;
  calculatedSavingsKgCo2e: number | null;
  emissionFactorVersion: string | null;
  evidenceSummary?: string;
  calculationMethod?: string;
  limitations?: string;
  notes?: string;
}

export interface ActivitySummary {
  totalRecords: number;
  dailySavingsKgCo2e: number;
  weeklySavingsKgCo2e: number;
  monthlySavingsKgCo2e: number;
  countsByType: Record<ActivityType, number>;
}

export interface TransportComparisonHistoryRecord {
  id: string;
  createdAtIso: string;
  baselineMode: Exclude<CommuteMode, "walk_cycle">;
  alternativeMode: Exclude<CommuteMode, "walk_cycle">;
  distanceKm: number;
  distanceBasis: CommuteDistanceBasis;
  effectiveRoundTripKm: number;
  baseDaysPerWeek: number;
  altDaysPerWeek: number;
  workingWeeksPerYear: number;
  baselineOccupancy: number;
  alternativeOccupancy: number;
  avoidedDailyKgCo2e: number;
  avoidedWeeklyKgCo2e: number;
  avoidedMonthlyKgCo2e: number;
  avoidedAnnualKgCo2e: number;
  registryVersion: string;
}

export interface EnvironmentalGoalsConfig {
  weeklyCommuteDaysTarget: number | null;
  monthlyCo2eTargetKg: number | null;
  weeklyIndoorActionsTarget: number | null;
  habitConsistencyDaysTarget: number | null;
  goalsConsentAccepted?: boolean;
  updatedAtIso?: string;
}

export interface GoalProgressItem {
  key: "weekly_commute" | "monthly_co2e" | "indoor_actions" | "habit_consistency";
  label: string;
  enabled: boolean;
  currentValue: number;
  targetValue: number | null;
  unit: string;
  remaining: number;
  percentage: number;
  completed: boolean;
}

export interface CategoryProgressEntry {
  categoryKey:
    | "transport"
    | "indoor_ventilation"
    | "outdoor_exposure"
    | "household_community";
  label: string;
  applicable: boolean;
  actionCount: number;
  pointsEarned: number;
  maxPoints: number;
  note: string;
}

export interface SustainabilityScoreBreakdown {
  percentage: number;
  earnedPoints: number;
  applicableMaxPoints: number;
  formulaDescription: string;
  categories: CategoryProgressEntry[];
  completedActionsCount: number;
  activeDaysInWindow: number;
  limitationNote: string;
}

export interface AchievementMilestone {
  id: string;
  title: string;
  detail: string;
  achievedDateKey: string;
}

export interface MonthlyEnvironmentalReport {
  monthKey: string;
  monthLabel: string;
  completedActionsCount: number;
  transportActionsCount: number;
  quantifiedCo2eSavedKg: number;
  annualizedReferenceCo2eKg: number | null;
  categoryProgress: CategoryProgressEntry[];
  goalProgress: GoalProgressItem[];
  previousMonthKey: string;
  comparisonStatus: "comparable" | "insufficient_prior_data";
  previousMonthCo2eSavedKg: number | null;
  previousMonthActionsCount: number;
  comparisonSummary: string;
  dataLimitations: string[];
}

export interface NormalizedPersonalizationContext {
  profileVersion: number;
  locationContext: {
    name: string;
    region?: string;
    country: string;
    timezone: string;
    homeCityName?: string;
    workplaceCityName?: string | null;
    preferredForecastLocation?: PreferredForecastTarget;
  };
  householdContext: {
    profileType: LifestyleCategory;
    adults: number;
    children: number;
    seniors: number;
    totalMembers: number;
    hasVulnerableMembers: boolean;
  };
  scheduleConstraints: {
    workScheduleMode: WorkScheduleMode;
    scheduleWindowSummary?: string;
    outdoorPreference: OutdoorActivityPreference;
    preferredOutdoorActivity?: PreferredOutdoorActivity;
  };
  transportationPreferences: {
    primaryCommute: Exclude<CommuteMode, "walk_cycle">;
    dailyCommuteKm: number;
    commuteDistanceBasis?: CommuteDistanceBasis;
    effectiveRoundTripKm?: number;
    commuteDurationMinutes: number;
    commuteDaysPerWeek: number;
    workingWeeksPerYear: number;
    vehicleOccupancy: number;
    estimatedAnnualBaselineKgCo2e: number;
    baselineFactorId: string;
  };
  budgetConstraints: {
    tier: BudgetTier;
  };
  indoorEnvironment: {
    hasHepaPurifier: boolean;
    canCrossVentilate: boolean;
    ventilationPreference?: VentilationPreference;
    cookingPractice: CookingPractice;
  };
  sustainabilityObjectives: SustainabilityGoal[];
  languagePreference: Locale;
  healthProtectionConsiderations: {
    sensitivityOptIn: boolean;
    hasRespiratorySensitivity: boolean;
    healthProtectionPriority: boolean;
    outdoorSwitchBlockedByPollution: boolean;
    ambientUsAqi: number | null;
  };
  appliedPreferenceLabels: string[];
}

export interface WhatIfScenario {
  id: string;
  label: string;
  baselineCommute: CommuteMode;
  alternativeCommute: CommuteMode;
  daysPerWeek: number;
  roundTripKm: number;
  estimate: DeterministicImpactEstimate;
}

export interface ActivityLogEntry {
  id: string;
  dateIso: string;
  actionTitle: string;
  category: SustainableAlternative["category"];
  co2eSavedKg: number;
  completed: boolean;
}

export type IndoorPollutionSourceKey =
  | "cooking_emissions"
  | "dust_accumulation"
  | "poor_ventilation"
  | "outdoor_infiltration"
  | "incense_candles_combustion"
  | "lack_of_filtration"
  | "cleaning_household_activity";

export type RoomSizeCategory =
  | "compact_bedroom"
  | "medium_living"
  | "open_large_space";

export interface IndoorSourceAssessmentItem {
  key: IndoorPollutionSourceKey;
  label: string;
  selectedByHousehold: boolean;
  relevanceLevel: "high" | "moderate" | "low";
  primaryPollutants: string[];
  reasoning: string;
  mitigationHint: string;
}

export type VentilationDecision =
  | "brief_window_feasible"
  | "caution_short_vent"
  | "avoid_opening_windows"
  | "unknown_missing_data";

export interface VentilationIntelligenceReport {
  decision: VentilationDecision;
  headline: string;
  openingWindowsBeneficial: boolean;
  recommendedWindow: string | null;
  windowAverageUsAqi: number | null;
  worseningWarning: string | null;
  whyCounterproductive: string;
  alternativesWhenAdvisedClosed: string[];
  meteorologicalNote: string;
  dataStatusNote: string;
  isStale: boolean;
  isMissingData: boolean;
}

export interface HepaFiltrationGuidanceReport {
  roomSize: RoomSizeCategory;
  equipmentStatus:
    | "hepa_present"
    | "no_hepa_budget_free"
    | "no_hepa_low_cost"
    | "no_hepa_investment";
  headline: string;
  placementGuidance: string[];
  maintenanceGuidance: string[];
  operationBestPractices: string[];
  budgetOptions: string[];
  safetyDisclosure: string;
}

export interface IndoorDailyActionItem {
  id: string;
  title: string;
  instructions: string;
  reason: string;
  relevantSource: IndoorPollutionSourceKey | "general_indoor_air";
  supportingEvidence: string;
  dataSource: string;
  expectedQualitativeBenefit: string;
  limitations: string;
  priority: "high" | "medium" | "low";
}

export interface IndoorAirIntelligenceBundle {
  locationName: string;
  ambientUsAqi: number | null;
  ambientSeverityLabel: string;
  sourceAssessment: IndoorSourceAssessmentItem[];
  ventilation: VentilationIntelligenceReport;
  hepaGuidance: HepaFiltrationGuidanceReport;
  dailyActionPlan: IndoorDailyActionItem[];
  indoorLimitationNotice: string;
}

export type ProactiveRecommendationCategory =
  | "outdoor_pollution"
  | "smart_ventilation"
  | "personalized_commute"
  | "indoor_action"
  | "sustainability_goal"
  | "forecast_change";

export type ProactiveRecommendationStatus =
  | "new"
  | "viewed"
  | "completed"
  | "dismissed"
  | "snoozed"
  | "expired";

export interface ProactiveRankingBreakdown {
  severityUrgency: number;
  freshnessConfidence: number;
  preferenceRelevance: number;
  practicalUsefulness: number;
  goalTimingBoost: number;
  totalScore: number;
  formulaNote: string;
}

export interface ProactiveRecommendation {
  id: string;
  category: ProactiveRecommendationCategory;
  priority: "high" | "medium" | "low";
  priorityScore: number;
  rankingBreakdown: ProactiveRankingBreakdown;
  title: string;
  practicalAction: string;
  whyRelevantNow: string;
  supportingEvidence: string;
  dataSource: string;
  observationOrForecastTimestamp: string;
  expectedQualitativeBenefit: string;
  limitations: string;
  expiryCondition: string;
  expiresAtIso: string | null;
  evidenceFingerprint: string;
  status: ProactiveRecommendationStatus;
  actionRoute?: string;
  associatedActivityType?: ActivityType;
  associatedDedupeKey?: string;
  quantifiedSavingsKgCo2e?: number | null;
  commuteMeta?: {
    baselineMode: Exclude<CommuteMode, "walk_cycle">;
    alternativeMode: Exclude<CommuteMode, "walk_cycle">;
    distanceKm: number;
    distanceBasis: CommuteDistanceBasis;
    occupancy: number;
  };
}

export interface ProactiveLifecycleEntry {
  id: string;
  category: ProactiveRecommendationCategory;
  title: string;
  status: Exclude<ProactiveRecommendationStatus, "new">;
  updatedAtIso: string;
  expiresAtIso?: string | null;
  snoozedUntilIso?: string | null;
  cooldownUntilIso?: string | null;
  evidenceFingerprint: string;
  statusNote?: string;
}

export interface ProactiveBaselineSnapshot {
  locationId: string;
  locationName: string;
  usAqi: number | null;
  aqiBandKey: string | null;
  trend24h: "rising" | "falling" | "steady" | "insufficient_data" | "unknown";
  peak24hUsAqi: number | null;
  practicalWindowStartIso: string | null;
  modelTimestampIso: string;
  evaluatedAtIso: string;
}

export interface ProactivePersistedState {
  version: number;
  entries: Record<string, ProactiveLifecycleEntry>;
  lastBaseline: ProactiveBaselineSnapshot | null;
}
