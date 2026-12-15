import {
  getLocalDateKey,
  summarizeActivities,
} from "@/lib/impact/activity-tracker";
import type {
  AchievementMilestone,
  ActivityLogRecord,
  CategoryProgressEntry,
  EnvironmentalGoalsConfig,
  FamilyProfile,
  GoalProgressItem,
  Locale,
  MonthlyEnvironmentalReport,
  SustainabilityScoreBreakdown,
} from "@/types/domain";

export const DEFAULT_ENVIRONMENTAL_GOALS: EnvironmentalGoalsConfig = {
  weeklyCommuteDaysTarget: 3,
  monthlyCo2eTargetKg: 25,
  weeklyIndoorActionsTarget: 3,
  habitConsistencyDaysTarget: 4,
  goalsConsentAccepted: false,
};

function isTransportType(type: ActivityLogRecord["activityType"]): boolean {
  return (
    type === "used_public_transport" ||
    type === "carpooled" ||
    type === "avoided_travel"
  );
}

function isIndoorOrVentType(type: ActivityLogRecord["activityType"]): boolean {
  return (
    type === "indoor_air_action" ||
    type === "ventilation_practice" ||
    type === "daily_planner_action"
  );
}

function isOutdoorExposureType(type: ActivityLogRecord["activityType"]): boolean {
  return type === "outdoor_exposure_action";
}

function isHouseholdOrCommunityType(type: ActivityLogRecord["activityType"]): boolean {
  return (
    type === "household_reduction_action" ||
    type === "community_action"
  );
}

function filterWindowRecords(
  records: ActivityLogRecord[],
  referenceDate: Date | null,
  windowDays: number
): ActivityLogRecord[] {
  if (!referenceDate) return records;
  const refMs = referenceDate.getTime();
  const cutoffMs = refMs - windowDays * 86_400_000;
  return records.filter((rec) => {
    const t = Date.parse(rec.completedAtIso);
    return Number.isFinite(t) && t >= cutoffMs && t <= refMs + 86_400_000;
  });
}

function computeCategoryBreakdown(params: {
  records: ActivityLogRecord[];
  profile: Pick<FamilyProfile, "primaryCommute" | "dailyCommuteKm">;
  locale: Locale;
}): CategoryProgressEntry[] {
  const hi = params.locale === "hi";
  const transportCount = params.records.filter((r) =>
    isTransportType(r.activityType)
  ).length;
  const indoorCount = params.records.filter((r) =>
    isIndoorOrVentType(r.activityType)
  ).length;
  const outdoorCount = params.records.filter((r) =>
    isOutdoorExposureType(r.activityType)
  ).length;
  const householdCount = params.records.filter((r) =>
    isHouseholdOrCommunityType(r.activityType)
  ).length;

  // Never penalize zero-commute remote workers/students when commute swap doesn't apply
  const transportApplicable =
    !(
      params.profile.primaryCommute === "work_from_home" &&
      params.profile.dailyCommuteKm === 0
    ) || transportCount > 0;

  const transportPts = transportApplicable
    ? Math.min(40, transportCount * 10)
    : 0;
  const indoorPts =
    indoorCount >= 3 ? 25 : indoorCount === 2 ? 17 : indoorCount === 1 ? 8 : 0;
  const outdoorPts =
    outdoorCount >= 2 ? 20 : outdoorCount === 1 ? 10 : 0;
  const householdPts =
    householdCount >= 2 ? 15 : householdCount === 1 ? 8 : 0;

  return [
    {
      categoryKey: "transport",
      label: hi ? "सतत आवागमन" : "Sustainable Commuting",
      applicable: transportApplicable,
      actionCount: transportCount,
      pointsEarned: transportPts,
      maxPoints: transportApplicable ? 40 : 0,
      note: transportApplicable
        ? hi
          ? "प्रति सत्यापित यात्रा बदलाव 10 अंक (अधिकतम 40)।"
          : "10 pts per logged commute swap (max 40 pts)."
        : hi
          ? "रिमोट / 0 किमी आधार पर दंड से मुक्त।"
          : "Excluded cleanly (0 km / WFH baseline — no penalty).",
    },
    {
      categoryKey: "indoor_ventilation",
      label: hi ? "इनडोर वायु और वेंटिलेशन" : "Indoor & Ventilation Habits",
      applicable: true,
      actionCount: indoorCount,
      pointsEarned: indoorPts,
      maxPoints: 25,
      note: hi
        ? "1/2/3+ पूर्ण कार्यों पर 8/17/25 अंक।"
        : "8 / 17 / 25 pts for 1 / 2 / 3+ logged indoor or ventilation actions.",
    },
    {
      categoryKey: "outdoor_exposure",
      label: hi ? "बाहरी जोखिम प्रबंधन" : "Outdoor Exposure Timing",
      applicable: true,
      actionCount: outdoorCount,
      pointsEarned: outdoorPts,
      maxPoints: 20,
      note: hi
        ? "कम-AQI समय या सुरक्षा अपनाने पर प्रति कार्य 10 अंक (अधिकतम 20)।"
        : "10 pts per logged exposure-timing choice (max 20 pts).",
    },
    {
      categoryKey: "household_community",
      label: hi ? "घरेलू और सामुदायिक पहल" : "Household & Community",
      applicable: true,
      actionCount: householdCount,
      pointsEarned: householdPts,
      maxPoints: 15,
      note: hi
        ? "स्रोत कमी और सामुदायिक कार्यों पर अधिकतम 15 अंक।"
        : "Up to 15 pts for household smoke-reduction or community actions.",
    },
  ];
}

