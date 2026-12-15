"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  CheckCircle2,
  Clock,
  EyeOff,
  History,
  Info,
  Leaf,
  Route,
  ShieldAlert,
  Sparkles,
  Sun,
  Timer,
  Wind,
  X,
} from "lucide-react";
import {
  AiErrorRecoveryCard,
  AiProvenanceBadge,
  WhyRecommendationToggle,
} from "@/components/ai/AiTransparencyWidgets";
import { useAppPreferences } from "@/components/providers/AppProviders";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  postAiEndpoint,
  toAiLocationPayload,
  type AiModuleErrorState,
} from "@/lib/ai/client";
import type {
  AiChatResponse,
  ToolExecutionRecord,
} from "@/lib/ai/schemas";
import { evaluateProactiveRecommendations } from "@/lib/personalization/proactive-engine";
import { toGeminiSharedProfile } from "@/lib/personalization/profile-storage";
import { cn } from "@/lib/utils";
import type {
  AirQualityForecast,
  GeoLocation,
  Locale,
  ProactiveRecommendation,
  ProactiveRecommendationCategory,
} from "@/types/domain";

interface ProactiveIntelligenceSectionProps {
  selectedLocation: GeoLocation;
  forecast: AirQualityForecast | null;
  workplaceForecast?: AirQualityForecast | null;
  loading: boolean;
  apiError: string | null;
}

function getCategoryStyle(category: ProactiveRecommendationCategory): {
  Icon: typeof ShieldAlert;
} {
  switch (category) {
    case "outdoor_pollution":
      return { Icon: Sun };
    case "smart_ventilation":
      return { Icon: Wind };
    case "personalized_commute":
      return { Icon: Route };
    case "indoor_action":
      return { Icon: ShieldAlert };
    case "sustainability_goal":
      return { Icon: Leaf };
    case "forecast_change":
      return { Icon: BellRing };
  }
}

function getPriorityBadgeClasses(priority: "high" | "medium" | "low"): string {
  switch (priority) {
    case "high":
      return "border-red-600/35 bg-red-500/10 font-semibold text-red-900 dark:border-red-400/40 dark:bg-red-500/15 dark:text-red-200";
    case "medium":
      return "border-amber-600/35 bg-amber-500/10 font-medium text-amber-900 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200";
    case "low":
      return "border-emerald-600/35 bg-emerald-500/10 font-medium text-emerald-900 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200";
  }
}

function RecommendationEvidenceDisclosure({
  rec,
  viewLabel,
  locale,
}: {
  rec: ProactiveRecommendation;
  viewLabel: string;
  locale: Locale;
}) {
  const hi = locale === "hi";
  return (
    <details className="rounded-lg border border-border/70 bg-muted/25 px-3 py-2 text-xs">
      <summary className="cursor-pointer select-none font-medium text-primary hover:underline">
        {viewLabel}
      </summary>
      <dl className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-muted-foreground">
        <div>
          <dt className="font-semibold text-foreground">
            {hi ? "प्राथमिकता गणना:" : "Transparent Priority Ranking:"}
          </dt>
          <dd>{rec.rankingBreakdown.formulaNote}</dd>
        </div>
        <div>
          <dt className="font-semibold text-foreground">
            {hi ? "सहायक साक्ष्य:" : "Supporting Evidence:"}
          </dt>
          <dd>{rec.supportingEvidence}</dd>
        </div>
        <div>
          <dt className="font-semibold text-foreground">
            {hi ? "अपेक्षित लाभ:" : "Expected Qualitative Benefit:"}
          </dt>
          <dd>{rec.expectedQualitativeBenefit}</dd>
        </div>
        <div>
          <dt className="font-semibold text-foreground">
            {hi ? "डेटा स्रोत और समय:" : "Data Source & Timestamp:"}
          </dt>
          <dd>
            {rec.dataSource} · {rec.observationOrForecastTimestamp}
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-foreground">
            {hi ? "सीमाएँ:" : "Limitations:"}
          </dt>
          <dd>{rec.limitations}</dd>
        </div>
        <div>
          <dt className="font-semibold text-foreground">
            {hi ? "समाप्ति / पुनः मूल्यांकन:" : "Expiry / Reevaluation:"}
          </dt>
          <dd>{rec.expiryCondition}</dd>
        </div>
      </dl>
    </details>
  );
}

