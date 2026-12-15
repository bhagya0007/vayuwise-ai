"use client";

import { useMemo, useState } from "react";
import {
  Award,
  BarChart2,
  BookmarkPlus,
  Calendar,
  CheckCircle2,
  FileText,
  Info,
  RotateCcw,
  Target,
  Trash2,
} from "lucide-react";
import { useAppPreferences } from "@/components/providers/AppProviders";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  computeSustainabilityProgressScore,
  DEFAULT_ENVIRONMENTAL_GOALS,
  deriveAchievementMilestones,
  evaluateEnvironmentalGoals,
  generateMonthlyEnvironmentalReport,
} from "@/lib/impact/progress-engine";
import { cn } from "@/lib/utils";
import type {
  CommuteDistanceBasis,
  CommuteMode,
  EnvironmentalGoalsConfig,
  TransportComparisonResult,
} from "@/types/domain";

interface ProgressAndReportPanelProps {
  comparison: TransportComparisonResult | null;
  distanceKm: number;
  distanceBasis: CommuteDistanceBasis;
  baselineMode: Exclude<CommuteMode, "walk_cycle">;
  alternativeMode: Exclude<CommuteMode, "walk_cycle">;
  baseDaysPerWeek: number;
  altDaysPerWeek: number;
  workingWeeks: number;
  baselineOccupancy: number;
  alternativeOccupancy: number;
}

/**
 * Compact, deterministic Phase 4.3 companion to ImpactView rendering:
 * - Transport assumption disclosure & comparison history
 * - Transparent Sustainability Progress Score
 * - Optional consent-gated Environmental Goals & Achievement History
 * - Monthly Environmental Report with honest prior-month gating
 */
