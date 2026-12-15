import {
  classifyUsAqi,
  determineDominantPollutant,
  findRelativelyLowerExposureWindows,
  formatDateTimeInTz,
  formatWindowRangeInTz,
  summarizeForecast,
} from "@/lib/air-quality/intelligence";
import {
  buildIndoorAirIntelligenceBundle,
  deriveInitialIndoorSources,
} from "@/lib/air-quality/indoor-intelligence";
import { getLocalDateKey } from "@/lib/impact/activity-tracker";
import {
  computeSustainabilityProgressScore,
  deriveAchievementMilestones,
  evaluateEnvironmentalGoals,
} from "@/lib/impact/progress-engine";
import { compareTransportScenarios } from "@/lib/impact/transport-calculator";
import {
  DEFAULT_PROACTIVE_STATE,
  PROACTIVE_DEFAULT_SNOOZE_HOURS,
  PROACTIVE_DISMISS_COOLDOWN_MS,
  buildForecastBaselineSnapshot,
  detectMaterialForecastShift,
} from "@/lib/personalization/proactive-storage";
import {
  DEFAULT_LOCATION,
  normalizeLegacyCommuteMode,
  resolveEffectiveRoundTripKm,
  resolvePreferredProfileLocation,
} from "@/lib/personalization/profile-storage";
import type {
  ActivityLogRecord,
  AirQualityForecast,
  CommuteMode,
  EnvironmentalGoalsConfig,
  FamilyProfile,
  IndoorPollutionSourceKey,
  Locale,
  ProactiveBaselineSnapshot,
  ProactiveLifecycleEntry,
  ProactivePersistedState,
  ProactiveRankingBreakdown,
  ProactiveRecommendation,
  ProactiveRecommendationCategory,
  ProactiveRecommendationStatus,
} from "@/types/domain";

export interface ProactiveEngineInput {
  profile: FamilyProfile;
  hasSavedProfile?: boolean;
  forecast: AirQualityForecast | null;
  workplaceForecast?: AirQualityForecast | null;
  activities: ActivityLogRecord[];
  goals: EnvironmentalGoalsConfig;
  selectedIndoorSources?: IndoorPollutionSourceKey[] | null;
  proactiveState?: ProactivePersistedState;
  locale?: Locale;
  referenceDate?: Date | null;
}

export interface ProactiveContextSummary {
  locationName: string;
  aqiStandardLabel: string;
  usAqi: number | null;
  severityLabel: string;
  trend24h: "rising" | "falling" | "steady" | "insufficient_data" | "unknown";
  peak24hUsAqi: number | null;
  dataSourceType: AirQualityForecast["provenance"]["dataSourceType"] | "unavailable";
  isForecastStale: boolean;
  isDemoMode: boolean;
  freshnessNote: string;
  activeCount: number;
  completedCount: number;
  dismissedCount: number;
  snoozedCount: number;
  expiredCount: number;
  scorePercentage: number;
  materialShiftDetected: boolean;
  shiftReasons: string[];
}

export interface ProactiveHistoryItem {
  id: string;
  category: ProactiveRecommendationCategory;
  title: string;
  status: "completed" | "dismissed" | "snoozed" | "expired";
  updatedAtIso: string;
  reasonNote: string;
}

export interface ProactiveIntelligenceBundle {
  ready: boolean;
  topRecommendation: ProactiveRecommendation | null;
  additionalRecommendations: ProactiveRecommendation[];
  allActiveRecommendations: ProactiveRecommendation[];
  historyItems: ProactiveHistoryItem[];
  contextSummary: ProactiveContextSummary;
  nextBaselineSnapshot: ProactiveBaselineSnapshot | null;
}

interface CandidateScoringInput {
  severityUrgency: number; // 0-35
  freshnessConfidence: number; // 0-20
  preferenceRelevance: number; // 0-20
  practicalUsefulness: number; // 0-15
  goalTimingBoost: number; // 0-10
  locale: Locale;
}

function buildRankingBreakdown(
  input: CandidateScoringInput
): ProactiveRankingBreakdown {
  const s = Math.max(0, Math.min(35, Math.round(input.severityUrgency)));
  const f = Math.max(0, Math.min(20, Math.round(input.freshnessConfidence)));
  const p = Math.max(0, Math.min(20, Math.round(input.preferenceRelevance)));
  const u = Math.max(0, Math.min(15, Math.round(input.practicalUsefulness)));
  const g = Math.max(0, Math.min(10, Math.round(input.goalTimingBoost)));
  const totalScore = Math.max(0, Math.min(100, s + f + p + u + g));
  const hi = input.locale === "hi";
  return {
    severityUrgency: s,
    freshnessConfidence: f,
    preferenceRelevance: p,
    practicalUsefulness: u,
    goalTimingBoost: g,
    totalScore,
    formulaNote: hi
      ? `पारदर्शी स्कोर = गंभीरता (${s}/35) + ताज़गी (${f}/20) + प्राथमिकता (${p}/20) + उपयोगिता (${u}/15) + लक्ष्य (${g}/10) = ${totalScore}/100`
      : `Transparent score = Severity (${s}/35) + Freshness (${f}/20) + Profile Match (${p}/20) + Practicality (${u}/15) + Goal Timing (${g}/10) = ${totalScore}/100`,
  };
}

function scoreToPriority(totalScore: number): "high" | "medium" | "low" {
  if (totalScore >= 65) return "high";
  if (totalScore >= 42) return "medium";
  return "low";
}

function isForecastBoundCategory(cat: ProactiveRecommendationCategory): boolean {
  return (
    cat === "outdoor_pollution" ||
    cat === "smart_ventilation" ||
    cat === "forecast_change"
  );
}

function chooseAlternativeCommuteMode(
  currentMode: Exclude<CommuteMode, "walk_cycle">,
  ambientUsAqi: number | null,
  effectiveRoundTripKm: number
): Exclude<CommuteMode, "walk_cycle"> | null {
  if (
    currentMode === "walk" ||
    currentMode === "cycle" ||
    currentMode === "work_from_home"
  ) {
    return null;
  }
  if (currentMode === "metro_rail") {
    if (ambientUsAqi !== null && ambientUsAqi < 101 && effectiveRoundTripKm <= 10) {
      return "cycle";
    }
    return null;
  }
  return "metro_rail";
}

function buildOutdoorActivityLabel(
  activity: FamilyProfile["preferredOutdoorActivity"],
  locale: Locale
): string {
  const key = activity ?? "walking";
  const en: Record<NonNullable<FamilyProfile["preferredOutdoorActivity"]>, string> = {
    walking: "walking",
    running_jogging: "running / jogging",
    cycling: "cycling",
    outdoor_errands: "outdoor errands",
    none_indoors: "indoor routine",
  };
  const hi: Record<NonNullable<FamilyProfile["preferredOutdoorActivity"]>, string> = {
    walking: "बाहरी सैर",
    running_jogging: "दौड़ / जॉगिंग",
    cycling: "साइकिलिंग",
    outdoor_errands: "बाहरी कार्य",
    none_indoors: "इनडोर दिनचर्या",
  };
  return locale === "hi" ? hi[key] : en[key];
}

