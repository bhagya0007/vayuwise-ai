"use client";

import { useMemo, useState } from "react";
import {
  CheckSquare,
  Info,
  RefreshCw,
  ShieldAlert,
  Square,
  Wind,
} from "lucide-react";
import {
  AiDisclosureNote,
  AiErrorRecoveryCard,
  AiPrivacyAccordion,
  AiProvenanceBadge,
  WhyRecommendationToggle,
} from "@/components/ai/AiTransparencyWidgets";
import { PersonalizationStatusStrip } from "@/components/ai/PersonalizationStatusStrip";
import { EmptyStateCard } from "@/components/common/Controls";
import { IndoorIntelligencePanels } from "@/components/modules/indoor/IndoorIntelligencePanels";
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
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAiModuleRequest } from "@/hooks/useAiModuleRequest";
import { useAirQualityForecast } from "@/hooks/useAirQualityForecast";
import { toAiLocationPayload } from "@/lib/ai/client";
import type { AiIndoorAirResponse } from "@/lib/ai/schemas";
import {
  buildIndoorAirIntelligenceBundle,
  deriveInitialIndoorSources,
} from "@/lib/air-quality/indoor-intelligence";
import { getLocalDateKey } from "@/lib/impact/activity-tracker";
import { toGeminiSharedProfile } from "@/lib/personalization/profile-storage";
import type {
  BudgetTier,
  CookingPractice,
  IndoorDailyActionItem,
  IndoorPollutionSourceKey,
  RoomSizeCategory,
} from "@/types/domain";

const CHECKLIST_TEMPLATES = {
  en: [
    { id: "cook-exhaust", text: "Run kitchen chimney/exhaust fan & cover pots during frying or tadka." },
    { id: "damp-mop", text: "Wet-mop hard floors instead of dry sweeping to limit PM10 resuspension." },
    { id: "seal-drafts", text: "Seal window/door gaps with towel rolls or weatherstripping during morning/evening peaks." },
    { id: "no-smoke", text: "Avoid indoor incense sticks, scented candles, mosquito coils, and dhoop." },
  ],
  hi: [
    { id: "cook-exhaust", text: "खाना पकाते समय चिमनी/एग्जॉस्ट चलाएं और बर्तन ढककर रखें।" },
    { id: "damp-mop", text: "धूल उड़ने से रोकने के लिए सूखी झाड़ू के बजाय गीला पोंछा लगाएं।" },
    { id: "seal-drafts", text: "सुबह और शाम के स्मॉग पीक में खिड़की-दरवाजों की दरारें बंद रखें।" },
    { id: "no-smoke", text: "घर के अंदर अगरबत्ती, मोमबत्ती, मच्छर कॉइल या धूप जलाने से बचें।" },
  ],
} as const;

