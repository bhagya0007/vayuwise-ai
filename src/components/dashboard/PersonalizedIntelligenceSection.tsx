"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Database,
  Home,
  Leaf,
  MapPin,
  Route,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { generatePersonalizedRecommendations } from "@/lib/personalization/recommendations";
import { cn } from "@/lib/utils";
import type {
  AirQualityForecast,
  FamilyProfile,
  Locale,
  PersonalizedRecommendationCategory,
} from "@/types/domain";

interface PersonalizedIntelligenceSectionProps {
  profile: FamilyProfile;
  hasSavedProfile: boolean;
  forecast: AirQualityForecast | null;
  workplaceForecast?: AirQualityForecast | null;
  loading: boolean;
  apiError: string | null;
  locale: Locale;
}

function getCategoryMeta(
  category: PersonalizedRecommendationCategory,
  locale: Locale
): { label: string; Icon: typeof Route } {
  const hi = locale === "hi";
  switch (category) {
    case "daily_commuting":
      return { label: hi ? "दैनिक आवागमन" : "Daily Commute", Icon: Route };
    case "outdoor_activity_scheduling":
      return { label: hi ? "बाहरी समय" : "Outdoor Activity", Icon: Sun };
    case "indoor_environmental_habits":
      return { label: hi ? "इनडोर आदतें" : "Indoor Habits", Icon: Home };
    case "pollution_exposure_reduction":
      return { label: hi ? "संपर्क सुरक्षा" : "Exposure Shield", Icon: Shield };
    case "sustainable_transport_alternatives":
      return { label: hi ? "हरित विकल्प" : "Sustainable Shift", Icon: Leaf };
  }
}

/**
 * Compact, bilingual Personalized Environmental Intelligence card embedded in DashboardView.
 * Renders tailored routine actions, location/freshness status, missing-profile prompt,
 * and honest loading/error states without clutter or unsupported health claims.
 */