/**
 * Transparent, documented, deterministic Sustainability Progress Score (0–100%).
 * Rewards verified in-app completed actions across applicable categories without
 * penalizing unavailable opportunities or claiming measured ambient pollution reduction.
 */
export function computeSustainabilityProgressScore(params: {
  records: ActivityLogRecord[];
  profile: Pick<FamilyProfile, "primaryCommute" | "dailyCommuteKm">;
  referenceDate?: Date | null;
  locale?: Locale;
}): SustainabilityScoreBreakdown {
  const locale = params.locale ?? "en";
  const hi = locale === "hi";
  const refDate =
    params.referenceDate === undefined ? new Date() : params.referenceDate;
  const windowRecords = filterWindowRecords(params.records, refDate, 30);
  const categories = computeCategoryBreakdown({
    records: windowRecords,
    profile: params.profile,
    locale,
  });

  const applicableMaxPoints = categories.reduce(
    (sum, cat) => (cat.applicable ? sum + cat.maxPoints : sum),
    0
  );
  const earnedPoints = categories.reduce(
    (sum, cat) => (cat.applicable ? sum + cat.pointsEarned : sum),
    0
  );
  const percentage =
    applicableMaxPoints > 0
      ? Math.round((earnedPoints / applicableMaxPoints) * 100)
      : 0;

  const activeDaysInWindow = new Set(windowRecords.map((r) => r.dateKey)).size;

  return {
    percentage,
    earnedPoints,
    applicableMaxPoints,
    formulaDescription: hi
      ? `30-दिन के पूर्ण कार्यों पर आधारित: (${earnedPoints} अर्जित अंक ÷ ${applicableMaxPoints} लागू अधिकतम अंक) × 100 = ${percentage}%`
      : `Transparent 30-day rule: (${earnedPoints} earned pts ÷ ${applicableMaxPoints} applicable max pts) × 100 = ${percentage}%`,
    categories,
    completedActionsCount: windowRecords.length,
    activeDaysInWindow,
    limitationNote: hi
      ? "नोट: यह स्कोर केवल ऐप में दर्ज आपकी पूर्ण गतिविधियों की निरंतरता दर्शाता है — यह मापी गई वायु गुणवत्ता सुधार का प्रमाण नहीं है।"
      : "Disclosure: Score reflects verified in-app completed actions only — completing actions does NOT measure ambient or indoor AQI improvements.",
  };
}

/**
 * Evaluates user-defined optional targets deterministically from actual logged records.
 */