export function IndoorAirView() {
  const {
    selectedLocation,
    profile,
    activities,
    clientNow,
    locale,
    phase04Dict,
    recommendationFingerprint,
    storedIndoorSources,
    saveIndoorSources,
    logActivity,
    addToast,
  } = useAppPreferences();

  const [roomFocus, setRoomFocus] = useState<
    "whole_home" | "living_room" | "bedroom" | "kitchen" | "study_work"
  >("whole_home");
  const [roomSize, setRoomSize] = useState<RoomSizeCategory>("medium_living");

  const [cookingOverride, setCookingOverride] = useState<CookingPractice | null>(null);
  const [budgetOverride, setBudgetOverride] = useState<BudgetTier | null>(null);
  const [purifierOverride, setPurifierOverride] = useState<boolean | null>(null);
  const [sourceOverrides, setSourceOverrides] = useState<
    IndoorPollutionSourceKey[] | null
  >(null);

  const [completedChecklist, setCompletedChecklist] = useState<string[]>([]);
  const [completedActionIds, setCompletedActionIds] = useState<string[]>([]);

  const effectiveCookingStyle: CookingPractice =
    cookingOverride ?? profile.cookingPractice ?? "lpg_gas";
  const effectiveBudgetTier: BudgetTier = budgetOverride ?? profile.budgetTier;
  const effectiveHasPurifier: boolean = purifierOverride ?? profile.hasHepaPurifier;

  const {
    activeForecast,
    loading: loadingForecast,
    apiError: forecastError,
  } = useAirQualityForecast(selectedLocation, {
    forecastDays: 3,
    unavailableFallbackMessage:
      locale === "hi"
        ? "बाहरी वायु गुणवत्ता फ़ीड वर्तमान में अनुपलब्ध है।"
        : "Outdoor air quality telemetry is currently unavailable.",
  });

  const inferredSources = useMemo(
    () =>
      deriveInitialIndoorSources({
        cookingStyle: effectiveCookingStyle,
        canCrossVentilate: profile.canCrossVentilate,
        hasPurifier: effectiveHasPurifier,
        ambientUsAqi:
          activeForecast &&
          activeForecast.provenance.dataSourceType !== "unavailable"
            ? activeForecast.current.usAqi
            : null,
      }),
    [
      effectiveCookingStyle,
      profile.canCrossVentilate,
      effectiveHasPurifier,
      activeForecast,
    ]
  );

  const selectedSources = sourceOverrides ?? storedIndoorSources ?? inferredSources;

  const indoorBundle = useMemo(
    () =>
      buildIndoorAirIntelligenceBundle({
        forecast: activeForecast,
        profile,
        selectedSources,
        roomFocus,
        roomSize,
        cookingStyle: effectiveCookingStyle,
        budgetTier: effectiveBudgetTier,
        hasPurifier: effectiveHasPurifier,
        ventilationPreference: profile.ventilationPreference,
        locale,
      }),
    [
      activeForecast,
      profile,
      selectedSources,
      roomFocus,
      roomSize,
      effectiveCookingStyle,
      effectiveBudgetTier,
      effectiveHasPurifier,
      locale,
    ]
  );

  const {
    loading,
    data,
    generatedFingerprint,
    aiGenerated,
    provenanceMode,
    modelUsed,
    citations,
    contextMeta,
    errorState,
    execute,
    applyFallback,
  } = useAiModuleRequest<AiIndoorAirResponse>({
    endpoint: "/api/ai/indoor-air",
    locationKey: selectedLocation.id,
    fallbackErrorMessage: "Unable to reach Indoor Air Coach.",
    networkErrorMessage: "Network error while contacting Indoor Air Coach.",
    successToastMessage:
      locale === "hi"
        ? "इनडोर वायु मार्गदर्शन तैयार हुआ।"
        : "Indoor air guidance generated.",
    recommendationFingerprint,
    addToast,
  });

  const handleToggleSource = (key: IndoorPollutionSourceKey) => {
    const base = sourceOverrides ?? storedIndoorSources ?? inferredSources;
    const next = base.includes(key)
      ? base.filter((item) => item !== key)
      : [...base, key];
    setSourceOverrides(next);
    saveIndoorSources(next);
  };

  const toggleChecklist = (item: { id: string; text: string }) => {
    const done = completedChecklist.includes(item.id);
    setCompletedChecklist((prev) =>
      done ? prev.filter((x) => x !== item.id) : [...prev, item.id]
    );
    if (!done) {
      const outcome = logActivity({
        activityType: "indoor_air_action",
        title: item.text.slice(0, 120),
        dedupeKey: `indoor:${item.id}`,
      });
      if (outcome.added) {
        addToast(
          locale === "hi"
            ? "इनडोर सुरक्षा कार्य प्रगति में दर्ज हुआ।"
            : "Indoor air action logged to tracker."
        );
      }
    }
  };

  const effectiveCompletedActionIds = useMemo(() => {
    const todayKey = clientNow ? getLocalDateKey(clientNow) : null;
    const fromActivities = activities
      .filter(
        (rec) =>
          rec.activityType === "indoor_air_action" &&
          rec.dedupeKey.startsWith("indoor-plan:") &&
          (!todayKey || rec.dateKey === todayKey)
      )
      .map((rec) => rec.dedupeKey.slice("indoor-plan:".length));
    return Array.from(new Set([...completedActionIds, ...fromActivities]));
  }, [activities, clientNow, completedActionIds]);

  const handleToggleDailyAction = (action: IndoorDailyActionItem) => {
    const done = effectiveCompletedActionIds.includes(action.id);
    setCompletedActionIds((prev) =>
      done ? prev.filter((id) => id !== action.id) : [...prev, action.id]
    );
    if (!done) {
      const outcome = logActivity({
        activityType: "indoor_air_action",
        title: action.title.slice(0, 120),
        dedupeKey: `indoor-plan:${action.id}`,
      });
      if (outcome.added) {
        addToast(
          locale === "hi"
            ? "दैनिक इनडोर कार्य पूर्ण के रूप में दर्ज हुआ।"
            : "Daily indoor action marked completed."
        );
      }
    }
  };

  const generateCoach = async () => {
    const sharedProfile = toGeminiSharedProfile(profile);
    await execute({
      locale,
      location: toAiLocationPayload(selectedLocation),
      profile: sharedProfile,
      roomFocus,
      roomSize,
      cookingStyle: sharedProfile
        ? effectiveCookingStyle
        : (cookingOverride ?? "lpg_gas"),
      budgetTier: sharedProfile
        ? effectiveBudgetTier
        : (budgetOverride ?? "low_cost"),
      hasPurifier: sharedProfile
        ? effectiveHasPurifier
        : (purifierOverride ?? false),
      selectedSources: sourceOverrides ?? (sharedProfile ? selectedSources : undefined),
      ventilationPreference: sharedProfile
        ? profile.ventilationPreference
        : undefined,
    });
  };

  const checklistItems = CHECKLIST_TEMPLATES[locale];

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-xl border border-sky-500/35 bg-sky-500/8 px-3.5 py-2.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
        <span>
          {locale === "hi"
            ? "इनडोर हवा सीधे मापी नहीं गई है — बाहरी Open-Meteo AQI कभी भी घर के भीतर की हवा का माप नहीं है। ओज़ोन जनरेटर या केवल पौधों पर निर्भर न रहें।"
            : "Indoor levels are unmeasured and outdoor US AQI does not measure indoor room air. Guidance adapts outdoor Open-Meteo data to your home setup; avoid ozone generators and never rely on houseplants alone."}
        </span>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                {locale === "hi" ? "अपने घर की हवा सुधारें" : "Improve your home's air"}
              </h1>
              <CardDescription>
                {locale === "hi"
                  ? `${selectedLocation.name} के लिए स्रोत-नियंत्रण, HEPA और वेंटिलेशन बुद्धिमत्ता।`
                  : `Indoor source intelligence, ventilation timing, and filtration guidance for ${selectedLocation.name}.`}
              </CardDescription>
            </div>
            <Button
              type="button"
              onClick={() => void generateCoach()}
              disabled={loading}
              className="gap-1.5 shrink-0"
            >
              <RefreshCw
                className={`size-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>
                {locale === "hi" ? "इनडोर योजना बनाएँ" : "Generate Indoor Plan"}
              </span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="indoor-room-select" className="text-xs">
                {locale === "hi" ? "कमरा" : "Room"}
              </Label>
              <select
                id="indoor-room-select"
                value={roomFocus}
                onChange={(e) => setRoomFocus(e.target.value as typeof roomFocus)}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
              >
                <option value="whole_home">
                  {locale === "hi" ? "पूरा घर" : "Whole Home"}
                </option>
                <option value="bedroom">
                  {locale === "hi" ? "शयनकक्ष (Bedroom)" : "Bedroom"}
                </option>
                <option value="kitchen">
                  {locale === "hi" ? "रसोईघर (Kitchen)" : "Kitchen"}
                </option>
                <option value="living_room">
                  {locale === "hi" ? "लिविंग रूम" : "Living Room"}
                </option>
                <option value="study_work">
                  {locale === "hi" ? "अध्ययन / होम ऑफ़िस" : "Study / Home Office"}
                </option>
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="indoor-room-size" className="text-xs">
                {locale === "hi" ? "कमरे का आकार" : "Room Size"}
              </Label>
              <select
                id="indoor-room-size"
                value={roomSize}
                onChange={(e) => setRoomSize(e.target.value as RoomSizeCategory)}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
              >
                <option value="compact_bedroom">
                  {locale === "hi" ? "छोटा कमरा (~10–15 m²)" : "Compact Bedroom (~10–15 m²)"}
                </option>
                <option value="medium_living">
                  {locale === "hi" ? "मध्यम कक्ष (~15–25 m²)" : "Standard Room (~15–25 m²)"}
                </option>
                <option value="open_large_space">
                  {locale === "hi" ? "बड़ा खुला हॉल (>25 m²)" : "Large Open Space (>25 m²)"}
                </option>
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="indoor-cooking-select" className="text-xs">
                {locale === "hi" ? "रसोई प्रणाली" : "Cooking Setup"}
              </Label>
              <select
                id="indoor-cooking-select"
                value={effectiveCookingStyle}
                onChange={(e) =>
                  setCookingOverride(e.target.value as CookingPractice)
                }
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
              >
                {(
                  Object.entries(phase04Dict.cookingPractices) as [
                    CookingPractice,
                    string,
                  ][]
                ).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="indoor-budget-select" className="text-xs">
                {locale === "hi" ? "बजट" : "Budget"}
              </Label>
              <select
                id="indoor-budget-select"
                value={effectiveBudgetTier}
                onChange={(e) => setBudgetOverride(e.target.value as BudgetTier)}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
              >
                <option value="free">
                  {locale === "hi" ? "शून्य-खर्च आदतें" : "Zero-Cost Habits"}
                </option>
                <option value="low_cost">
                  {locale === "hi" ? "कम-खर्च उपाय" : "Low-Cost Swaps"}
                </option>
                <option value="investment">
                  {locale === "hi" ? "उपकरण निवेश" : "Equipment Investment"}
                </option>
              </select>
            </div>
          </div>

          <label
            htmlFor="indoor-has-hepa"
            className="flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-xs font-medium text-foreground"
          >
            <input
              id="indoor-has-hepa"
              type="checkbox"
              checked={effectiveHasPurifier}
              onChange={(e) => setPurifierOverride(e.target.checked)}
              className="size-4 rounded border-input accent-primary"
            />
            <span>
              {locale === "hi"
                ? "इस कमरे में मैकेनिकल True-HEPA प्यूरीफ़ायर उपलब्ध है"
                : "Mechanical True-HEPA purifier available in this room"}
            </span>
          </label>

          <AiPrivacyAccordion
            summaryLabel={
              locale === "hi" ? "AI गोपनीयता और प्रोफ़ाइल संदर्भ" : "AI privacy & profile context"
            }
          >
            <PersonalizationStatusStrip generatedFingerprint={generatedFingerprint} />
            <AiDisclosureNote />
          </AiPrivacyAccordion>
        </CardContent>
      </Card>

      {/* Deterministic Checklist Preserved for Daily Quick Habits */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">
              {locale === "hi" ? "आज आप क्या कर सकते हैं" : "What you can do today"}
            </CardTitle>
            <Badge variant="outline">
              {completedChecklist.length}/{checklistItems.length}{" "}
              {locale === "hi" ? "पूर्ण" : "done"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {checklistItems.map((item) => {
            const checked = completedChecklist.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={checked}
                onClick={() => toggleChecklist(item)}
                className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left text-xs transition-colors ${
                  checked
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-border bg-muted/25 text-muted-foreground hover:bg-muted/45"
                }`}
              >
                {checked ? (
                  <CheckSquare className="mt-0.5 size-4 shrink-0 text-primary" />
                ) : (
                  <Square className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <span>{item.text}</span>
              </button>
            );
          })}
        </CardContent>
      </Card>

      {/* Deterministic Indoor Air Quality Intelligence (Parts 2–5) */}
      <IndoorIntelligencePanels
        bundle={indoorBundle}
        loadingForecast={loadingForecast}
        forecastError={forecastError}
        selectedSources={selectedSources}
        onToggleSource={handleToggleSource}
        completedActionIds={effectiveCompletedActionIds}
        onToggleDailyAction={handleToggleDailyAction}
        locale={locale}
      />

      {errorState ? (
        <AiErrorRecoveryCard
          message={errorState.message}
          errorCode={errorState.errorCode}
          onRetry={() => void generateCoach()}
          hasFallback={Boolean(errorState.fallback)}
          onUseFallback={applyFallback}
        />
      ) : null}

      {loading ? (
        <Skeleton className="h-60 w-full rounded-2xl" />
      ) : data ? (
        <div className="space-y-4">
          <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
            <AiProvenanceBadge
              aiGenerated={aiGenerated}
              provenanceMode={provenanceMode}
              modelUsed={modelUsed}
            />
            <h2 className="text-base font-semibold sm:text-lg">{data.headline}</h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              {data.ventilationSummary}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {data.cards.slice(0, 3).map((card) => (
              <Card key={card.id} size="sm">
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <Badge variant="secondary" className="gap-1 capitalize">
                      <Wind className="size-3" aria-hidden="true" />
                      {card.room.replace("_", " ")}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {card.relativeCost.replace("_", " ")}
                    </Badge>
                  </div>
                  <CardTitle className="pt-1 text-sm">{card.title}</CardTitle>
                  <p className="text-xs text-foreground/90">{card.suggestedAction}</p>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <details className="rounded-lg border border-border/70 bg-muted/20 px-2.5 py-1.5 text-muted-foreground">
                    <summary className="cursor-pointer select-none font-medium text-foreground/85">
                      {locale === "hi" ? "वेंटिलेशन और कारण" : "Ventilation & details"}
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      <p>{card.whyItMatters}</p>
                      <p className="text-foreground/85">{card.ventilationGuidance}</p>
                      <WhyRecommendationToggle
                        explanation={card.whyThisRecommendation}
                        contextMeta={contextMeta ?? undefined}
                        dataBasis={data.dataBasis}
                        sourceIds={card.sourceIds}
                        citations={citations}
                        limitation={card.caution}
                      />
                    </div>
                  </details>
                </CardContent>
              </Card>
            ))}
          </div>

          {data.cards.length > 3 ? (
            <details className="rounded-2xl border border-border bg-card p-3.5 text-xs">
              <summary className="cursor-pointer select-none font-semibold text-foreground">
                {locale === "hi"
                  ? `अतिरिक्त ${data.cards.length - 3} कमरे के सुझाव`
                  : `${data.cards.length - 3} more room tips`}
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                {data.cards.slice(3).map((card) => (
                  <Card key={card.id} size="sm">
                    <CardHeader className="pb-1">
                      <CardTitle className="text-sm">{card.title}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-1.5 text-xs">
                      <p>{card.suggestedAction}</p>
                      <p className="text-muted-foreground">{card.ventilationGuidance}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </details>
          ) : null}

          <Card className="border-amber-500/30 bg-amber-500/8" size="sm">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>
                  {locale === "hi" ? "इन आदतों से बचें" : "Things to avoid"}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-xs text-muted-foreground">
              {data.avoidList.map((item) => (
                <p key={item}>• {item}</p>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : (
        <EmptyStateCard
          title={
            locale === "hi"
              ? "AI कमरे की व्याख्या जोड़ें"
              : "Add AI Room-Specific Explanation"
          }
          description={
            locale === "hi"
              ? "ऊपर दिए स्रोत व वेंटिलेशन विश्लेषण के साथ कस्टमाइज़्ड Gemini व्याख्या पाने के लिए इनडोर योजना बनाएँ चुनें।"
              : "Choose room focus, size, cooking fuel, and budget above to layer a personalized Gemini explanation atop your local indoor assessment."
          }
          action={
            <Button type="button" onClick={() => void generateCoach()}>
              {locale === "hi" ? "इनडोर योजना बनाएँ" : "Generate Indoor Plan"}
            </Button>
          }
        />
      )}
    </div>
  );
}