/**
 * Pure deterministic lifecycle transition helpers for client persistence.
 */
export function applyProactiveCompletionTransition(
  state: ProactivePersistedState,
  rec: ProactiveRecommendation,
  nowIso: string
): ProactivePersistedState {
  return {
    ...state,
    entries: {
      ...state.entries,
      [rec.id]: {
        id: rec.id,
        category: rec.category,
        title: rec.title,
        status: "completed",
        updatedAtIso: nowIso,
        expiresAtIso: rec.expiresAtIso,
        evidenceFingerprint: rec.evidenceFingerprint,
        statusNote: "Completed by user",
      },
    },
  };
}

export function applyProactiveDismissTransition(
  state: ProactivePersistedState,
  rec: ProactiveRecommendation,
  nowMs: number
): ProactivePersistedState {
  const nowIso = new Date(nowMs).toISOString();
  const cooldownUntilIso = new Date(
    nowMs + PROACTIVE_DISMISS_COOLDOWN_MS
  ).toISOString();
  return {
    ...state,
    entries: {
      ...state.entries,
      [rec.id]: {
        id: rec.id,
        category: rec.category,
        title: rec.title,
        status: "dismissed",
        updatedAtIso: nowIso,
        cooldownUntilIso,
        expiresAtIso: rec.expiresAtIso,
        evidenceFingerprint: rec.evidenceFingerprint,
        statusNote: `Dismissed (24h cooldown unless evidence shifts)`,
      },
    },
  };
}

export function applyProactiveSnoozeTransition(
  state: ProactivePersistedState,
  rec: ProactiveRecommendation,
  nowMs: number,
  snoozeHours: number = PROACTIVE_DEFAULT_SNOOZE_HOURS
): ProactivePersistedState {
  const boundedHours = Math.max(1, Math.min(48, snoozeHours));
  const nowIso = new Date(nowMs).toISOString();
  const snoozedUntilIso = new Date(
    nowMs + boundedHours * 60 * 60 * 1000
  ).toISOString();
  return {
    ...state,
    entries: {
      ...state.entries,
      [rec.id]: {
        id: rec.id,
        category: rec.category,
        title: rec.title,
        status: "snoozed",
        updatedAtIso: nowIso,
        snoozedUntilIso,
        expiresAtIso: rec.expiresAtIso,
        evidenceFingerprint: rec.evidenceFingerprint,
        statusNote: `Snoozed for ${boundedHours}h`,
      },
    },
  };
}

export function applyProactiveViewTransition(
  state: ProactivePersistedState,
  recommendations: ProactiveRecommendation[],
  nowIso: string
): ProactivePersistedState {
  let changed = false;
  const nextEntries: Record<string, ProactiveLifecycleEntry> = { ...state.entries };

  for (const rec of recommendations) {
    const existing = nextEntries[rec.id];
    if (
      existing &&
      (existing.status === "completed" ||
        existing.status === "dismissed" ||
        existing.status === "snoozed" ||
        existing.evidenceFingerprint === rec.evidenceFingerprint)
    ) {
      continue;
    }
    nextEntries[rec.id] = {
      id: rec.id,
      category: rec.category,
      title: rec.title,
      status: "viewed",
      updatedAtIso: nowIso,
      expiresAtIso: rec.expiresAtIso,
      evidenceFingerprint: rec.evidenceFingerprint,
    };
    changed = true;
  }

  return changed ? { ...state, entries: nextEntries } : state;
}

/**
 * Evaluates all 9 contextual signals deterministically across existing forecast,
 * indoor intelligence, goal progress, commute math, and recommendation lifecycle
 * to produce prioritized, deduplicated, evidence-grounded recommendations.
 */