/**
 * Proactive Environmental Intelligence module inside DashboardView.
 * Deterministically evaluates all 9 contextual signals, deduplicates across
 * activity tracker + lifecycle state, and invokes the existing `/api/ai/chat`
 * agent only when explicitly requested by the user.
 */
export function ProactiveIntelligenceSection({
  selectedLocation,
  forecast,
  workplaceForecast,
  loading,
  apiError,
}: ProactiveIntelligenceSectionProps) {
  const {
    profile,
    hasSavedProfile,
    activities,
    goals,
    storedIndoorSources,
    proactiveState,
    clientNow,
    locale,
    phase04Dict,
    markProactiveViewed,
    completeProactiveRecommendation,
    dismissProactiveRecommendation,
    snoozeProactiveRecommendation,
    recordProactiveBaseline,
    addToast,
  } = useAppPreferences();

  const dict = phase04Dict.proactive;
  const hi = locale === "hi";

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<AiModuleErrorState<AiChatResponse> | null>(
    null
  );
  const [aiExplanation, setAiExplanation] = useState<{
    data: AiChatResponse;
    aiGenerated: boolean;
    provenanceMode?: "gemini" | "gemini_safety_adjusted" | "rule_based_fallback";
    modelUsed?: string;
    toolsUsed?: ToolExecutionRecord[];
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, [selectedLocation.id]);

  const bundle = useMemo(
    () =>
      evaluateProactiveRecommendations({
        profile,
        hasSavedProfile,
        forecast,
        workplaceForecast,
        activities,
        goals,
        selectedIndoorSources: storedIndoorSources,
        proactiveState,
        locale,
        referenceDate: clientNow,
      }),
    [
      profile,
      hasSavedProfile,
      forecast,
      workplaceForecast,
      activities,
      goals,
      storedIndoorSources,
      proactiveState,
      locale,
      clientNow,
    ]
  );

  // Persist initial location baseline & viewed recommendation fingerprints without render loops
  useEffect(() => {
    if (!bundle.ready) return;
    if (bundle.nextBaselineSnapshot) {
      recordProactiveBaseline(bundle.nextBaselineSnapshot);
    }
    const newItems = bundle.allActiveRecommendations.filter(
      (r) => r.status === "new"
    );
    if (newItems.length > 0) {
      markProactiveViewed(newItems);
    }
  }, [
    bundle.ready,
    bundle.nextBaselineSnapshot,
    bundle.allActiveRecommendations,
    recordProactiveBaseline,
    markProactiveViewed,
  ]);

  if (loading && !forecast) {
    return (
      <section aria-label={dict.sectionTitle}>
        <Card className="border-primary/20">
          <CardHeader className="pb-3">
            <Skeleton className="h-5 w-60" />
            <Skeleton className="h-4 w-72" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-28 w-full rounded-xl" />
          </CardContent>
        </Card>
      </section>
    );
  }

  if (!bundle.ready) {
    return null;
  }

  const {
    topRecommendation,
    additionalRecommendations,
    allActiveRecommendations,
    historyItems,
    contextSummary,
    nextBaselineSnapshot,
  } = bundle;

  const handleComplete = (rec: ProactiveRecommendation) => {
    const res = completeProactiveRecommendation(rec, nextBaselineSnapshot);
    addToast(
      res.addedActivity
        ? hi
          ? "अनुशंसा पूर्ण चिह्नित व गतिविधि ट्रैकर में दर्ज हुई।"
          : "Marked completed and logged to your Activity Tracker."
        : hi
          ? "अनुशंसा पूर्ण चिह्नित की गई।"
          : "Recommendation marked completed."
    );
  };

  const handleDismiss = (rec: ProactiveRecommendation) => {
    dismissProactiveRecommendation(rec, nextBaselineSnapshot);
    addToast(
      hi
        ? "हटाया गया (साक्ष्य बदलने या 24 घंटे बाद तक छिपा रहेगा)।"
        : "Recommendation dismissed cleanly.",
      "info"
    );
  };

  const handleSnooze = (rec: ProactiveRecommendation) => {
    snoozeProactiveRecommendation(rec, 4);
    addToast(
      hi
        ? "4 घंटे के लिए स्नूज़ किया गया।"
        : "Recommendation snoozed for 4 hours.",
      "info"
    );
  };

  const handleExplainWithGemini = async () => {
    if (aiLoading) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAiLoading(true);
    setAiError(null);

    const sharedProfile = toGeminiSharedProfile(profile);
    const consentGranted = Boolean(sharedProfile?.aiProfileSharingConsentAccepted);

    const question =
      consentGranted && topRecommendation
        ? hi
          ? `कृपया समझाएं कि मेरे शहर (${contextSummary.locationName}) के लिए यह प्रमुख सुझाव "${topRecommendation.title}" क्यों सक्रिय हुआ और व्यावहारिक विकल्प क्या हैं?`
          : `Explain why these proactive recommendations ("${topRecommendation.title}") triggered for ${contextSummary.locationName} right now and suggest practical alternatives.`
        : hi
          ? `${contextSummary.locationName} की वर्तमान वायु गुणवत्ता और व्यावहारिक सुरक्षा विकल्प संक्षेप में समझाएं।`
          : `Summarize current environmental conditions in ${contextSummary.locationName} and practical exposure protection steps.`;

    const res = await postAiEndpoint<AiChatResponse>({
      endpoint: "/api/ai/chat",
      fallbackErrorMessage: hi
        ? "Vayu AI व्याख्या वर्तमान में उपलब्ध नहीं है।"
        : "Unable to load Vayu AI explanation.",
      networkErrorMessage: hi
        ? "नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।"
        : "Network error contacting Vayu AI.",
      signal: controller.signal,
      body: {
        message: question,
        history: [],
        locale,
        location: toAiLocationPayload(selectedLocation),
        ...(consentGranted && sharedProfile
          ? {
              profile: sharedProfile,
              proactiveDigest: {
                topTriggers: allActiveRecommendations.slice(0, 4).map((item) => ({
                  id: item.id,
                  category: item.category,
                  priority: item.priority,
                  priorityScore: item.priorityScore,
                  title: item.title,
                  whyRelevantNow: item.whyRelevantNow,
                  supportingEvidence: item.supportingEvidence,
                  dataSource: item.dataSource,
                  observationOrForecastTimestamp:
                    item.observationOrForecastTimestamp,
                })),
                completedCount: contextSummary.completedCount,
                goalProgressNote: `Sustainability score ${contextSummary.scorePercentage}%`,
              },
            }
          : {}),
      },
    });

    setAiLoading(false);
    if (res.aborted) return;

    if (!res.ok || !res.payload) {
      if (res.error) setAiError(res.error);
      return;
    }

    setAiExplanation({
      data: res.payload.data,
      aiGenerated: res.payload.aiGenerated,
      provenanceMode: res.payload.provenanceMode,
      modelUsed: res.payload.modelUsed,
      toolsUsed: res.payload.toolsUsed,
    });
  };

  const applyFallbackExplanation = () => {
    if (!aiError?.fallback) return;
    setAiExplanation({
      data: aiError.fallback,
      aiGenerated: false,
      provenanceMode: "rule_based_fallback",
      toolsUsed: aiError.toolsUsed,
    });
    setAiError(null);
  };

  return (
    <section
      aria-labelledby="proactive-intel-heading"
      className="space-y-3"
    >
      <Card className="border-primary/30 bg-card/95 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <BellRing className="size-4 text-primary" aria-hidden="true" />
                <CardTitle
                  id="proactive-intel-heading"
                  className="text-base sm:text-lg"
                >
                  {dict.sectionTitle}
                </CardTitle>
                <Badge variant="outline" className="text-[11px] font-medium">
                  {contextSummary.activeCount}{" "}
                  {hi ? "सक्रिय" : "Active"} · {contextSummary.completedCount}{" "}
                  {hi ? "पूर्ण" : "Completed"}
                </Badge>
                {contextSummary.materialShiftDetected ? (
                  <Badge
                    variant="outline"
                    className="border-amber-600/40 bg-amber-500/12 text-[11px] text-amber-900 dark:border-amber-400/40 dark:text-amber-200"
                  >
                    {hi ? "पूर्वानुमान बदलाव" : "Forecast Shift"}
                  </Badge>
                ) : null}
              </div>
              <CardDescription className="text-xs">
                {dict.sectionSubtitle}
              </CardDescription>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleExplainWithGemini()}
              disabled={aiLoading}
              className="h-8 w-fit shrink-0 gap-1.5 text-xs"
            >
              <Sparkles
                className={cn("size-3.5", aiLoading ? "animate-pulse" : "")}
                aria-hidden="true"
              />
              <span>
                {aiLoading ? dict.explainingWithAi : dict.explainWithAi}
              </span>
            </Button>
          </div>

          {/* Context Summary Strip */}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border/70 bg-muted/25 px-3 py-2 text-[11px] text-muted-foreground">
            <span className="font-medium text-foreground">
              {contextSummary.locationName}:{" "}
              {contextSummary.usAqi !== null
                ? `${contextSummary.aqiStandardLabel} ${contextSummary.usAqi} (${contextSummary.severityLabel})`
                : contextSummary.severityLabel}
            </span>
            <span>· {contextSummary.freshnessNote}</span>
            {contextSummary.peak24hUsAqi !== null ? (
              <span>
                · 24h {hi ? "शिखर" : "Peak"} ~{contextSummary.peak24hUsAqi} (
                {contextSummary.trend24h})
              </span>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {contextSummary.isForecastStale || (apiError && !forecast) ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200"
            >
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
                aria-hidden="true"
              />
              <p>{contextSummary.freshnessNote}</p>
            </div>
          ) : null}

          {/* Top Most Relevant Recommendation */}
          {topRecommendation ? (
            <article
              aria-label={dict.topPickLabel}
              className="space-y-3 rounded-2xl border border-primary/35 bg-primary/5 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="text-[10px]">{dict.topPickLabel}</Badge>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                    {(() => {
                      const { Icon } = getCategoryStyle(
                        topRecommendation.category
                      );
                      return <Icon className="size-3.5" aria-hidden="true" />;
                    })()}
                    {dict.categories[topRecommendation.category]}
                  </span>
                </div>
                <Badge
                  variant="outline"
                  className={cn(
                    "px-2 py-0.5 text-[10px]",
                    getPriorityBadgeClasses(topRecommendation.priority)
                  )}
                >
                  {topRecommendation.priority.toUpperCase()} ·{" "}
                  {topRecommendation.priorityScore}/100
                </Badge>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-foreground sm:text-base">
                  {topRecommendation.title}
                </h3>
                <p className="text-xs leading-relaxed text-foreground/90 sm:text-sm">
                  {topRecommendation.practicalAction}
                </p>
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {hi ? "अभी क्यों उपयुक्त:" : "Why now:"}
                  </span>{" "}
                  {topRecommendation.whyRelevantNow}
                </p>
              </div>

              <RecommendationEvidenceDisclosure
                rec={topRecommendation}
                viewLabel={dict.viewEvidence}
                locale={locale}
              />

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleComplete(topRecommendation)}
                  className="h-8 gap-1 text-xs"
                >
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  <span>{dict.markCompleted}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleSnooze(topRecommendation)}
                  className="h-8 gap-1 text-xs"
                >
                  <Timer className="size-3.5" aria-hidden="true" />
                  <span>{dict.snooze}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleDismiss(topRecommendation)}
                  className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <EyeOff className="size-3.5" aria-hidden="true" />
                  <span>{dict.dismiss}</span>
                </Button>
                {topRecommendation.actionRoute ? (
                  <Link
                    href={topRecommendation.actionRoute}
                    className={cn(
                      buttonVariants({ variant: "link", size: "sm" }),
                      "ml-auto h-8 gap-1 px-2 text-xs"
                    )}
                  >
                    <span>{hi ? "मॉड्यूल खोलें" : "Open tool"}</span>
                    <ArrowRight className="size-3" aria-hidden="true" />
                  </Link>
                ) : null}
              </div>
            </article>
          ) : (
            <div className="rounded-xl border border-border/80 bg-muted/20 p-4 text-xs">
              <p className="font-semibold text-foreground">
                {dict.noPendingTitle}
              </p>
              <p className="mt-1 text-muted-foreground">{dict.noPendingDesc}</p>
            </div>
          )}

          {/* Additional Recommended Actions Timeline */}
          {additionalRecommendations.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {dict.additionalHeading} ({additionalRecommendations.length})
              </p>
              <div
                className={cn(
                  "grid grid-cols-1 gap-2.5",
                  additionalRecommendations.length === 3
                    ? "lg:grid-cols-3"
                    : additionalRecommendations.length >= 2
                      ? "md:grid-cols-2"
                      : ""
                )}
              >
                {additionalRecommendations.map((rec) => {
                  const { Icon } = getCategoryStyle(rec.category);
                  return (
                    <article
                      key={rec.id}
                      className="flex flex-col justify-between gap-2.5 rounded-xl border border-border/80 bg-background/70 p-3.5"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                            <Icon className="size-3.5" aria-hidden="true" />
                            {dict.categories[rec.category]}
                          </span>
                          <Badge
                            variant="outline"
                            className={cn(
                              "px-1.5 py-0 text-[10px]",
                              getPriorityBadgeClasses(rec.priority)
                            )}
                          >
                            {rec.priorityScore}/100
                          </Badge>
                        </div>
                        <h4 className="text-sm font-semibold text-foreground">
                          {rec.title}
                        </h4>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {rec.practicalAction}
                        </p>
                        <p className="text-[11px] text-foreground/85">
                          {rec.whyRelevantNow}
                        </p>
                      </div>

                      <div className="space-y-2 border-t border-border/60 pt-2">
                        <RecommendationEvidenceDisclosure
                          rec={rec}
                          viewLabel={dict.viewEvidence}
                          locale={locale}
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            onClick={() => handleComplete(rec)}
                            className="h-7 gap-1 text-[11px]"
                          >
                            <CheckCircle2 className="size-3" aria-hidden="true" />
                            <span>{dict.markCompleted}</span>
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => handleSnooze(rec)}
                            className="h-7 gap-1 text-[11px]"
                          >
                            <Clock className="size-3" aria-hidden="true" />
                            <span>{dict.snooze}</span>
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => handleDismiss(rec)}
                            className="h-7 gap-1 text-[11px] text-muted-foreground"
                          >
                            <X className="size-3" aria-hidden="true" />
                            <span>{dict.dismiss}</span>
                          </Button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Optional On-Demand Gemini Explanation Drawer */}
          {aiError ? (
            <AiErrorRecoveryCard
              message={aiError.message}
              errorCode={aiError.errorCode}
              onRetry={() => void handleExplainWithGemini()}
              hasFallback={Boolean(aiError.fallback)}
              onUseFallback={applyFallbackExplanation}
            />
          ) : null}

          {aiExplanation ? (
            <div className="space-y-2.5 rounded-xl border border-primary/25 bg-background/85 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <AiProvenanceBadge
                  aiGenerated={aiExplanation.aiGenerated}
                  provenanceMode={aiExplanation.provenanceMode}
                  modelUsed={aiExplanation.modelUsed}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setAiExplanation(null)}
                  className="h-6 px-2 text-[11px]"
                >
                  {hi ? "बंद करें" : "Close"}
                </Button>
              </div>
              <p className="font-semibold text-foreground">
                {dict.aiExplanationTitle}
              </p>
              <p className="leading-relaxed text-foreground/90">
                {aiExplanation.data.reply}
              </p>
              <WhyRecommendationToggle
                explanation={aiExplanation.data.whyThisRecommendation}
              />
              {aiExplanation.toolsUsed && aiExplanation.toolsUsed.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                  {aiExplanation.toolsUsed.map((tool, idx) => (
                    <Badge key={`${tool.toolName}-${idx}`} variant="secondary">
                      {tool.label} · {tool.dataSource}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Compact Completed / Dismissed / Snoozed / Expired Lifecycle History */}
          {historyItems.length > 0 ? (
            <details className="rounded-xl border border-border/75 bg-muted/20 px-3.5 py-2.5 text-xs">
              <summary className="flex cursor-pointer select-none items-center gap-2 font-medium text-foreground">
                <History className="size-3.5 text-primary" aria-hidden="true" />
                <span>
                  {dict.historyHeading} ({historyItems.length})
                </span>
              </summary>
              <ul className="mt-2.5 space-y-2">
                {historyItems.map((item) => (
                  <li
                    key={`${item.id}-${item.status}`}
                    className="flex flex-col justify-between gap-1 rounded-lg border border-border/60 bg-background/70 px-3 py-2 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-0.5">
                      <p className="font-medium text-foreground">{item.title}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {item.reasonNote}
                      </p>
                    </div>
                    <Badge variant="outline" className="w-fit shrink-0 text-[10px]">
                      {dict.statuses[item.status]}
                    </Badge>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{dict.aiConsentNote}</span>
          </p>
        </CardContent>
      </Card>
    </section>
  );
}