export function evaluateEnvironmentalGoals(params: {
  goals: EnvironmentalGoalsConfig;
  records: ActivityLogRecord[];
  referenceDate?: Date | null;
  locale?: Locale;
}): GoalProgressItem[] {
  const locale = params.locale ?? "en";
  const hi = locale === "hi";
  const refDate =
    params.referenceDate === undefined ? new Date() : params.referenceDate;
  const summary = summarizeActivities(params.records, refDate);
  const weekRecords = filterWindowRecords(params.records, refDate, 7);

  const weeklyCommuteCount = weekRecords.filter((r) =>
    isTransportType(r.activityType)
  ).length;
  const weeklyIndoorCount = weekRecords.filter((r) =>
    isIndoorOrVentType(r.activityType)
  ).length;
  const weeklyActiveDays = new Set(weekRecords.map((r) => r.dateKey)).size;
  const monthlyCo2e = Math.max(0, summary.monthlySavingsKgCo2e);

  const makeGoal = (
    key: GoalProgressItem["key"],
    label: string,
    currentValue: number,
    targetValue: number | null,
    unit: string
  ): GoalProgressItem => {
    const enabled = targetValue !== null && targetValue > 0;
    const roundedCurrent = Math.round(currentValue * 10) / 10;
    const remaining = enabled
      ? Math.max(0, Math.round((targetValue - roundedCurrent) * 10) / 10)
      : 0;
    const percentage = enabled
      ? Math.min(100, Math.round((roundedCurrent / targetValue) * 100))
      : 0;
    return {
      key,
      label,
      enabled,
      currentValue: roundedCurrent,
      targetValue,
      unit,
      remaining,
      percentage,
      completed: enabled && roundedCurrent >= targetValue,
    };
  };

  return [
    makeGoal(
      "weekly_commute",
      hi ? "साप्ताहिक सतत यात्रा लक्ष्य" : "Weekly Sustainable Commute Target",
      weeklyCommuteCount,
      params.goals.weeklyCommuteDaysTarget,
      hi ? "यात्राएं" : "trips"
    ),
    makeGoal(
      "monthly_co2e",
      hi ? "मासिक CO₂e कमी लक्ष्य" : "Monthly Operational CO₂e Target",
      monthlyCo2e,
      params.goals.monthlyCo2eTargetKg,
      "kg CO2e"
    ),
    makeGoal(
      "indoor_actions",
      hi ? "साप्ताहिक इनडोर कार्य लक्ष्य" : "Weekly Indoor Action Target",
      weeklyIndoorCount,
      params.goals.weeklyIndoorActionsTarget,
      hi ? "कार्य" : "actions"
    ),
    makeGoal(
      "habit_consistency",
      hi ? "साप्ताहिक आदत निरंतरता" : "Sustainable Habit Consistency",
      weeklyActiveDays,
      params.goals.habitConsistencyDaysTarget,
      hi ? "सक्रिय दिन" : "days/wk"
    ),
  ];
}

/**
 * Derives verified achievement milestones strictly from real timestamps in logged records.
 */
export function deriveAchievementMilestones(params: {
  records: ActivityLogRecord[];
  goalProgress: GoalProgressItem[];
  referenceDate?: Date | null;
  locale?: Locale;
}): AchievementMilestone[] {
  const hi = params.locale === "hi";
  if (params.records.length === 0) return [];

  const sortedOldest = [...params.records].sort((a, b) =>
    a.completedAtIso.localeCompare(b.completedAtIso)
  );
  const firstRecord = sortedOldest[0];
  const milestones: AchievementMilestone[] = [];

  if (firstRecord) {
    milestones.push({
      id: "ms-first-action",
      title: hi ? "पहला सत्यापित कार्य पूर्ण" : "First Verified Action Logged",
      detail: hi
        ? `पहला पूर्ण रिकॉर्ड दिनांक ${firstRecord.dateKey} को सहेजा गया।`
        : `Initial sustainability entry recorded on ${firstRecord.dateKey}.`,
      achievedDateKey: firstRecord.dateKey,
    });
  }

  const transportRecords = sortedOldest.filter((r) =>
    isTransportType(r.activityType)
  );
  if (transportRecords.length >= 3) {
    const third = transportRecords[2];
    milestones.push({
      id: "ms-3-commutes",
      title: hi ? "3 सतत यात्रा बदलाव पूर्ण" : "3 Sustainable Commute Swaps",
      detail: hi
        ? "आवागमन उत्सर्जन ट्रैकिंग में 3 प्रविष्टियाँ।"
        : "Completed 3 distinct non-duplicate commute shifts.",
      achievedDateKey: third.dateKey,
    });
  }

  const todayKey =
    params.referenceDate === undefined
      ? getLocalDateKey(new Date())
      : params.referenceDate
        ? getLocalDateKey(params.referenceDate)
        : (firstRecord?.dateKey ?? "1970-01-01");
  for (const goal of params.goalProgress) {
    if (goal.completed) {
      milestones.push({
        id: `ms-goal-${goal.key}`,
        title: `${goal.label} ${hi ? "पूर्ण" : "Achieved"}`,
        detail: `${goal.currentValue} / ${goal.targetValue} ${goal.unit}`,
        achievedDateKey: todayKey,
      });
    }
  }

  return milestones;
}

function getPreviousMonthKey(monthKey: string): string {
  const [yStr, mStr] = monthKey.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    return "1970-01";
  }
  const prevM = m === 1 ? 12 : m - 1;
  const prevY = m === 1 ? y - 1 : y;
  return `${prevY}-${String(prevM).padStart(2, "0")}`;
}

/**
 * Generates a transparent Monthly Environmental Report for `monthKey` (`YYYY-MM`).
 * Only compares against the prior calendar month when comparable historical records
 * actually exist (>= 2 verified records in prior month); never fabricates history.
 */