export function evaluateProactiveRecommendations(
  input: ProactiveEngineInput
): ProactiveIntelligenceBundle {
  const locale = input.locale ?? "en";
  const hi = locale === "hi";
  const refDate =
    input.referenceDate === undefined ? new Date() : input.referenceDate;

  const activeLocation = resolvePreferredProfileLocation(
    input.profile,
    input.forecast?.location ?? DEFAULT_LOCATION
  );

  // SSR / pre-mount placeholder avoids invoking runtime clocks cleanly
  if (!refDate) {
    return {
      ready: false,
      topRecommendation: null,
      additionalRecommendations: [],
      allActiveRecommendations: [],
      historyItems: [],
      contextSummary: {
        locationName: activeLocation.name,
        aqiStandardLabel: "US AQI",
        usAqi: input.forecast?.current.usAqi ?? null,
        severityLabel: hi ? "लोड हो रहा है" : "Evaluating",
        trend24h: "unknown",
        peak24hUsAqi: null,
        dataSourceType: input.forecast?.provenance.dataSourceType ?? "unavailable",
        isForecastStale: false,
        isDemoMode: input.forecast?.provenance.dataSourceType === "demonstration",
        freshnessNote: hi ? "संदर्भ तैयार किया जा रहा है..." : "Evaluating local context...",
        activeCount: 0,
        completedCount: 0,
        dismissedCount: 0,
        snoozedCount: 0,
        expiredCount: 0,
        scorePercentage: 0,
        materialShiftDetected: false,
        shiftReasons: [],
      },
      nextBaselineSnapshot: null,
    };
  }

  const nowMs = refDate.getTime();
  const todayKey = getLocalDateKey(refDate);
  const proactiveState = input.proactiveState ?? DEFAULT_PROACTIVE_STATE;

  const forecast = input.forecast;
  const isDemoMode = forecast?.provenance.dataSourceType === "demonstration";
  const hasForecastObject = Boolean(
    forecast && forecast.provenance.dataSourceType !== "unavailable"
  );
  const isForecastStale = Boolean(
    !hasForecastObject ||
      !forecast ||
      (forecast.provenance.isStale && !isDemoMode)
  );
  const usAqi = hasForecastObject && forecast ? forecast.current.usAqi : null;
  const aqiBand = classifyUsAqi(usAqi);
  const dominant = determineDominantPollutant(forecast?.current.subindices);
  const tz = forecast?.location.timezone || activeLocation.timezone || "Asia/Kolkata";

  const summary24 =
    hasForecastObject && forecast
      ? summarizeForecast(forecast.hourly, 24)
      : null;
  const lowerWindows =
    hasForecastObject && forecast
      ? findRelativelyLowerExposureWindows(forecast.hourly, 2, 48, {
          timezone: tz,
          profile: input.profile,
        })
      : null;
  const practicalWin = lowerWindows?.practicalWindow ?? null;
  const practicalWindowStr = practicalWin
    ? formatWindowRangeInTz(practicalWin.startIso, practicalWin.endIso, tz, true)
    : null;

  const modelTimestampIso =
    forecast?.provenance.modelTimestampIso ??
    forecast?.current.timestampIso ??
    refDate.toISOString();
  const formattedModelTs = forecast
    ? `${formatDateTimeInTz(modelTimestampIso, tz)} (${tz})`
    : hi
      ? "पूर्वानुमान अनुपलब्ध"
      : "Telemetry unavailable";
  const sourceLabel = forecast
    ? `${forecast.provenance.sourceName} (${forecast.provenance.aqiStandard}${isDemoMode ? ", Demonstration" : ""})`
    : "Open-Meteo Air Quality API (unavailable)";

  const nextBaselineSnapshot = buildForecastBaselineSnapshot(
    forecast,
    practicalWin?.startIso ?? null,
    refDate.toISOString()
  );
  const shiftComparison = detectMaterialForecastShift(
    proactiveState.lastBaseline,
    nextBaselineSnapshot
  );

  // Freshness score reflects genuine confidence
  const freshnessScore = !hasForecastObject
    ? 0
    : isForecastStale
      ? 0
      : isDemoMode
        ? 8
        : forecast?.provenance.freshnessStatus === "fresh"
          ? 20
          : 14;

  const isVulnerable =
    input.profile.childrenCount > 0 ||
    input.profile.seniorsCount > 0 ||
    Boolean(
      input.profile.sensitivityOptIn && input.profile.hasRespiratorySensitivity
    );
  const blockThreshold = isVulnerable ? 101 : 151;

  const effectiveCooking = input.profile.cookingPractice ?? "lpg_gas";
  const inferredIndoorSources = deriveInitialIndoorSources({
    cookingStyle: effectiveCooking,
    canCrossVentilate: input.profile.canCrossVentilate,
    hasPurifier: input.profile.hasHepaPurifier,
    ambientUsAqi: usAqi,
  });
  const activeIndoorSources =
    input.selectedIndoorSources ?? inferredIndoorSources;

  const indoorBundle = buildIndoorAirIntelligenceBundle({
    forecast: isForecastStale ? null : forecast,
    profile: input.profile,
    selectedSources: activeIndoorSources,
    cookingStyle: effectiveCooking,
    budgetTier: input.profile.budgetTier,
    hasPurifier: input.profile.hasHepaPurifier,
    ventilationPreference: input.profile.ventilationPreference,
    locale,
  });

  const scoreBreakdown = computeSustainabilityProgressScore({
    records: input.activities,
    profile: input.profile,
    referenceDate: refDate,
    locale,
  });
  const goalProgress = evaluateEnvironmentalGoals({
    goals: input.goals,
    records: input.activities,
    referenceDate: refDate,
    locale,
  });
  const milestones = deriveAchievementMilestones({
    records: input.activities,
    goalProgress,
    referenceDate: refDate,
    locale,
  });

  const todayDedupeSet = new Set(
    input.activities
      .filter((rec) => rec.dateKey === todayKey)
      .map((rec) => rec.dedupeKey)
  );
  const allCompletedTitlesSet = new Set(
    input.activities
      .filter((rec) => rec.dateKey === todayKey)
      .map((rec) => rec.title.toLowerCase())
  );

  const candidates: ProactiveRecommendation[] = [];
  const forecastExpiryIso = new Date(
    nowMs + (isForecastStale ? 0 : 6 * 60 * 60 * 1000)
  ).toISOString();

  // -------------------------------------------------------------------------
  // CATEGORY F: Forecast Change Intelligence
  // -------------------------------------------------------------------------
  if (shiftComparison.materialChanged && forecast && !isForecastStale) {
    const score = buildRankingBreakdown({
      severityUrgency: usAqi !== null && usAqi >= blockThreshold ? 32 : 22,
      freshnessConfidence: freshnessScore,
      preferenceRelevance: 15,
      practicalUsefulness: 14,
      goalTimingBoost: 4,
      locale,
    });
    const shiftSummary = shiftComparison.reasons.join("; ");
    candidates.push({
      id: "proactive-forecast-shift",
      category: "forecast_change",
      priority: scoreToPriority(score.totalScore),
      priorityScore: score.totalScore,
      rankingBreakdown: score,
      title: hi
        ? `${activeLocation.name} के वायु पूर्वानुमान में बड़ा बदलाव`
        : `Material AQI Shift in ${activeLocation.name}`,
      practicalAction:
        usAqi !== null && usAqi >= blockThreshold
          ? hi
            ? "नए ऊंचे प्रदूषण स्तर के अनुसार बाहरी व्यायाम इनडोर शिफ्ट करें और खिड़कियां बंद रखें।"
            : "Update today's routine: move outdoor exertion indoors and keep exterior windows sealed under newly elevated haze."
          : hi
            ? "ताज़ा पूर्वानुमान विंडो के अनुसार अपने बाहरी समय और यात्रा योजना को पुनः जांचें।"
            : "Realign outdoor errands and ventilation slots to match the refreshed 24h–48h modeled forecast trajectory.",
      whyRelevantNow: hi
        ? `पिछले मूल्यांकन के बाद से ताज़ा डेटा में परिवर्तन: ${shiftSummary}। पुराने सुझाव अमान्य किए गए हैं।`
        : `Telemetry changed since your last review (${shiftSummary}); earlier assumptions were reevaluated.`,
      supportingEvidence: hi
        ? `वर्तमान US AQI ${usAqi ?? "N/A"}, 24h प्रवृत्ति: ${summary24?.trend ?? "unknown"}, शिखर: ${summary24?.highestPoint?.usAqi ?? "N/A"}।`
        : `Refreshed US AQI ${usAqi ?? "N/A"}, 24h trend ${summary24?.trend ?? "unknown"}, peak ~${summary24?.highestPoint?.usAqi ?? "N/A"}.`,
      dataSource: sourceLabel,
      observationOrForecastTimestamp: formattedModelTs,
      expectedQualitativeBenefit: hi
        ? "ताज़ा प्रदूषण उछाल या गिरावट के साथ दिनचर्या का त्वरित तालमेल।"
        : "Keeps daily outdoor and ventilation timing aligned with shifting atmospheric dispersion.",
      limitations: hi
        ? "Open-Meteo क्षेत्रीय मॉडल्ड पूर्वानुमान तुलना; आधिकारिक CPCB स्टेशन रीडिंग नहीं।"
        : "Comparison of modeled regional Open-Meteo telemetry rather than stationary ground monitors.",
      expiryCondition: hi
        ? "6 घंटे या अगले पूर्वानुमान बदलाव पर पुनः मूल्यांकन"
        : "Reevaluates on next forecast refresh or after 6h",
      expiresAtIso: forecastExpiryIso,
      evidenceFingerprint: `${activeLocation.id}:shift:${aqiBand.band?.id ?? "na"}:${summary24?.trend ?? "na"}:${summary24?.highestPoint?.usAqi ?? "na"}`,
      status: "new",
      actionRoute: "/dashboard",
    });
  }

  // -------------------------------------------------------------------------
  // CATEGORY A: Outdoor Pollution Intelligence
  // -------------------------------------------------------------------------
  if (hasForecastObject && forecast && usAqi !== null) {
    const elevatedNow = usAqi >= blockThreshold;
    const peakUsAqi = summary24?.highestPoint?.usAqi ?? usAqi;
    const risingPeak =
      summary24?.trend === "rising" || peakUsAqi >= Math.max(135, usAqi + 25);
    const outdoorActivityPref = input.profile.preferredOutdoorActivity ?? "walking";
    const actText = buildOutdoorActivityLabel(outdoorActivityPref, locale);
    const domPollutantText =
      dominant.reliable && dominant.dominantPollutant
        ? `${dominant.dominantPollutant.toUpperCase()} (US AQI subindex ${dominant.subindexValue})`
        : hi
          ? "PM2.5 / समग्र US AQI"
          : "Fine particulates (US AQI)";

    if (elevatedNow || risingPeak) {
      const score = buildRankingBreakdown({
        severityUrgency:
          usAqi >= 201 ? 35 : usAqi >= 151 ? 30 : isVulnerable ? 28 : 22,
        freshnessConfidence: freshnessScore,
        preferenceRelevance:
          outdoorActivityPref !== "none_indoors" || isVulnerable ? 20 : 14,
        practicalUsefulness: 14,
        goalTimingBoost: 5,
        locale,
      });

      candidates.push({
        id: "proactive-outdoor-exertion",
        category: "outdoor_pollution",
        priority: scoreToPriority(score.totalScore),
        priorityScore: score.totalScore,
        rankingBreakdown: score,
        title: elevatedNow
          ? hi
            ? `${activeLocation.name} में अनावश्यक बाहरी मेहनत कम करें (US AQI ${usAqi})`
            : `Reduce Outdoor Exertion in ${activeLocation.name} (US AQI ${usAqi})`
          : hi
            ? `प्रदूषण बढ़ने से पहले ${actText} समय समायोजित करें`
            : `Adjust ${actText} Ahead of Rising Pollution Peak (~US AQI ${peakUsAqi})`,
        practicalAction: elevatedNow
          ? practicalWindowStr && practicalWin && practicalWin.averageUsAqi < blockThreshold
            ? hi
              ? `अभी जोरदार ${actText} टालें। यदि बाहर जाना अनिवार्य हो तो अपेक्षाकृत कम-प्रदूषण अवधि (${practicalWindowStr}, औसत US AQI ~${practicalWin.averageUsAqi}) चुनें और फिट N95/FFP2 मास्क पहनें।`
              : `Pause vigorous ${actText} right now. If an essential trip is required, target the relatively lower daytime window (${practicalWindowStr}, avg US AQI ~${practicalWin.averageUsAqi}) with a snug N95/FFP2 respirator.`
            : hi
              ? `प्रमुख दिन के घंटों में भी प्रदूषण उच्च रहने के कारण ${actText} को घर के भीतर स्थानांतरित करें और बाहरी समय सीमित रखें।`
              : `Shift strenuous ${actText} indoors today; daytime hours remain elevated across the forecast window, so limit outdoor dwell time to essential trips.`
          : hi
            ? `24-घंटे में AQI ~${peakUsAqi} तक बढ़ने का अनुमान है; अभी अपेक्षाकृत बेहतर अवधि (${practicalWindowStr ?? "दोपहर"}) में आवश्यक काम निपटाएं।`
            : `Forecast peaks near US AQI ${peakUsAqi} over 24h; finish essential errands earlier around ${practicalWindowStr ?? "midday dispersion"} before plumes thicken.`,
        whyRelevantNow: elevatedNow
          ? isVulnerable
            ? hi
              ? `प्रमुख प्रदूषक ${domPollutantText}; संवेदनशील परिवार सीमा (${blockThreshold} US AQI) पार हो चुकी है।`
              : `Dominant pollutant is ${domPollutantText}; current US AQI ${usAqi} exceeds the ${blockThreshold} protective threshold for your household.`
            : hi
              ? `प्रमुख प्रदूषक ${domPollutantText} के साथ US AQI ${usAqi} अस्वास्थ्यकर श्रेणी में है।`
              : `Dominant pollutant is ${domPollutantText}; current modeled US AQI (${usAqi}) elevates fine particulate intake during exertion.`
          : hi
            ? `24-घंटे की प्रवृत्ति '${summary24?.trend}' है और शिखर ~${peakUsAqi} अनुमानित है।`
            : `Hourly trend is ${summary24?.trend ?? "rising"} toward ~${peakUsAqi} US AQI later in the 24h horizon.`,
        supportingEvidence: `${domPollutantText}; current US AQI ${usAqi} (${aqiBand.band?.labelEn ?? "Unhealthy"}), 24h peak ${peakUsAqi}${practicalWindowStr ? `, lower window ${practicalWindowStr}` : ""}.`,
        dataSource: sourceLabel,
        observationOrForecastTimestamp: formattedModelTs,
        expectedQualitativeBenefit: hi
          ? "तीव्र श्वसन के दौरान सूक्ष्म कणों के अत्यधिक संपर्क को सीमित करने में सहायक।"
          : "Helps reduce inhaled particulate load during elevated ambient concentration peaks.",
        limitations: hi
          ? "मॉडल्ड US AQI पूर्वानुमान (अधिकृत CPCB NAQI नहीं)। अपेक्षाकृत कम-प्रदूषण अवधि को 'पूर्णतः सुरक्षित हवा' की गारंटी न समझें; यह चिकित्सा सलाह नहीं है।"
          : "Modeled US AQI forecast only (distinct from CPCB NAQI). A relatively lower-AQI period is NOT guaranteed safe air, and this is non-medical guidance.",
        expiryCondition: hi
          ? "यदि डेटा पुराना हो या 6 घंटे बीत जाएं तो स्वतः समाप्त"
          : "Expires if forecast becomes stale or after 6h",
        expiresAtIso: forecastExpiryIso,
        evidenceFingerprint: `${activeLocation.id}:outdoor:${aqiBand.band?.id ?? "na"}:${outdoorActivityPref}:${practicalWin?.startIso ?? "none"}`,
        status: "new",
        actionRoute: "/planner",
        associatedActivityType: "outdoor_exposure_action",
        associatedDedupeKey: `proactive:proactive-outdoor-exertion`,
      });
    } else if (outdoorActivityPref !== "none_indoors" && practicalWindowStr && practicalWin) {
      const score = buildRankingBreakdown({
        severityUrgency: 14,
        freshnessConfidence: freshnessScore,
        preferenceRelevance: 18,
        practicalUsefulness: 13,
        goalTimingBoost: 4,
        locale,
      });
      candidates.push({
        id: "proactive-outdoor-window",
        category: "outdoor_pollution",
        priority: scoreToPriority(score.totalScore),
        priorityScore: score.totalScore,
        rankingBreakdown: score,
        title: hi
          ? `${actText} के लिए कम-प्रदूषण अवधि: ${practicalWindowStr}`
          : `Relatively Lower Window for ${actText}: ${practicalWindowStr}`,
        practicalAction: hi
          ? `मुख्य ट्रैफिक सड़कों से हटकर ${practicalWindowStr} (औसत मॉडल्ड US AQI ~${practicalWin.averageUsAqi}) के आसपास अपनी ${actText} की योजना बनाएं।`
          : `Plan ${actText} around ${practicalWindowStr} (modeled avg US AQI ~${practicalWin.averageUsAqi}) along quieter streets away from arterial traffic.`,
        whyRelevantNow: hi
          ? `आपकी ${actText} प्राथमिकता और दिन के घंटे में अपेक्षाकृत बेहतर प्रसार विंडो से मेल खाता है।`
          : `Matches your ${actText} preference during the lowest active daytime window in the 48h modeled outlook.`,
        supportingEvidence: `${domPollutantText}; current US AQI ${usAqi}, selected daytime slot avg US AQI ~${practicalWin.averageUsAqi}.`,
        dataSource: sourceLabel,
        observationOrForecastTimestamp: formattedModelTs,
        expectedQualitativeBenefit: hi
          ? "सुबह-शाम के संचय शिखर की तुलना में कम परिवेशी सांद्रता।"
          : "Targets lower daytime concentration hours than early-morning or evening inversion peaks.",
        limitations: hi
          ? "अपेक्षाकृत कम-प्रदूषण अवधि 'सुरक्षित हवा' की गारंटी नहीं है; यदि सड़क पर धुआं दिखे तो समय छोटा रखें।"
          : "Relatively lower exposure is NOT a guarantee of clean/safe air; Open-Meteo regional CAMS model only.",
        expiryCondition: hi
          ? "अनुशंसित विंडो बीतने या डेटा पुराना होने पर समाप्त"
          : "Expires after the recommended window or if forecast turns stale",
        expiresAtIso: practicalWin.endIso,
        evidenceFingerprint: `${activeLocation.id}:window:${aqiBand.band?.id ?? "na"}:${practicalWin.startIso}`,
        status: "new",
        actionRoute: "/planner",
        associatedActivityType: "outdoor_exposure_action",
        associatedDedupeKey: `proactive:proactive-outdoor-window`,
      });
    }
  }

  // -------------------------------------------------------------------------
  // CATEGORY B: Smart Ventilation Intelligence (reuses evaluateIndoorVentilation)
  // -------------------------------------------------------------------------
  if (
    hasForecastObject &&
    forecast &&
    !isForecastStale &&
    indoorBundle.ventilation.decision !== "unknown_missing_data"
  ) {
    const vent = indoorBundle.ventilation;
    const isSealAdvice = vent.decision === "avoid_opening_windows";
    const score = buildRankingBreakdown({
      severityUrgency: isSealAdvice ? 28 : 18,
      freshnessConfidence: freshnessScore,
      preferenceRelevance: 18,
      practicalUsefulness: 14,
      goalTimingBoost: 4,
      locale,
    });

    const altSummary = vent.alternativesWhenAdvisedClosed.slice(0, 2).join(" ");
    candidates.push({
      id: "proactive-smart-ventilation",
      category: "smart_ventilation",
      priority: scoreToPriority(score.totalScore),
      priorityScore: score.totalScore,
      rankingBreakdown: score,
      title: vent.headline,
      practicalAction: isSealAdvice
        ? hi
          ? `खिड़कियां बंद रखें — ${altSummary}`
          : `Keep exterior windows closed. Alternative indoor controls: ${altSummary}`
        : hi
          ? `${vent.recommendedWindow ?? "दोपहर के हल्के समय"} के आसपास केवल 10–15 मिनट क्रॉस-वेंटिलेट करें; यदि पास में धुआं या ट्रैफिक बढ़े तो तुरंत बंद कर दें।`
          : `Open opposing windows briefly for 10–15 min around ${vent.recommendedWindow ?? "the calmer midday window"}, then close tightly before evening accumulation begins.`,
      whyRelevantNow: vent.worseningWarning ?? vent.whyCounterproductive,
      supportingEvidence: `${vent.dataStatusNote}${vent.windowAverageUsAqi !== null ? `; window avg US AQI ~${vent.windowAverageUsAqi}` : ""}. ${vent.meteorologicalNote}`,
      dataSource: sourceLabel,
      observationOrForecastTimestamp: formattedModelTs,
      expectedQualitativeBenefit: isSealAdvice
        ? hi
          ? "बाहरी धुएं व कणों के अनावश्यक अंतर्ग्रहण को कम करता है।"
          : "Limits unmonitored outdoor particulate infiltration during unhealthy ambient hours."
        : hi
          ? "कम बाहरी AQI विंडो में इनडोर CO2 और रसोई भाप निकालने में मदद करता है।"
          : "Exchanges indoor stale air/CO2 during the relatively lower ambient concentration window.",
      limitations: hi
        ? "बाहरी पूर्वानुमान पर आधारित; बिना कमरा सेंसर के वास्तविक इनडोर AQI ज्ञात नहीं है। मौसम पवन गति अनुपलब्ध होने पर केवल प्रदूषण रुझान उपयोग होता है।"
        : "Based on outdoor modeled pollutants only — does NOT measure indoor room air quality; wind telemetry note disclosed above.",
      expiryCondition: hi
        ? "पूर्वानुमान पुराना होने या अगले 6 घंटे में समाप्त"
        : "Expires when forecast turns stale or after 6h",
      expiresAtIso: forecastExpiryIso,
      evidenceFingerprint: `${activeLocation.id}:vent:${vent.decision}:${vent.recommendedWindow ?? "none"}:${aqiBand.band?.id ?? "na"}`,
      status: "new",
      actionRoute: "/indoor-air",
      associatedActivityType: "ventilation_practice",
      associatedDedupeKey: "proactive:proactive-smart-ventilation",
    });
  }

  // -------------------------------------------------------------------------
  // CATEGORY C: Personalized Commute Intelligence (reuses compareTransportScenarios)
  // -------------------------------------------------------------------------
  const effectiveKm = resolveEffectiveRoundTripKm(input.profile);
  const currentMode = normalizeLegacyCommuteMode(input.profile.primaryCommute);
  const altCommuteMode = chooseAlternativeCommuteMode(
    currentMode,
    usAqi,
    effectiveKm
  );
  if (altCommuteMode && effectiveKm > 0) {
    const daysPerWk = Math.max(1, input.profile.commuteDaysPerWeek ?? 5);
    const wksPerYr = Math.max(1, input.profile.workingWeeksPerYear ?? 48);
    const occ = Math.max(1, input.profile.vehicleOccupancy ?? 1);
    const cmp = compareTransportScenarios({
      baseline: {
        mode: currentMode,
        roundTripDistanceKm: effectiveKm,
        travelDaysPerWeek: daysPerWk,
        workingWeeksPerYear: wksPerYr,
        occupancy: occ,
      },
      alternative: {
        mode: altCommuteMode,
        roundTripDistanceKm: effectiveKm,
        travelDaysPerWeek: daysPerWk,
        workingWeeksPerYear: wksPerYr,
        occupancy: occ,
      },
    });
    const dailySaved = cmp.avoidedDailyKgCo2e;
    if (dailySaved > 0 && !cmp.isNegativeSavings) {
      const score = buildRankingBreakdown({
        severityUrgency: 16,
        freshnessConfidence: 18,
        preferenceRelevance: input.hasSavedProfile ? 19 : 12,
        practicalUsefulness: 14,
        goalTimingBoost: 7,
        locale,
      });
      const basisLabel =
        input.profile.commuteDistanceBasis === "one_way"
          ? hi
            ? `${input.profile.dailyCommuteKm} किमी एक-तरफ़ा (×2 = ${effectiveKm} किमी/दिन)`
            : `${input.profile.dailyCommuteKm} km one-way (doubled to ${effectiveKm} km/day round-trip)`
          : hi
            ? `${effectiveKm} किमी कुल दैनिक राउंड-ट्रिप`
            : `${effectiveKm} km daily round-trip`;
      const altLabel = hi ? cmp.alternative.factor.labelHi : cmp.alternative.factor.labelEn;
      const baseLabel = hi ? cmp.baseline.factor.labelHi : cmp.baseline.factor.labelEn;

      candidates.push({
        id: "proactive-commute-shift",
        category: "personalized_commute",
        priority: scoreToPriority(score.totalScore),
        priorityScore: score.totalScore,
        rankingBreakdown: score,
        title: hi
          ? `${baseLabel} की जगह ${altLabel} अपनाएं`
          : `Switch Commute: ${baseLabel} → ${altLabel}`,
        practicalAction: hi
          ? `इस सप्ताह कम से कम एक यात्रा दिन ${altLabel} से बदलें: प्रति यात्रा ~${dailySaved} kg CO₂e परिचालन बचत (~${cmp.avoidedAnnualKgCo2e} kg/वर्ष अनुमान)।`
          : `Shift upcoming commute trips from ${baseLabel} to ${altLabel}: saves ~${dailySaved} kg operational CO₂e per round-trip day (~${cmp.avoidedAnnualKgCo2e} kg CO₂e/yr estimated).`,
        whyRelevantNow: hi
          ? `आपकी सहेजी गई ${basisLabel} (${daysPerWk} दिन/सप्ताह, ${occ} यात्री) प्रोफ़ाइल से गणना।`
          : `Computed directly from your ${basisLabel}, ${daysPerWk} days/week, ${wksPerYr} wks/yr, occupancy ${occ} profile.`,
        supportingEvidence: `Registry ${cmp.registryVersion}: ${cmp.baseline.factor.factorId} (${cmp.baseline.factor.numericalFactorKgCo2e} ${cmp.baseline.factor.unit}) vs ${cmp.alternative.factor.factorId} (${cmp.alternative.factor.numericalFactorKgCo2e} ${cmp.alternative.factor.unit}). ${cmp.assumptions[0] ?? ""}`,
        dataSource: "VayuWise Verified Emission Factor Registry (2026.11-audit-v5)",
        observationOrForecastTimestamp: `${todayKey} (Profile Schedule)`,
        expectedQualitativeBenefit: hi
          ? `दैनिक परिचालन कार्बन बचत + मुख्य सड़क पर कम व्यक्तिगत वाहन उपयोग (${dailySaved} kg CO₂e/दिन)।`
          : `Estimated operational CO₂e reduction of ${dailySaved} kg/day (${cmp.percentageChange ?? 0}%).`,
        limitations: hi
          ? "परिचालन उत्सर्जन अनुमान केवल दूरी और कारकों पर आधारित है — वास्तविक ट्रैफ़िक जाम, मार्ग उपलब्धता या निर्माण उत्सर्जन शामिल नहीं है।"
          : "Operational tailpipe/Scope-2 comparison only — does NOT assume live road traffic or route timings; vehicle manufacturing excluded.",
        expiryCondition: hi
          ? "यात्रा दूरी या मोड बदलने पर पुनः गणना"
          : "Reevaluates when commute profile or AQI tier shifts",
        expiresAtIso: null,
        evidenceFingerprint: `commute:${currentMode}->${altCommuteMode}:${effectiveKm}:${daysPerWk}:${occ}`,
        status: "new",
        actionRoute: "/impact",
        associatedActivityType:
          altCommuteMode === "carpool" ? "carpooled" : "used_public_transport",
        associatedDedupeKey: `proactive:commute:${currentMode}->${altCommuteMode}:${effectiveKm}`,
        quantifiedSavingsKgCo2e: dailySaved,
        commuteMeta: {
          baselineMode: currentMode,
          alternativeMode: altCommuteMode,
          distanceKm: effectiveKm,
          distanceBasis: input.profile.commuteDistanceBasis ?? "round_trip",
          occupancy: occ,
        },
      });
    }
  }

  // -------------------------------------------------------------------------
  // CATEGORY D: Indoor Air Action Intelligence (highlights incomplete actions cleanly)
  // -------------------------------------------------------------------------
  const incompleteIndoorActions = indoorBundle.dailyActionPlan.filter(
    (act) =>
      !todayDedupeSet.has(`indoor-plan:${act.id}`) &&
      !todayDedupeSet.has(`proactive:proactive-indoor-${act.id}`) &&
      !allCompletedTitlesSet.has(act.title.toLowerCase())
  );

  for (const indoorAct of incompleteIndoorActions.slice(0, 1)) {
    const score = buildRankingBreakdown({
      severityUrgency:
        indoorAct.priority === "high"
          ? usAqi !== null && usAqi >= 151
            ? 29
            : 23
          : 15,
      freshnessConfidence: hasForecastObject && !isForecastStale ? 17 : 12,
      preferenceRelevance: 18,
      practicalUsefulness: 14,
      goalTimingBoost: 6,
      locale,
    });
    candidates.push({
      id: `proactive-indoor-${indoorAct.id}`,
      category: "indoor_action",
      priority: scoreToPriority(score.totalScore),
      priorityScore: score.totalScore,
      rankingBreakdown: score,
      title: indoorAct.title,
      practicalAction: indoorAct.instructions,
      whyRelevantNow: indoorAct.reason,
      supportingEvidence: `${indoorAct.supportingEvidence}${input.profile.hasHepaPurifier ? ` · ${indoorBundle.hepaGuidance.headline}` : ""}`,
      dataSource: indoorAct.dataSource,
      observationOrForecastTimestamp: formattedModelTs,
      expectedQualitativeBenefit: indoorAct.expectedQualitativeBenefit,
      limitations: indoorAct.limitations,
      expiryCondition: hi
        ? "पूर्ण चिह्नित करने या आज समाप्त होने पर हट जाएगा"
        : "Clears from pending once completed today",
      expiresAtIso: null,
      evidenceFingerprint: `indoor:${indoorAct.id}:${effectiveCooking}:${input.profile.hasHepaPurifier}:${activeIndoorSources.join(",")}`,
      status: "new",
      actionRoute: "/indoor-air",
      associatedActivityType: "indoor_air_action",
      associatedDedupeKey: `indoor-plan:${indoorAct.id}`,
    });
  }

  // -------------------------------------------------------------------------
  // CATEGORY E: Sustainability Goal Intelligence (uses progress-engine.ts)
  // -------------------------------------------------------------------------
  const enabledIncompleteGoals = goalProgress
    .filter((g) => g.enabled && !g.completed && g.remaining > 0)
    .sort((a, b) => b.percentage - a.percentage);

  const daysUntilEndOfWeek = 7 - refDate.getDay();
  const approachingGoal = enabledIncompleteGoals[0];
  if (approachingGoal) {
    const score = buildRankingBreakdown({
      severityUrgency: 14,
      freshnessConfidence: 18,
      preferenceRelevance: input.goals.goalsConsentAccepted ? 18 : 13,
      practicalUsefulness: 13,
      goalTimingBoost: daysUntilEndOfWeek <= 2 ? 10 : 8,
      locale,
    });
    candidates.push({
      id: `proactive-goal-${approachingGoal.key}`,
      category: "sustainability_goal",
      priority: scoreToPriority(score.totalScore),
      priorityScore: score.totalScore,
      rankingBreakdown: score,
      title: hi
        ? `लक्ष्य के करीब: ${approachingGoal.label}`
        : `Goal Close to Target: ${approachingGoal.label}`,
      practicalAction: hi
        ? `लक्ष्य पूरा करने के लिए केवल ${approachingGoal.remaining} ${approachingGoal.unit} शेष (${approachingGoal.currentValue}/${approachingGoal.targetValue})। अपनी क्षमता के अनुसार एक व्यावहारिक कदम आज जोड़ें।`
        : `Only ${approachingGoal.remaining} ${approachingGoal.unit} left (${approachingGoal.currentValue}/${approachingGoal.targetValue}). Pick one realistic action today as convenience permits.`,
      whyRelevantNow: hi
        ? `सक्रिय लक्ष्य ${approachingGoal.percentage}% पूर्ण है; स्थिरता प्रगति स्कोर: ${scoreBreakdown.percentage}%।`
        : `Active target is ${approachingGoal.percentage}% complete with Sustainability Progress Score at ${scoreBreakdown.percentage}%.`,
      supportingEvidence: `${scoreBreakdown.formulaDescription}. ${approachingGoal.label}: ${approachingGoal.currentValue}/${approachingGoal.targetValue} ${approachingGoal.unit}.`,
      dataSource: "VayuWise Deterministic Progress & Activity Tracker",
      observationOrForecastTimestamp: `${todayKey} (Local Progress)`,
      expectedQualitativeBenefit: hi
        ? "बिना अनावश्यक दबाव के निरंतर पर्यावरण आदत बनाए रखने में मदद।"
        : "Supports steady, realistic habit follow-through toward your self-chosen goal.",
      limitations: scoreBreakdown.limitationNote,
      expiryCondition: hi
        ? "लक्ष्य पूर्ण होने या बदलने पर अपडेट होगा"
        : "Clears automatically once the goal target is reached",
      expiresAtIso: null,
      evidenceFingerprint: `goal:${approachingGoal.key}:${approachingGoal.targetValue}:${approachingGoal.currentValue}`,
      status: "new",
      actionRoute: "/impact#progress",
      associatedActivityType:
        approachingGoal.key === "indoor_actions"
          ? "indoor_air_action"
          : "household_reduction_action",
      associatedDedupeKey: `proactive:goal:${approachingGoal.key}:${todayKey}`,
    });
  } else if (milestones.length > 0) {
    const latestMs = milestones[milestones.length - 1];
    const score = buildRankingBreakdown({
      severityUrgency: 10,
      freshnessConfidence: 18,
      preferenceRelevance: 15,
      practicalUsefulness: 10,
      goalTimingBoost: 7,
      locale,
    });
    candidates.push({
      id: `proactive-milestone-${latestMs.id}`,
      category: "sustainability_goal",
      priority: "low",
      priorityScore: score.totalScore,
      rankingBreakdown: score,
      title: hi ? `उपलब्धि मान्यता: ${latestMs.title}` : `Milestone Recognized: ${latestMs.title}`,
      practicalAction: hi
        ? `${latestMs.detail} वर्तमान स्कोर ${scoreBreakdown.percentage}% बनाए रखें और नए लक्ष्य देखें।`
        : `${latestMs.detail} Review your Impact Hub anytime to keep tracking verified actions (${scoreBreakdown.percentage}% score).`,
      whyRelevantNow: hi
        ? "आपके सत्यापित इन-ऐप रिकॉर्ड के आधार पर उपलब्धि पूरी हुई।"
        : "Triggered from a genuine verified milestone in your local tracker.",
      supportingEvidence: scoreBreakdown.formulaDescription,
      dataSource: "VayuWise Verified Achievement History",
      observationOrForecastTimestamp: latestMs.achievedDateKey,
      expectedQualitativeBenefit: hi
        ? "निरंतर पर्यावरण जागरूकता को सकारात्मक पहचान देता है।"
        : "Reinforces real completed progress without artificial badges.",
      limitations: scoreBreakdown.limitationNote,
      expiryCondition: hi
        ? "समीक्षा या खारिज करने के बाद इतिहास में रहेगा"
        : "Moves to history once acknowledged",
      expiresAtIso: null,
      evidenceFingerprint: `milestone:${latestMs.id}:${latestMs.achievedDateKey}`,
      status: "new",
      actionRoute: "/impact#progress",
    });
  }

  // -------------------------------------------------------------------------
  // SMART DEDUPLICATION & LIFECYCLE RESOLUTION (PART 5)
  // -------------------------------------------------------------------------
  const seenIds = new Set<string>();
  const activeQueue: ProactiveRecommendation[] = [];
  const historyItems: ProactiveHistoryItem[] = [];
  const handledIds = new Set<string>();

  for (const candidate of candidates) {
    if (seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);

    const lifeEntry = proactiveState.entries[candidate.id];

    // 1. Stale or unavailable telemetry expires forecast-dependent recommendations cleanly
    if (isForecastBoundCategory(candidate.category) && isForecastStale) {
      handledIds.add(candidate.id);
      historyItems.push({
        id: candidate.id,
        category: candidate.category,
        title: candidate.title,
        status: "expired",
        updatedAtIso: refDate.toISOString(),
        reasonNote: hi
          ? "बाहरी पूर्वानुमान डेटा पुराना या अनुपलब्ध होने से समाप्त — रीफ़्रेश आवश्यक।"
          : "Expired because underlying forecast telemetry is stale or unavailable — refresh required.",
      });
      continue;
    }

    // 2. Check completion in Activity Tracker OR lifecycle store
    const completedInTracker = Boolean(
      (candidate.associatedDedupeKey &&
        todayDedupeSet.has(candidate.associatedDedupeKey)) ||
        todayDedupeSet.has(`proactive:${candidate.id}`)
    );
    const completedInLifecycle =
      lifeEntry?.status === "completed" &&
      lifeEntry.updatedAtIso.slice(0, 10) === todayKey;

    if (completedInTracker || completedInLifecycle) {
      handledIds.add(candidate.id);
      historyItems.push({
        id: candidate.id,
        category: candidate.category,
        title: candidate.title,
        status: "completed",
        updatedAtIso: lifeEntry?.updatedAtIso ?? refDate.toISOString(),
        reasonNote: hi
          ? "आज पूर्ण के रूप में दर्ज (दोहरी अनुशंसा रोकी गई)।"
          : "Marked completed today (duplicate pending nudge suppressed).",
      });
      continue;
    }

    // 3. Check explicit lifecycle expiration
    if (
      candidate.expiresAtIso &&
      Number.isFinite(Date.parse(candidate.expiresAtIso)) &&
      nowMs > Date.parse(candidate.expiresAtIso)
    ) {
      handledIds.add(candidate.id);
      historyItems.push({
        id: candidate.id,
        category: candidate.category,
        title: candidate.title,
        status: "expired",
        updatedAtIso: candidate.expiresAtIso,
        reasonNote: hi ? "अनुशंसित समय विंडो समाप्त हो चुकी है।" : "Recommended time window has elapsed.",
      });
      continue;
    }

    // 4. Snoozed cooldown check
    if (
      lifeEntry?.status === "snoozed" &&
      lifeEntry.snoozedUntilIso &&
      nowMs < Date.parse(lifeEntry.snoozedUntilIso)
    ) {
      handledIds.add(candidate.id);
      historyItems.push({
        id: candidate.id,
        category: candidate.category,
        title: candidate.title,
        status: "snoozed",
        updatedAtIso: lifeEntry.updatedAtIso,
        reasonNote: hi
          ? `${lifeEntry.snoozedUntilIso.slice(11, 16)} UTC तक स्नूज़ किया गया।`
          : `Snoozed until ${formatDateTimeInTz(lifeEntry.snoozedUntilIso, tz)}.`,
      });
      continue;
    }

    // 5. Dismissed cooldown check — only resurface if cooldown expired OR evidence changed materially
    if (lifeEntry?.status === "dismissed") {
      const cooldownEndMs = lifeEntry.cooldownUntilIso
        ? Date.parse(lifeEntry.cooldownUntilIso)
        : 0;
      const inCooldown = cooldownEndMs > 0 && nowMs < cooldownEndMs;
      const sameEvidence = lifeEntry.evidenceFingerprint === candidate.evidenceFingerprint;
      const resurfaceDueToMaterialShift =
        !sameEvidence &&
        (shiftComparison.materialChanged || !lifeEntry.evidenceFingerprint.startsWith(activeLocation.id));

      if (inCooldown && !resurfaceDueToMaterialShift) {
        handledIds.add(candidate.id);
        historyItems.push({
          id: candidate.id,
          category: candidate.category,
          title: candidate.title,
          status: "dismissed",
          updatedAtIso: lifeEntry.updatedAtIso,
          reasonNote: hi
            ? "उपयोगकर्ता द्वारा हटाया गया (साक्ष्य बदलने या 24 घंटे कूलडाउन तक छिपा रहेगा)।"
            : "Dismissed by user (paused during 24h cooldown unless evidence shifts materially).",
        });
        continue;
      }
    }

    const effectiveStatus: ProactiveRecommendationStatus =
      lifeEntry?.status === "viewed" &&
      lifeEntry.evidenceFingerprint === candidate.evidenceFingerprint
        ? "viewed"
        : "new";

    activeQueue.push({
      ...candidate,
      status: effectiveStatus,
    });
  }

  // Also include historical entries (e.g. from expired stale forecast or past dismissals) not regenerated
  for (const [id, entry] of Object.entries(proactiveState.entries)) {
    if (seenIds.has(id) || handledIds.has(id)) continue;
    if (entry.status === "viewed") continue;
    const staleExpiredEntry =
      isForecastBoundCategory(entry.category) && isForecastStale;
    if (
      entry.status === "completed" ||
      entry.status === "dismissed" ||
      entry.status === "snoozed" ||
      staleExpiredEntry
    ) {
      historyItems.push({
        id: entry.id,
        category: entry.category,
        title: entry.title,
        status: staleExpiredEntry ? "expired" : entry.status,
        updatedAtIso: entry.updatedAtIso,
        reasonNote: staleExpiredEntry
          ? hi
            ? "पूर्वानुमान डेटा पुराना होने के कारण अमान्य।"
            : "Expired after forecast telemetry turned stale."
          : entry.statusNote ?? entry.status,
      });
    }
  }

  // Deterministic ranking: highest totalScore first, then priority tiebreakers
  activeQueue.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) {
      return b.priorityScore - a.priorityScore;
    }
    return a.id.localeCompare(b.id);
  });

  // Cap surfaced pending list conservatively (1 top + up to 4 additional category-diverse items)
  const boundedActive = activeQueue.slice(0, 5);

  const freshnessNote = !hasForecastObject
    ? hi
      ? "Open-Meteo पूर्वानुमान अनुपलब्ध है — केवल ऑफ़लाइन व प्रोफ़ाइल-आधारित सुरक्षित सुझाव सक्रिय हैं।"
      : "Outdoor forecast unavailable — forecast-dependent alerts suppressed cleanly; only local profile & goal guidance remains active."
    : isForecastStale
      ? hi
        ? "पूर्वानुमान डेटा पुराना है — मौसम-आधारित सक्रिय अलर्ट अस्थायी रूप से समाप्त किए गए हैं; कृपया रीफ़्रेश करें।"
        : "Displayed forecast data is stale — forecast-dependent recommendations are marked expired until refreshed."
      : isDemoMode
        ? hi
          ? "डेमो डेटा मोड (वास्तविक ताज़ा स्टेशन माप नहीं) — इंटरफ़ेस सत्यापन हेतु।"
          : "Demonstration dataset active (not live readings) — regional modeled estimates shown with lower freshness confidence."
        : hi
          ? `Open-Meteo (${forecast?.provenance.aqiStandard}) · ${formattedModelTs}`
          : `Open-Meteo modeled ${forecast?.provenance.aqiStandard} telemetry · ${formattedModelTs}`;

  return {
    ready: true,
    topRecommendation: boundedActive[0] ?? null,
    additionalRecommendations: boundedActive.slice(1),
    allActiveRecommendations: boundedActive,
    historyItems,
    contextSummary: {
      locationName: activeLocation.name,
      aqiStandardLabel: forecast?.provenance.aqiStandard ?? "US_AQI",
      usAqi,
      severityLabel: hasForecastObject
        ? locale === "hi"
          ? (aqiBand.band?.labelHi ?? "अनुपलब्ध")
          : (aqiBand.band?.labelEn ?? "Unavailable")
        : hi
          ? "अनुपलब्ध"
          : "Unavailable",
      trend24h: summary24?.trend ?? "unknown",
      peak24hUsAqi: summary24?.highestPoint?.usAqi ?? null,
      dataSourceType: forecast?.provenance.dataSourceType ?? "unavailable",
      isForecastStale,
      isDemoMode,
      freshnessNote,
      activeCount: boundedActive.length,
      completedCount: historyItems.filter((h) => h.status === "completed").length,
      dismissedCount: historyItems.filter((h) => h.status === "dismissed").length,
      snoozedCount: historyItems.filter((h) => h.status === "snoozed").length,
      expiredCount: historyItems.filter((h) => h.status === "expired").length,
      scorePercentage: scoreBreakdown.percentage,
      materialShiftDetected: shiftComparison.materialChanged,
      shiftReasons: shiftComparison.reasons,
    },
    nextBaselineSnapshot,
  };
}