export function PersonalizedIntelligenceSection({
  profile,
  hasSavedProfile,
  forecast,
  workplaceForecast,
  loading,
  apiError,
  locale,
}: PersonalizedIntelligenceSectionProps) {
  const hi = locale === "hi";

  if (loading && !forecast) {
    return (
      <section aria-label={hi ? "वैयक्तिकृत पर्यावरण मार्गदर्शन" : "Personalized Environmental Intelligence"}>
        <Card className="border-primary/20">
          <CardHeader className="pb-3">
            <Skeleton className="h-5 w-64" />
            <Skeleton className="h-4 w-80" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-20 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </CardContent>
        </Card>
      </section>
    );
  }

  const bundle = generatePersonalizedRecommendations({
    profile,
    hasSavedProfile,
    forecast,
    workplaceForecast,
    locale,
  });

  const { locationSummary, completeness, recommendations, dataAvailabilityNotice } =
    bundle;

  const isUnavailableError = Boolean(apiError && !forecast);

  return (
    <section
      aria-labelledby="personalized-intel-heading"
      className="space-y-3"
    >
      <Card className="border-primary/25 bg-card/95 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="size-4 text-primary" aria-hidden="true" />
                <CardTitle id="personalized-intel-heading" className="text-base sm:text-lg">
                  {hi
                    ? "वैयक्तिकृत पर्यावरण बुद्धिमत्ता"
                    : "Personalized Environmental Intelligence"}
                </CardTitle>
                <Badge variant="secondary" className="text-[11px] font-medium">
                  {completeness.percentage}%{" "}
                  {hi ? "प्रोफ़ाइल सेट" : "Profile"}
                </Badge>
              </div>
              <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3.5 text-primary" aria-hidden="true" />
                  {locationSummary.cityName}
                  {locationSummary.usAqi !== null
                    ? ` · US AQI ${locationSummary.usAqi} (${locationSummary.severityLabel})`
                    : ` · ${locationSummary.severityLabel}`}
                </span>
                {locationSummary.workplaceCityName ? (
                  <span>
                    {hi ? "कार्यस्थल:" : "Workplace:"} {locationSummary.workplaceCityName}
                    {locationSummary.workplaceUsAqi !== null
                      ? ` (US AQI ${locationSummary.workplaceUsAqi})`
                      : ""}
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1">
                  <Database className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  {locationSummary.dataSourceType} · {locationSummary.freshnessStatus}
                  {locationSummary.isStale
                    ? hi
                      ? " (पुराना)"
                      : " (stale)"
                    : ""}
                </span>
              </CardDescription>
            </div>

            <Link
              href="/profile"
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "w-fit shrink-0 gap-1.5 text-xs"
              )}
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span>{hasSavedProfile ? (hi ? "प्रोफ़ाइल संपादित करें" : "Edit Profile") : (hi ? "प्रोफ़ाइल सेट करें" : "Set Up Profile")}</span>
            </Link>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {!hasSavedProfile ? (
            <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs sm:flex-row sm:items-center">
              <p className="text-foreground/90">
                {hi
                  ? "अभी डिफ़ॉल्ट दिनचर्या टेम्पलेट दिखाया जा रहा है। अपनी यात्रा दूरी, कार्यस्थल शहर और इनडोर सेटअप सहेजकर सटीक सुझाव पाएं।"
                  : "Showing default routine guidance. Customize your home/workplace cities, commute distance, and filtration for personalized briefs."}
              </p>
              <Link
                href="/onboarding"
                className={cn(
                  buttonVariants({ variant: "secondary", size: "sm" }),
                  "w-fit shrink-0 gap-1 text-xs"
                )}
              >
                <span>{hi ? "त्वरित सेटअप" : "Quick Setup"}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          ) : null}

          {isUnavailableError ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <p>{dataAvailabilityNotice}</p>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {recommendations.map((rec) => {
              const { label, Icon } = getCategoryMeta(rec.category, locale);
              return (
                <article
                  key={rec.id}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-border/80 bg-background/60 p-3.5"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-primary">
                        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                        {label}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          "px-1.5 py-0 text-[10px]",
                          rec.priority === "high"
                            ? "border-red-600/35 bg-red-500/10 font-semibold text-red-800 dark:border-red-400/40 dark:bg-red-500/15 dark:text-red-200"
                            : ""
                        )}
                      >
                        {rec.priority === "high"
                          ? hi
                            ? "प्राथमिकता"
                            : "Priority"
                          : rec.quantified
                            ? hi
                              ? "मात्रात्मक CO2e"
                              : "Quantified CO2e"
                            : hi
                              ? "सलाह"
                              : "Guidance"}
                      </Badge>
                    </div>
                    <h3 className="text-sm font-semibold leading-snug text-foreground">
                      {rec.title}
                    </h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {rec.action}
                    </p>
                  </div>

                  <div className="space-y-2 border-t border-border/60 pt-2 text-[11px]">
                    <p className="flex items-center gap-1.5 font-medium text-foreground/90">
                      <Clock className="size-3 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate">{rec.timeWindow}</span>
                    </p>
                    <details className="group">
                      <summary className="cursor-pointer select-none font-medium text-primary hover:underline">
                        {hi ? "कारण, साक्ष्य व सीमाएँ देखें" : "Why, evidence & limits"}
                      </summary>
                      <dl className="mt-2 space-y-1.5 rounded-lg bg-muted/40 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "क्यों:" : "Why:"}
                          </dt>
                          <dd>{rec.whyRecommended}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "साक्ष्य:" : "Evidence:"}
                          </dt>
                          <dd>{rec.supportingEvidence}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "अपेक्षित लाभ:" : "Expected benefit:"}
                          </dt>
                          <dd>{rec.expectedBenefit}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "डेटा स्रोत:" : "Source:"}
                          </dt>
                          <dd>{rec.dataSource}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-foreground">
                            {hi ? "सीमाएँ:" : "Limitations:"}
                          </dt>
                          <dd>{rec.limitations}</dd>
                        </div>
                      </dl>
                    </details>
                  </div>
                </article>
              );
            })}
          </div>

          <p className="border-t border-border/60 pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
            {dataAvailabilityNotice} {locationSummary.weatherSummary}
          </p>
        </CardContent>
      </Card>
    </section>
  );
}
