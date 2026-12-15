"use client";

import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Database,
  Filter,
  Info,
  Square,
  Wind,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type {
  IndoorAirIntelligenceBundle,
  IndoorDailyActionItem,
  IndoorPollutionSourceKey,
  Locale,
} from "@/types/domain";

interface IndoorIntelligencePanelsProps {
  bundle: IndoorAirIntelligenceBundle;
  loadingForecast: boolean;
  forecastError: string | null;
  selectedSources: readonly IndoorPollutionSourceKey[];
  onToggleSource: (key: IndoorPollutionSourceKey) => void;
  completedActionIds: readonly string[];
  onToggleDailyAction: (action: IndoorDailyActionItem) => void;
  locale: Locale;
}

function relevanceBadgeClass(level: "high" | "moderate" | "low"): string {
  if (level === "high") {
    return "border-red-600/35 bg-red-500/10 font-semibold text-red-800 dark:border-red-400/40 dark:bg-red-500/15 dark:text-red-200";
  }
  if (level === "moderate") {
    return "border-amber-600/35 bg-amber-500/10 font-medium text-amber-900 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200";
  }
  return "border-border bg-muted/40 text-muted-foreground";
}

function relevanceLabel(level: "high" | "moderate" | "low", locale: Locale): string {
  if (locale === "hi") {
    return level === "high" ? "उच्च" : level === "moderate" ? "मध्यम" : "निम्न";
  }
  return level === "high" ? "High" : level === "moderate" ? "Moderate" : "Low";
}

/**
 * Compact, accessible deterministic panels for Indoor Pollution Source Assessment,
 * Ventilation Window Intelligence, HEPA Guidance, and Personalized Daily Indoor Actions.
 */