export function ProgressAndReportPanel({
  comparison,
  distanceKm,
  distanceBasis,
  baselineMode,
  alternativeMode,
  baseDaysPerWeek,
  altDaysPerWeek,
  workingWeeks,
  baselineOccupancy,
  alternativeOccupancy,
}: ProgressAndReportPanelProps) {
  const {
    activities,
    activitySummary,
    clientNow,
    comparisonHistory,
    saveComparisonHistoryRecord,
    clearComparisonHistory,
    goals,
    saveGoals,
    resetGoals,
    profile,
    locale,
    phase04Dict,
    addToast,
  } = useAppPreferences();

  const hi = locale === "hi";
  const goalsFingerprint = JSON.stringify(goals);
  const [goalOverride, setGoalOverride] = useState<{
    fingerprint: string;
    values: EnvironmentalGoalsConfig;
  } | null>(null);
  const [goalError, setGoalError] = useState<string | null>(null);

  const goalDraft: EnvironmentalGoalsConfig =
    goalOverride && goalOverride.fingerprint === goalsFingerprint
      ? goalOverride.values
      : goals;

  const updateGoalDraft = (
    patch: Partial<EnvironmentalGoalsConfig>
  ) => {
    setGoalOverride((curr) => {
      const base =
        curr && curr.fingerprint === goalsFingerprint ? curr.values : goals;
      return { fingerprint: goalsFingerprint, values: { ...base, ...patch } };
    });
  };

  const scoreBreakdown = useMemo(
    () =>
      computeSustainabilityProgressScore({
        records: activities,
        profile,
        referenceDate: clientNow,
        locale,
      }),
    [activities, profile, clientNow, locale]
  );

  const goalProgress = useMemo(
    () =>
      evaluateEnvironmentalGoals({
        goals,
        records: activities,
        referenceDate: clientNow,
        locale,
      }),
    [goals, activities, clientNow, locale]
  );

  const milestones = useMemo(
    () =>
      deriveAchievementMilestones({
        records: activities,
        goalProgress,
        referenceDate: clientNow,
        locale,
      }),
    [activities, goalProgress, clientNow, locale]
  );

  const monthlyReport = useMemo(
    () =>
      generateMonthlyEnvironmentalReport({
        records: activities,
        goals,
        profile,
        annualizedReferenceCo2eKg: comparison?.avoidedAnnualKgCo2e ?? null,
        referenceDate: clientNow,
        locale,
      }),
    [activities, goals, profile, comparison, clientNow, locale]
  );

  const handleSaveComparison = () => {
    if (!comparison) return;
    saveComparisonHistoryRecord({
      baselineMode,
      alternativeMode,
      distanceKm,
      distanceBasis,
      effectiveRoundTripKm: distanceKm,
      baseDaysPerWeek,
      altDaysPerWeek,
      workingWeeksPerYear: workingWeeks,
      baselineOccupancy,
      alternativeOccupancy,
      avoidedDailyKgCo2e: comparison.avoidedDailyKgCo2e,
      avoidedWeeklyKgCo2e: comparison.avoidedWeeklyKgCo2e,
      avoidedMonthlyKgCo2e: comparison.avoidedMonthlyKgCo2e,
      avoidedAnnualKgCo2e: comparison.avoidedAnnualKgCo2e,
      registryVersion: comparison.registryVersion,
    });
    addToast(
      hi
        ? "तुलना इतिहास में सहेजी गई।"
        : "Transport comparison saved to local history."
    );
  };

  const handleSaveGoals = (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalDraft.goalsConsentAccepted) {
      setGoalError(
        hi
          ? "पर्यावरणीय लक्ष्य स्थानीय रूप से सहेजने के लिए कृपया सहमति बॉक्स चुनें।"
          : "Please tick explicit browser storage consent before saving goals."
      );
      return;
    }
    const ok = saveGoals(goalDraft);
    if (!ok) {
      setGoalError(
        hi
          ? "कृपया वैध लक्ष्य मान और सहमति जांचें।"
          : "Please enter valid positive goal targets and confirm consent."
      );
      return;
    }
    setGoalError(null);
    addToast(
      hi ? "पर्यावरणीय लक्ष्य सहेजे गए।" : "Environmental goals saved locally."
    );
  };

  const handleResetGoals = () => {
    resetGoals();
    setGoalOverride({
      fingerprint: JSON.stringify(DEFAULT_ENVIRONMENTAL_GOALS),
      values: DEFAULT_ENVIRONMENTAL_GOALS,
    });
    setGoalError(null);
    addToast(hi ? "लक्ष्य रीसेट किए गए।" : "Environmental goals reset.", "info");
  };

  return (
    <div id="progress" className="space-y-5">
      {/* Assumption Disclosure & Saved Transport Comparison History */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <BarChart2 className="size-4 text-primary" aria-hidden="true" />
                <span>
                  {hi
                    ? "व्यक्तिगत कार्बन बचत सारांश और तुलना इतिहास"
                    : "Personal Carbon Savings & Comparison History"}
                </span>
              </CardTitle>
              <CardDescription className="text-xs">
                {hi
                  ? "सत्यापित दर्ज बचत बनाम वार्षिक तुलना प्रक्षेपण — सभी मानकों के स्पष्ट प्रकटीकरण सहित।"
                  : "Achieved logged CO₂e savings vs annualized commute projections with full input disclosure."}
              </CardDescription>
            </div>
            {comparison ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSaveComparison}
                className="w-fit gap-1.5 text-xs"
              >
                <BookmarkPlus className="size-3.5" aria-hidden="true" />
                <span>
                  {hi ? "तुलना इतिहास में जोड़ें" : "Record Scenario in History"}
                </span>
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          {/* Active calculation assumptions */}
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-border/70 bg-muted/25 p-3">
            <Badge variant="secondary" className="text-[11px] font-normal">
              {hi ? "दूरी:" : "Distance:"} {distanceKm} km/day
            </Badge>
            <Badge variant="secondary" className="text-[11px] font-normal">
              {hi ? "दूरी आधार:" : "Basis:"}{" "}
              {phase04Dict.commuteDistanceBases[distanceBasis]}
            </Badge>
            <Badge variant="secondary" className="text-[11px] font-normal">
              {hi ? "मोड:" : "Modes:"}{" "}
              {phase04Dict.commuteModes[baselineMode]} →{" "}
              {phase04Dict.commuteModes[alternativeMode]}
            </Badge>
            <Badge variant="secondary" className="text-[11px] font-normal">
              {hi ? "यात्री:" : "Occupancy:"} {baselineOccupancy} / {alternativeOccupancy}
            </Badge>
            <Badge variant="secondary" className="text-[11px] font-normal">
              {hi ? "आवृत्ति:" : "Frequency:"} {baseDaysPerWeek}→{altDaysPerWeek}d/wk ·{" "}
              {workingWeeks} {hi ? "सप्ताह/वर्ष" : "wks/yr"}
            </Badge>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-border bg-background/60 p-3">
              <p className="text-[11px] text-muted-foreground">
                {hi ? "दर्ज दैनिक बचत" : "Logged Daily CO₂e"}
              </p>
              <p className="mt-1 text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                {activitySummary.dailySavingsKgCo2e.toFixed(2)} kg
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background/60 p-3">
              <p className="text-[11px] text-muted-foreground">
                {hi ? "दर्ज साप्ताहिक बचत" : "Logged Weekly CO₂e"}
              </p>
              <p className="mt-1 text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                {activitySummary.weeklySavingsKgCo2e.toFixed(2)} kg
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background/60 p-3">
              <p className="text-[11px] text-muted-foreground">
                {hi ? "दर्ज मासिक बचत" : "Logged Monthly CO₂e"}
              </p>
              <p className="mt-1 text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                {activitySummary.monthlySavingsKgCo2e.toFixed(2)} kg
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background/60 p-3">
              <p className="text-[11px] text-muted-foreground">
                {hi ? "वार्षिक परिदृश्य प्रक्षेपण" : "Annualized Projection"}
              </p>
              <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                {comparison ? comparison.avoidedAnnualKgCo2e.toFixed(1) : "0.0"} kg
              </p>
            </div>
          </div>

          {comparisonHistory.length > 0 ? (
            <div className="space-y-2 rounded-xl border border-border/80 bg-muted/15 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-foreground">
                  {hi ? "सहेजा गया तुलना इतिहास" : "Saved Transport Comparison History"} (
                  {comparisonHistory.length})
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearComparisonHistory}
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                >
                  <Trash2 className="size-3" aria-hidden="true" />
                  <span>{hi ? "इतिहास साफ़ करें" : "Clear Saved"}</span>
                </Button>
              </div>
              <ul className="space-y-1.5">
                {comparisonHistory.slice(0, 5).map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/70 px-3 py-2"
                  >
                    <span>
                      {phase04Dict.commuteModes[item.baselineMode]} →{" "}
                      {phase04Dict.commuteModes[item.alternativeMode]} · {item.distanceKm}{" "}
                      km/day ({item.distanceBasis})
                    </span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                      {item.avoidedAnnualKgCo2e >= 0 ? "-" : "+"}
                      {Math.abs(item.avoidedAnnualKgCo2e).toFixed(1)} kg CO₂e/yr
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Transparent Sustainability Progress Score + Optional Goals */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Award className="size-4 text-primary" aria-hidden="true" />
                <span>
                  {hi
                    ? "स्थिरता प्रगति स्कोर (नियतात्मक)"
                    : "Sustainability Progress Score"}
                </span>
              </CardTitle>
              <Badge
                variant="outline"
                className="border-primary/40 bg-primary/10 px-2.5 py-0.5 text-sm font-bold text-primary"
              >
                {scoreBreakdown.percentage}%
              </Badge>
            </div>
            <CardDescription className="text-xs">
              {scoreBreakdown.formulaDescription}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="space-y-2.5">
              {scoreBreakdown.categories.map((cat) => {
                const pct =
                  cat.applicable && cat.maxPoints > 0
                    ? Math.round((cat.pointsEarned / cat.maxPoints) * 100)
                    : 100;
                return (
                  <div key={cat.categoryKey} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">
                        {cat.label}
                      </span>
                      <span className="text-muted-foreground">
                        {cat.applicable
                          ? `${cat.pointsEarned}/${cat.maxPoints} pts (${cat.actionCount})`
                          : hi
                            ? "दंड-मुक्त (लागू नहीं)"
                            : "Excluded (N/A)"}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={cat.label}
                      aria-valuenow={cat.applicable ? pct : 0}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="h-2 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className={cn(
                          "h-full rounded-full transition-all",
                          cat.applicable ? "bg-primary" : "bg-muted-foreground/30"
                        )}
                        style={{ width: `${cat.applicable ? pct : 0}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-muted-foreground">{cat.note}</p>
                  </div>
                );
              })}
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-border/70 bg-muted/25 p-2.5 text-[11px] text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <p>{scoreBreakdown.limitationNote}</p>
            </div>
          </CardContent>
        </Card>

        {/* Goals & Achievement History */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Target className="size-4 text-primary" aria-hidden="true" />
              <span>
                {hi
                  ? "पर्यावरणीय लक्ष्य और उपलब्धियां"
                  : "Environmental Goals & Achievements"}
              </span>
            </CardTitle>
            <CardDescription className="text-xs">
              {hi
                ? "वैकल्पिक और समायोज्य लक्ष्य केवल आपकी स्पष्ट सहमति पर सहेजे जाते हैं।"
                : "Optional, adjustable targets persisted locally only with explicit consent."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="space-y-2.5">
              {goalProgress.map((item) => (
                <div key={item.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {item.label}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="tabular-nums text-muted-foreground">
                        {item.currentValue}/{item.targetValue ?? "—"} {item.unit}
                      </span>
                      {item.completed ? (
                        <Badge
                          variant="outline"
                          className="border-emerald-600/35 bg-emerald-500/10 px-1.5 py-0 text-[10px] text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200"
                        >
                          <CheckCircle2 className="mr-1 size-3" aria-hidden="true" />
                          {hi ? "पूर्ण" : "Met"}
                        </Badge>
                      ) : item.enabled ? (
                        <span className="text-[11px] text-muted-foreground">
                          ({item.remaining} {hi ? "शेष" : "left"})
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={item.label}
                    aria-valuenow={item.percentage}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-2 w-full overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className="h-full rounded-full bg-emerald-600 dark:bg-emerald-400"
                      style={{ width: `${item.percentage}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleSaveGoals}
              className="space-y-3 rounded-xl border border-border/80 bg-muted/20 p-3"
            >
              {goalError ? (
                <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300">
                  {goalError}
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="goal-commute-days" className="text-[11px]">
                    {hi ? "साप्ताहिक यात्रा लक्ष्य" : "Commute Trips / Wk"}
                  </Label>
                  <Input
                    id="goal-commute-days"
                    type="number"
                    min={1}
                    max={7}
                    value={goalDraft.weeklyCommuteDaysTarget ?? 3}
                    onChange={(e) =>
                      updateGoalDraft({
                        weeklyCommuteDaysTarget: Math.min(7, Math.max(1, Number(e.target.value) || 1)),
                      })
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="goal-monthly-co2" className="text-[11px]">
                    {hi ? "मासिक CO₂e (kg)" : "Monthly CO₂e (kg)"}
                  </Label>
                  <Input
                    id="goal-monthly-co2"
                    type="number"
                    min={1}
                    max={2000}
                    value={goalDraft.monthlyCo2eTargetKg ?? 25}
                    onChange={(e) =>
                      updateGoalDraft({
                        monthlyCo2eTargetKg: Math.min(2000, Math.max(1, Number(e.target.value) || 1)),
                      })
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="goal-indoor-actions" className="text-[11px]">
                    {hi ? "साप्ताहिक इनडोर कार्य" : "Indoor Actions / Wk"}
                  </Label>
                  <Input
                    id="goal-indoor-actions"
                    type="number"
                    min={1}
                    max={30}
                    value={goalDraft.weeklyIndoorActionsTarget ?? 3}
                    onChange={(e) =>
                      updateGoalDraft({
                        weeklyIndoorActionsTarget: Math.min(30, Math.max(1, Number(e.target.value) || 1)),
                      })
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="goal-consistency-days" className="text-[11px]">
                    {hi ? "सप्ताह में सक्रिय दिन" : "Active Days / Wk"}
                  </Label>
                  <Input
                    id="goal-consistency-days"
                    type="number"
                    min={1}
                    max={7}
                    value={goalDraft.habitConsistencyDaysTarget ?? 4}
                    onChange={(e) =>
                      updateGoalDraft({
                        habitConsistencyDaysTarget: Math.min(7, Math.max(1, Number(e.target.value) || 1)),
                      })
                    }
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <label
                htmlFor="goals-storage-consent"
                className="flex cursor-pointer items-start gap-2 text-[11px] font-medium text-foreground"
              >
                <input
                  id="goals-storage-consent"
                  type="checkbox"
                  checked={Boolean(goalDraft.goalsConsentAccepted)}
                  onChange={(e) => {
                    updateGoalDraft({ goalsConsentAccepted: e.target.checked });
                    if (e.target.checked) setGoalError(null);
                  }}
                  className="mt-0.5 size-4 rounded border-input accent-primary"
                />
                <span>
                  {hi
                    ? "मैं इस ब्राउज़र में अपने पर्यावरणीय लक्ष्य स्थानीय रूप से सहेजने की स्पष्ट सहमति देता/देती हूँ।"
                    : "I explicitly consent to storing my environmental goals locally in this browser."}
                </span>
              </label>

              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" className="h-8 text-xs">
                  {hi ? "पर्यावरणीय लक्ष्य सहेजें" : "Store Environmental Goals"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleResetGoals}
                  className="h-8 gap-1 text-xs"
                >
                  <RotateCcw className="size-3" aria-hidden="true" />
                  <span>{hi ? "लक्ष्य रीसेट" : "Reset Goals"}</span>
                </Button>
              </div>
            </form>

            {milestones.length > 0 ? (
              <div className="space-y-1.5">
                <p className="font-semibold text-foreground">
                  {hi ? "सत्यापित उपलब्धियां" : "Verified Achievement History"}
                </p>
                <ul className="space-y-1 text-[11px] text-muted-foreground">
                  {milestones.map((ms) => (
                    <li
                      key={ms.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-2.5 py-1.5"
                    >
                      <span>
                        <strong className="text-foreground">{ms.title}:</strong> {ms.detail}
                      </span>
                      <span className="shrink-0">{ms.achievedDateKey}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {hi
                  ? "कोई भी उपलब्धि काल्पनिक नहीं है — पहली गतिविधि दर्ज करते ही यहाँ इतिहास दिखेगा।"
                  : "No milestones yet — achievements appear here strictly from real logged actions."}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Monthly Environmental Report */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="size-4 text-primary" aria-hidden="true" />
                <span>
                  {hi ? "मासिक पर्यावरणीय रिपोर्ट" : "Monthly Environmental Report"} ·{" "}
                  {monthlyReport.monthLabel}
                </span>
              </CardTitle>
              <CardDescription className="text-xs">
                {hi
                  ? "केवल तुलनीय पिछला डेटा उपलब्ध होने पर ही तुलनात्मक सारांश दिखाया जाता है।"
                  : "Summarizes logged monthly progress cleanly without inventing missing historical records."}
              </CardDescription>
            </div>
            <Badge variant="outline" className="gap-1 text-xs">
              <Calendar className="size-3" aria-hidden="true" />
              <span>{monthlyReport.monthKey}</span>
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border/80 bg-muted/20 p-3">
              <p className="text-[11px] text-muted-foreground">
                {hi ? "माह में दर्ज CO₂e बचत" : "Monthly Logged CO₂e Savings"}
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                {monthlyReport.quantifiedCo2eSavedKg.toFixed(2)} kg CO₂e
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-muted/20 p-3">
              <p className="text-[11px] text-muted-foreground">
                {hi ? "पूर्ण की गई कुल गतिविधियाँ" : "Completed Actions This Month"}
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                {monthlyReport.completedActionsCount} ({monthlyReport.transportActionsCount}{" "}
                {hi ? "यात्रा" : "transport"})
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-muted/20 p-3">
              <p className="text-[11px] text-muted-foreground">
                {hi ? "पिछले माह से तुलना" : "Prior Month Comparison"} (
                {monthlyReport.previousMonthKey})
              </p>
              <p className="mt-1 font-medium text-foreground">
                {monthlyReport.comparisonStatus === "comparable"
                  ? `${monthlyReport.previousMonthCo2eSavedKg?.toFixed(2)} kg (${monthlyReport.previousMonthActionsCount} actions)`
                  : hi
                    ? "अपर्याप्त ऐतिहासिक डेटा"
                    : "Insufficient historical data"}
              </p>
            </div>
          </div>

          <p className="rounded-lg border border-border/70 bg-muted/25 p-2.5 text-muted-foreground">
            {monthlyReport.comparisonSummary}
          </p>

          <ul className="space-y-1 text-[11px] text-muted-foreground">
            {monthlyReport.dataLimitations.map((lim) => (
              <li key={lim}>• {lim}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