export function generateMonthlyEnvironmentalReport(params: {
  monthKey?: string;
  records: ActivityLogRecord[];
  goals: EnvironmentalGoalsConfig;
  profile: Pick<FamilyProfile, "primaryCommute" | "dailyCommuteKm">;
  annualizedReferenceCo2eKg?: number | null;
  referenceDate?: Date | null;
  locale?: Locale;
}): MonthlyEnvironmentalReport {
  const locale = params.locale ?? "en";
  const hi = locale === "hi";
  const refDate =
    params.referenceDate === undefined ? new Date() : params.referenceDate;
  const monthKey =
    params.monthKey ??
    (refDate
      ? getLocalDateKey(refDate).slice(0, 7)
      : (params.records[0]?.dateKey.slice(0, 7) ?? "pending"));
  const previousMonthKey =
    monthKey === "pending" ? "pending-prior" : getPreviousMonthKey(monthKey);
  const priorLabel =
    previousMonthKey === "pending-prior"
      ? hi
        ? "पिछला माह"
        : "prior month"
      : previousMonthKey;

  const monthRecords = params.records.filter((r) => r.dateKey.startsWith(monthKey));
  const prevRecords = params.records.filter((r) =>
    r.dateKey.startsWith(previousMonthKey)
  );

  const monthSavings =
    Math.round(
      monthRecords.reduce((sum, r) => sum + (r.calculatedSavingsKgCo2e ?? 0), 0) * 100
    ) / 100;
  const prevSavings =
    Math.round(
      prevRecords.reduce((sum, r) => sum + (r.calculatedSavingsKgCo2e ?? 0), 0) * 100
    ) / 100;

  const categoryProgress = computeCategoryBreakdown({
    records: monthRecords,
    profile: params.profile,
    locale,
  });

  const goalProgress = evaluateEnvironmentalGoals({
    goals: params.goals,
    records: params.records,
    referenceDate: refDate,
    locale,
  });

  const comparable = prevRecords.length >= 2;
  const deltaKg = comparable
    ? Math.round((monthSavings - prevSavings) * 100) / 100
    : null;

  const comparisonSummary = comparable
    ? hi
      ? `${priorLabel} (${prevRecords.length} कार्य, ${prevSavings} kg CO2e) से तुलना में बदलाव: ${deltaKg !== null && deltaKg >= 0 ? "+" : ""}${deltaKg} kg CO2e।`
      : `Compared to ${priorLabel} (${prevRecords.length} actions, ${prevSavings} kg CO2e): ${deltaKg !== null && deltaKg >= 0 ? "+" : ""}${deltaKg} kg CO2e logged difference.`
    : hi
      ? `${priorLabel} के लिए पर्याप्त ऐतिहासिक डेटा उपलब्ध नहीं है (तुलना हेतु कम से कम 2 दर्ज कार्य आवश्यक); काल्पनिक पिछला डेटा नहीं बनाया गया।`
      : `Insufficient historical data for ${priorLabel} (at least 2 logged records needed); prior comparison omitted without inventing history.`;

  const [yNum, mNum] = monthKey.split("-").map(Number);
  const monthLabel =
    monthKey === "pending"
      ? hi
        ? "सक्रिय माह"
        : "Current Month"
      : Number.isFinite(yNum) && Number.isFinite(mNum)
        ? new Date(Date.UTC(yNum, (mNum || 1) - 1, 15)).toLocaleDateString(
            hi ? "hi-IN" : "en-US",
            { month: "long", year: "numeric", timeZone: "UTC" }
          )
        : monthKey;

  return {
    monthKey,
    monthLabel,
    completedActionsCount: monthRecords.length,
    transportActionsCount: monthRecords.filter((r) => isTransportType(r.activityType))
      .length,
    quantifiedCo2eSavedKg: monthSavings,
    annualizedReferenceCo2eKg:
      typeof params.annualizedReferenceCo2eKg === "number"
        ? params.annualizedReferenceCo2eKg
        : null,
    categoryProgress,
    goalProgress,
    previousMonthKey,
    comparisonStatus: comparable ? "comparable" : "insufficient_prior_data",
    previousMonthCo2eSavedKg: comparable ? prevSavings : null,
    previousMonthActionsCount: prevRecords.length,
    comparisonSummary,
    dataLimitations: hi
      ? [
          "कार्बन बचत केवल परिचालन टेलपाइप/विद्युत कारकों पर आधारित है, जीवनचक्र उत्सर्जन पर नहीं।",
          "प्रगति व पूर्ण कार्य मापे गए बाहरी या इनडोर AQI में सुधार नहीं दर्शाते।",
          "सभी रिकॉर्ड केवल इस ब्राउज़र के localStorage में संग्रहीत हैं।",
        ]
      : [
          "Quantified carbon figures reflect operational emissions deltas only, not full lifecycle vehicle manufacturing.",
          "Completed actions and goal progress never represent measured reductions in ambient or indoor air pollution.",
          "Historical records exist strictly inside this browser's localStorage and are empty until logged.",
        ],
  };
}