export function IndoorIntelligencePanels({
  bundle,
  loadingForecast,
  forecastError,
  selectedSources,
  onToggleSource,
  completedActionIds,
  onToggleDailyAction,
  locale,
}: IndoorIntelligencePanelsProps) {
  const hi = locale === "hi";
  const selectedSet = new Set(selectedSources);
  const { ventilation, hepaGuidance, sourceAssessment, dailyActionPlan } = bundle;
  const doneCount = dailyActionPlan.filter((a) =>
    completedActionIds.includes(a.id)
  ).length;

  return (
    <div className="space-y-4">
      {/* Part 2: Indoor Pollution Source Intelligence */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">
                {hi
                  ? "इनडोर प्रदूषण स्रोत मूल्यांकन"
                  : "Indoor Pollution Source Assessment"}
              </CardTitle>
              <CardDescription className="text-xs">
                {hi
                  ? "केवल आपके घर में मौजूद स्रोत चुनें — सभी स्रोतों को स्वतः लागू नहीं माना जाता।"
                  : "Select sources relevant to your household — unrelated sources stay marked low priority."}
              </CardDescription>
            </div>
            <Badge variant="outline" className="text-xs">
              {bundle.ambientUsAqi !== null
                ? `${bundle.locationName} · US AQI ${bundle.ambientUsAqi} (${bundle.ambientSeverityLabel})`
                : `${bundle.locationName} · ${hi ? "बाहरी डेटा अनुपलब्ध" : "Outdoor data unavailable"}`}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {sourceAssessment.map((src) => {
            const checked = selectedSet.has(src.key);
            return (
              <div
                key={src.key}
                className={cn(
                  "rounded-xl border p-3 text-xs transition-colors",
                  checked
                    ? "border-primary/40 bg-primary/5"
                    : "border-border/80 bg-muted/15"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <label
                    htmlFor={`indoor-source-${src.key}`}
                    className="flex cursor-pointer items-start gap-2 font-semibold text-foreground"
                  >
                    <input
                      id={`indoor-source-${src.key}`}
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleSource(src.key)}
                      className="mt-0.5 size-4 rounded border-input accent-primary"
                    />
                    <span>{src.label}</span>
                  </label>
                  <Badge
                    variant="outline"
                    className={cn("shrink-0 text-[10px]", relevanceBadgeClass(src.relevanceLevel))}
                  >
                    {relevanceLabel(src.relevanceLevel, locale)}
                  </Badge>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                  {src.reasoning}
                </p>
                <p className="mt-1 text-[11px] font-medium text-foreground/85">
                  {src.primaryPollutants.join(" · ")} — {src.mitigationHint}
                </p>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Part 3 & 4: Ventilation Intelligence + HEPA Filtration Guidance */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Wind className="size-4 text-primary" aria-hidden="true" />
                <span>
                  {hi ? "वेंटिलेशन अवसर और चेतावनी" : "Ventilation Timing Intelligence"}
                </span>
              </CardTitle>
              <Badge
                variant="outline"
                className={cn(
                  "text-[11px]",
                  ventilation.openingWindowsBeneficial
                    ? "border-emerald-600/35 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200"
                    : "border-red-600/35 bg-red-500/10 font-semibold text-red-800 dark:border-red-400/40 dark:bg-red-500/15 dark:text-red-200"
                )}
              >
                {ventilation.openingWindowsBeneficial ? (
                  <CheckCircle2 className="mr-1 size-3" aria-hidden="true" />
                ) : (
                  <XCircle className="mr-1 size-3" aria-hidden="true" />
                )}
                {ventilation.openingWindowsBeneficial
                  ? hi
                    ? "संक्षिप्त वेंटिलेशन संभव"
                    : "Brief Window Possible"
                  : ventilation.isMissingData
                    ? hi
                      ? "डेटा अनुपलब्ध"
                      : "Data Unavailable"
                    : hi
                      ? "खिड़कियां बंद रखें"
                      : "Keep Closed"}
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="space-y-3 text-xs">
            {loadingForecast && bundle.ambientUsAqi === null ? (
              <div className="space-y-2" aria-busy="true" role="status">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : (
              <>
                {forecastError && ventilation.isMissingData ? (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-amber-950 dark:text-amber-200"
                  >
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <p>{ventilation.dataStatusNote}</p>
                  </div>
                ) : null}

                <p className="font-semibold text-foreground">{ventilation.headline}</p>

                {ventilation.worseningWarning ? (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-amber-950 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <p>{ventilation.worseningWarning}</p>
                  </div>
                ) : null}

                <p className="leading-relaxed text-muted-foreground">
                  {ventilation.whyCounterproductive}
                </p>

                <div className="space-y-1 rounded-lg border border-border/70 bg-muted/20 p-2.5">
                  <p className="font-semibold text-foreground">
                    {hi
                      ? "जब खिड़कियां खोलना उपयुक्त न हो:"
                      : "When opening windows is counterproductive:"}
                  </p>
                  <ul className="space-y-1 text-muted-foreground">
                    {ventilation.alternativesWhenAdvisedClosed.map((alt) => (
                      <li key={alt}>• {alt}</li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                  <p className="flex items-center gap-1.5">
                    <Database className="size-3 shrink-0" aria-hidden="true" />
                    <span>{ventilation.dataStatusNote}</span>
                  </p>
                  <p>{ventilation.meteorologicalNote}</p>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <Filter className="size-4 text-primary" aria-hidden="true" />
              <span>{hi ? "HEPA फ़िल्ट्रेशन मार्गदर्शन" : "HEPA Filtration Guidance"}</span>
            </CardTitle>
            <CardDescription className="text-xs">
              {hepaGuidance.headline}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="space-y-1">
              <p className="font-semibold text-foreground">
                {hi ? "स्थान और कमरे का प्रबंधन:" : "Placement & clean-zone setup:"}
              </p>
              <ul className="space-y-1 text-muted-foreground">
                {hepaGuidance.placementGuidance.map((line) => (
                  <li key={line}>• {line}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-1">
              <p className="font-semibold text-foreground">
                {hi ? "रखरखाव और बजट विकल्प:" : "Maintenance & budget path:"}
              </p>
              <ul className="space-y-1 text-muted-foreground">
                {hepaGuidance.maintenanceGuidance.map((line) => (
                  <li key={line}>• {line}</li>
                ))}
                {hepaGuidance.budgetOptions.map((line) => (
                  <li key={line}>• {line}</li>
                ))}
                {hepaGuidance.operationBestPractices.map((line) => (
                  <li key={line}>• {line}</li>
                ))}
              </ul>
            </div>

            <p className="rounded-lg border border-border/70 bg-muted/25 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
              {hepaGuidance.safetyDisclosure}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Part 5: Personalized Daily Indoor Action Plan */}
      <Card>
        <CardHeader className="pb-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">
                {hi
                  ? "वैयक्तिकृत दैनिक इनडोर कार्य योजना"
                  : "Personalized Daily Indoor Action Plan"}
              </CardTitle>
              <CardDescription className="text-xs">
                {hi
                  ? "आपके स्रोतों, कमरे के आकार और बाहरी AQI के अनुसार प्राथमिकता वाले कार्य।"
                  : "Prioritized from your active indoor sources, room size, and Open-Meteo conditions."}
              </CardDescription>
            </div>
            <Badge variant="outline" className="text-xs">
              {doneCount}/{dailyActionPlan.length}{" "}
              {hi ? "योजना पूर्ण" : "actions done"}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {dailyActionPlan.map((action) => {
              const completed = completedActionIds.includes(action.id);
              return (
                <article
                  key={action.id}
                  className={cn(
                    "flex flex-col justify-between gap-2.5 rounded-xl border p-3.5 text-xs",
                    completed
                      ? "border-primary/45 bg-primary/5"
                      : "border-border/80 bg-background/60"
                  )}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        {action.title}
                      </h3>
                      <Badge
                        variant="outline"
                        className={cn(
                          "shrink-0 text-[10px]",
                          relevanceBadgeClass(
                            action.priority === "high"
                              ? "high"
                              : action.priority === "medium"
                                ? "moderate"
                                : "low"
                          )
                        )}
                      >
                        {relevanceLabel(
                          action.priority === "high"
                            ? "high"
                            : action.priority === "medium"
                              ? "moderate"
                              : "low",
                          locale
                        )}
                      </Badge>
                    </div>
                    <p className="leading-relaxed text-muted-foreground">
                      {action.instructions}
                    </p>
                  </div>

                  <div className="space-y-2 border-t border-border/60 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-pressed={completed}
                        onClick={() => onToggleDailyAction(action)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                          completed
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border bg-background hover:bg-muted"
                        )}
                      >
                        {completed ? (
                          <CheckSquare className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Square className="size-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {completed
                            ? hi
                              ? "पूर्ण हुआ"
                              : "Completed"
                            : hi
                              ? "पूर्ण चिह्नित करें"
                              : "Mark completed"}
                        </span>
                      </button>

                      <span className="text-[11px] text-muted-foreground">
                        {action.relevantSource.replace(/_/g, " ")}
                      </span>
                    </div>

                    <details>
                      <summary className="cursor-pointer select-none text-[11px] font-medium text-primary hover:underline">
                        {hi
                          ? "कारण, साक्ष्य, स्रोत व सीमाएँ देखें"
                          : "Reason, evidence, benefit & limitations"}
                      </summary>
                      <dl className="mt-2 space-y-1 rounded-lg bg-muted/40 p-2.5 text-[11px] text-muted-foreground">
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "कारण:" : "Reason:"}
                          </dt>
                          <dd>{action.reason}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "साक्ष्य:" : "Evidence:"}
                          </dt>
                          <dd>{action.supportingEvidence}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "स्रोत:" : "Data source:"}
                          </dt>
                          <dd>{action.dataSource}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "अपेक्षित गुणात्मक लाभ:" : "Expected qualitative benefit:"}
                          </dt>
                          <dd>{action.expectedQualitativeBenefit}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "सीमाएँ:" : "Limitations:"}
                          </dt>
                          <dd>{action.limitations}</dd>
                        </div>
                      </dl>
                    </details>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-border/70 bg-muted/25 p-3 text-[11px] text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <p>{bundle.indoorLimitationNotice}</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
