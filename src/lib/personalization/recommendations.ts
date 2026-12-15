import {
  classifyUsAqi,
  findRelativelyLowerExposureWindows,
  formatWindowRangeInTz,
  summarizeForecast,
} from "@/lib/air-quality/intelligence";
import { compareTransportScenarios } from "@/lib/impact/transport-calculator";
import { buildNormalizedPersonalizationContext } from "@/lib/personalization/engine";
import {
  calculateProfileCompleteness,
  DEFAULT_LOCATION,
  normalizeLegacyCommuteMode,
  resolveEffectiveRoundTripKm,
  resolvePreferredProfileLocation,
} from "@/lib/personalization/profile-storage";
import type {
  AirQualityForecast,
  CommuteMode,
  FamilyProfile,
  Locale,
  PersonalizedRecommendation,
  ProfileCompletenessSummary,
  VentilationPreference,
} from "@/types/domain";

export interface PersonalizedWeatherConditionInput {
  temperatureC?: number | null;
  windSpeedKmh?: number | null;
  humidityPercent?: number | null;
  conditionSummary?: string | null;
}

export interface PersonalizedRecommendationEngineInput {
  profile: FamilyProfile;
  hasSavedProfile?: boolean;
  forecast: AirQualityForecast | null;
  workplaceForecast?: AirQualityForecast | null;
  weather?: PersonalizedWeatherConditionInput | null;
  locale?: Locale;
}

export interface PersonalizedIntelligenceBundle {
  locationSummary: {
    cityName: string;
    region?: string;
    targetType: NonNullable<FamilyProfile["preferredForecastLocation"]>;
    workplaceCityName: string | null;
    workplaceUsAqi: number | null;
    usAqi: number | null;
    pm25UgM3: number | null;
    severityLabel: string;
    dataSourceType: AirQualityForecast["provenance"]["dataSourceType"] | "unavailable";
    freshnessStatus: NonNullable<AirQualityForecast["provenance"]["freshnessStatus"]>;
    isStale: boolean;
    fetchedAtIso: string | null;
    weatherAvailable: boolean;
    weatherSummary: string;
  };
  completeness: ProfileCompletenessSummary;
  recommendations: PersonalizedRecommendation[];
  dataAvailabilityNotice: string;
}

function chooseAlternativeMode(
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
  if (
    currentMode === "car_petrol" ||
    currentMode === "car_diesel" ||
    currentMode === "car_cng" ||
    currentMode === "car_electric" ||
    currentMode === "two_wheeler" ||
    currentMode === "two_wheeler_electric"
  ) {
    return "metro_rail";
  }
  if (currentMode === "carpool" || currentMode === "bus") {
    return "metro_rail";
  }
  return "metro_rail";
}

function activityLabel(
  activity: FamilyProfile["preferredOutdoorActivity"],
  locale: Locale
): string {
  const mapEn: Record<NonNullable<FamilyProfile["preferredOutdoorActivity"]>, string> = {
    walking: "outdoor walking",
    running_jogging: "outdoor running/jogging",
    cycling: "outdoor cycling",
    outdoor_errands: "outdoor errands",
    none_indoors: "indoor-focused routine",
  };
  const mapHi: Record<NonNullable<FamilyProfile["preferredOutdoorActivity"]>, string> = {
    walking: "बाहरी सैर",
    running_jogging: "बाहरी दौड़/जॉगिंग",
    cycling: "बाहरी साइकिलिंग",
    outdoor_errands: "बाहरी आवश्यक कार्य",
    none_indoors: "इनडोर दिनचर्या",
  };
  const key = activity ?? "walking";
  return locale === "hi" ? mapHi[key] : mapEn[key];
}

function ventilationLabel(pref: VentilationPreference | undefined, locale: Locale): string {
  const key = pref ?? "lower_aqi_windows";
  const en: Record<VentilationPreference, string> = {
    lower_aqi_windows: "brief lower-AQI daytime cross-ventilation",
    keep_sealed_high_aqi: "keep windows sealed during high ambient AQI",
    natural_cross_ventilation: "natural cross-ventilation when outdoor haze eases",
  };
  const hi: Record<VentilationPreference, string> = {
    lower_aqi_windows: "कम AQI अवधि में संक्षिप्त वेंटिलेशन",
    keep_sealed_high_aqi: "अधिक प्रदूषण के समय खिड़कियाँ बंद रखना",
    natural_cross_ventilation: "हवा साफ दिखने पर प्राकृतिक क्रॉस-वेंटिलेशन",
  };
  return locale === "hi" ? hi[key] : en[key];
}

function buildWeatherSummary(
  weather: PersonalizedWeatherConditionInput | null | undefined,
  locale: Locale
): { available: boolean; summary: string } {
  if (
    weather &&
    (typeof weather.temperatureC === "number" || typeof weather.windSpeedKmh === "number")
  ) {
    const parts: string[] = [];
    if (typeof weather.temperatureC === "number") {
      parts.push(`${weather.temperatureC.toFixed(1)}°C`);
    }
    if (typeof weather.windSpeedKmh === "number") {
      parts.push(
        locale === "hi"
          ? `हवा ${weather.windSpeedKmh.toFixed(1)} km/h`
          : `Wind ${weather.windSpeedKmh.toFixed(1)} km/h`
      );
    }
    if (weather.conditionSummary) {
      parts.push(weather.conditionSummary);
    }
    return { available: true, summary: parts.join(" · ") };
  }
  return {
    available: false,
    summary:
      locale === "hi"
        ? "मौसम/पवन टेलीमेट्री Open-Meteo एयर क्वालिटी फ़ीड में उपलब्ध नहीं है; सुझाव प्रदूषण पूर्वानुमान पर आधारित हैं।"
        : "Wind/temperature weather feed unavailable in air-quality-only telemetry; guidance relies strictly on modeled pollutants.",
  };
}

/**
 * Generates deterministic, evidence-backed recommendations across 5 life domains
 * combining user routine, Open-Meteo AQ forecasts, lower-exposure windows, and verified
 * operational transport emission factors without fabricating unmeasured numbers.
 */
export function generatePersonalizedRecommendations(
  input: PersonalizedRecommendationEngineInput
): PersonalizedIntelligenceBundle {
  const { profile, forecast, workplaceForecast, weather } = input;
  const locale = input.locale ?? profile.preferredLocale ?? "en";
  const hi = locale === "hi";
  const completeness = calculateProfileCompleteness(profile, {
    hasSavedProfile: input.hasSavedProfile,
  });

  const activeLocation = resolvePreferredProfileLocation(
    profile,
    forecast?.location ?? profile.selectedLocation ?? DEFAULT_LOCATION
  );
  const ctx = buildNormalizedPersonalizationContext({
    profile,
    location: forecast?.location ?? activeLocation,
    forecast,
    locale,
  });

  const hasForecast = Boolean(forecast && forecast.provenance.dataSourceType !== "unavailable");
  const usAqi = hasForecast ? (forecast?.current.usAqi ?? null) : null;
  const pm25 = hasForecast ? (forecast?.current.pollutants.pm25 ?? null) : null;
  const isStale = Boolean(forecast?.provenance.isStale);
  const freshnessStatus = forecast?.provenance.freshnessStatus ?? (hasForecast ? "cached" : "unavailable");
  const dataSourceType = forecast?.provenance.dataSourceType ?? "unavailable";
  const aqiBand = classifyUsAqi(usAqi);
  const weatherMeta = buildWeatherSummary(weather, locale);

  const tz = forecast?.location.timezone ?? activeLocation.timezone ?? "UTC";
  const forecastSummary24 = forecast ? summarizeForecast(forecast.hourly, 24) : null;
  const lowerWindows = forecast
    ? findRelativelyLowerExposureWindows(forecast.hourly, 2, 48, {
        timezone: tz,
        profile,
      })
    : null;

  const practicalWindowStr =
    lowerWindows?.practicalWindow
      ? formatWindowRangeInTz(
          lowerWindows.practicalWindow.startIso,
          lowerWindows.practicalWindow.endIso,
          tz
        )
      : lowerWindows?.bestWindow
        ? formatWindowRangeInTz(lowerWindows.bestWindow.startIso, lowerWindows.bestWindow.endIso, tz)
        : null;

  const currentMode = normalizeLegacyCommuteMode(profile.primaryCommute);
  const effectiveRoundTripKm = resolveEffectiveRoundTripKm(profile);
  const distanceBasis = profile.commuteDistanceBasis ?? "round_trip";
  const daysPerWeek = profile.commuteDaysPerWeek ?? 5;
  const weeksPerYear = profile.workingWeeksPerYear ?? 48;
  const workplaceName = profile.workplaceLocation?.name ?? null;
  const workplaceUsAqi = workplaceForecast?.current.usAqi ?? null;

  const openAirMode =
    currentMode === "walk" ||
    currentMode === "cycle" ||
    currentMode === "two_wheeler" ||
    currentMode === "two_wheeler_electric";

  const sourceLabel = hasForecast
    ? `${forecast?.provenance.sourceName ?? "Open-Meteo CAMS AQ"} (${dataSourceType}, US AQI)`
    : hi
      ? "पर्यावरण फ़ीड अनुपलब्ध"
      : "Environmental feed unavailable";

  const staleTag = isStale
    ? hi
      ? " [पुराना डेटा]"
      : " [Stale data]"
    : "";

  // 1. Daily Commuting
  const commuteRec: PersonalizedRecommendation = (() => {
    const highExposureCommute = usAqi !== null && usAqi >= 151 && openAirMode;
    const distanceDesc = hi
      ? distanceBasis === "one_way"
        ? `${profile.dailyCommuteKm} किमी एक-तरफा (${effectiveRoundTripKm} किमी/दिन राउंड-ट्रिप)`
        : `${effectiveRoundTripKm} किमी/दिन राउंड-ट्रिप`
      : distanceBasis === "one_way"
        ? `${profile.dailyCommuteKm} km one-way (${effectiveRoundTripKm} km/day round-trip)`
        : `${effectiveRoundTripKm} km/day round-trip`;

    const workplaceClause = workplaceName
      ? workplaceUsAqi !== null
        ? hi
          ? ` कार्यस्थल शहर ${workplaceName}: US AQI ${workplaceUsAqi}।`
          : ` Workplace city ${workplaceName}: US AQI ${workplaceUsAqi}.`
        : hi
          ? ` कार्यस्थल शहर (${workplaceName}) का AQI डेटा अभी लोड नहीं है।`
          : ` Workplace city (${workplaceName}) AQI feed is not currently loaded.`
      : "";

    if (!hasForecast || usAqi === null) {
      return {
        id: "rec-daily-commuting",
        category: "daily_commuting",
        title: hi ? "दैनिक आवागमन तैयारी" : "Daily Commute Readiness",
        action: hi
          ? `${distanceDesc} की यात्रा के लिए यातायात और स्थानीय AQI ताज़ा होने तक पहले से वैकल्पिक बंद वाहन/मास्क तैयार रखें।`
          : `Keep enclosed transit or respirator options ready for your ${distanceDesc} routine until live AQI loads.`,
        whyRecommended: hi
          ? "लाइव पर्यावरण रीडिंग अनुपलब्ध है, इसलिए सुरक्षात्मक यात्रा योजना उपयोगी रहती है।"
          : "Live air-quality telemetry is currently unavailable, making precautionary commute planning prudent.",
        supportingEvidence: `${distanceDesc}, ${daysPerWeek}d/wk.${workplaceClause}`,
        dataSource: sourceLabel,
        timeWindow: hi ? "यात्रा के घंटे (ताज़ा जांच प्रतीक्षित)" : "Commute hours (pending fresh feed)",
        expectedBenefit: hi
          ? "अनिश्चित प्रदूषण स्थितियों में अचानक जोखिम से बचाव।"
          : "Avoids unexpected particulate exposure while air-quality data refreshes.",
        limitations: hi
          ? "लाइव मॉडल रीडिंग उपलब्ध न होने के कारण वर्तमान घंटे के जोखिम की पुष्टि नहीं की जा सकी।"
          : "Current hourly exposure intensity cannot be verified until live modeled data is available.",
        priority: "medium",
        quantified: false,
      };
    }

    return {
      id: "rec-daily-commuting",
      category: "daily_commuting",
      title: highExposureCommute
        ? hi
          ? "बंद परिवहन और N95 सुरक्षा अपनाएं"
          : "Switch Open-Air Commute to Enclosed Protection"
        : hi
          ? "संतुलित दैनिक आवागमन समय"
          : "Optimize Daily Commute Timing",
      action: highExposureCommute
        ? hi
          ? `आपकी ${distanceDesc} यात्रा में खुले वाहन के बजाय मेट्रो/बंद वाहन चुनें या अच्छी फिटिंग वाला N95/FFP2 मास्क पहनें।`
          : `For your ${distanceDesc} commute, prioritize enclosed metro/AC transit or remote work instead of open-air exposure; wear a well-fitted N95/FFP2 if travel is essential.`
        : usAqi >= 101
          ? hi
            ? `${distanceDesc} यात्रा को व्यस्त ट्रैफिक घंटों से दूर रखें और संभव होने पर बंद वाहन में यात्रा करें।`
            : `Travel during lower-traffic windows along your ${distanceDesc} route and keep vehicle windows closed with recirculation.`
          : hi
            ? `आपकी ${distanceDesc} यात्रा (${daysPerWeek} दिन/सप्ताह) वर्तमान मध्यम/संतोषजनक AQI के अनुकूल है; व्यस्त सड़कों से बचें।`
            : `Your ${distanceDesc} commute (${daysPerWeek} days/wk) fits current conditions; still avoid prolonged idling in heavy traffic corridors.`,
      whyRecommended: highExposureCommute
        ? hi
          ? `वर्तमान मॉडल्ड US AQI (${usAqi}${pm25 !== null ? `, PM2.5 ${pm25.toFixed(1)} µg/m³` : ""}) खुले में सांस लेने के जोखिम को बढ़ाता है।`
          : `Current modeled US AQI (${usAqi}${pm25 !== null ? `, PM2.5 ${pm25.toFixed(1)} µg/m³` : ""}) increases fine particulate inhalation during open-air travel.`
        : hi
          ? `यात्रा दूरी, सप्ताह के ${daysPerWeek} दिन और घरेलू प्राथमिकता के आधार पर सुझाया गया।`
          : `Tailored to your ${daysPerWeek}-day weekly schedule, commute mode, and ${activeLocation.name} conditions.`,
      supportingEvidence: `${activeLocation.name} US AQI ${usAqi} (${aqiBand.band?.labelEn ?? "Modeled"})${staleTag}; ${distanceDesc}.${workplaceClause}`,
      dataSource: sourceLabel,
      timeWindow: practicalWindowStr ?? (hi ? "कार्यकाल यात्रा घंटे" : "Primary commute hours"),
      expectedBenefit: highExposureCommute
        ? hi
          ? "सड़क किनारे के उच्च PM2.5 और वाहन धुएं के संपर्क में संभावित कमी।"
          : "Helps reduce direct roadside particulate and tailpipe inhalation during commute."
        : hi
          ? "दैनिक यात्रा में अनावश्यक ट्रैफिक-हॉटस्पॉट जोखिम कम करता है।"
          : "Reduces avoidable traffic-corridor exposure across routine workdays.",
      limitations: hi
        ? "सड़क-स्तर की सूक्ष्म हवा क्षेत्रीय CAMS ग्रिड मॉडल से भिन्न हो सकती है; यह चिकित्सा सलाह नहीं है।"
        : "Street-level roadside concentrations can exceed regional CAMS grid averages; not medical advice.",
      priority: highExposureCommute || usAqi >= 151 ? "high" : "medium",
      quantified: false,
    };
  })();

  // 2. Sustainable Transport Alternatives
  const altMode = chooseAlternativeMode(currentMode, usAqi, effectiveRoundTripKm);
  const commuteAltComparison =
    altMode && effectiveRoundTripKm > 0 && daysPerWeek > 0
      ? compareTransportScenarios({
          baseline: {
            mode: currentMode,
            roundTripDistanceKm: effectiveRoundTripKm,
            travelDaysPerWeek: daysPerWeek,
            workingWeeksPerYear: weeksPerYear,
            occupancy:
              currentMode === "carpool"
                ? Math.max(2, profile.vehicleOccupancy ?? 2)
                : profile.vehicleOccupancy ?? 1,
          },
          alternative: {
            mode: altMode,
            roundTripDistanceKm: effectiveRoundTripKm,
            travelDaysPerWeek: daysPerWeek,
            workingWeeksPerYear: weeksPerYear,
            occupancy: 1,
          },
        })
      : null;

  const sustainRec: PersonalizedRecommendation = (() => {
    if (
      commuteAltComparison &&
      !commuteAltComparison.isNegativeSavings &&
      commuteAltComparison.avoidedAnnualKgCo2e > 0
    ) {
      const pctText =
        commuteAltComparison.percentageChange !== null
          ? ` (${commuteAltComparison.percentageChange.toFixed(1)}%)`
          : "";
      const basisNote = hi
        ? `${effectiveRoundTripKm} किमी/दिन राउंड-ट्रिप (${distanceBasis === "one_way" ? "एक-तरफा से दोगुना" : "सीधा राउंड-ट्रिप"}) × ${daysPerWeek} दिन × ${weeksPerYear} सप्ताह`
        : `${effectiveRoundTripKm} km/day round-trip (${distanceBasis === "one_way" ? "2× stated one-way" : "stated round-trip"}) × ${daysPerWeek}d/wk × ${weeksPerYear} wks`;
      return {
        id: "rec-sustainable-transport",
        category: "sustainable_transport_alternatives",
        title: hi
          ? `स्थायी विकल्प: ${commuteAltComparison.alternative.factor.labelHi}`
          : `Low-Emission Shift: Switch to ${commuteAltComparison.alternative.factor.labelEn}`,
        action: hi
          ? `अपनी ${commuteAltComparison.baseline.factor.labelHi} यात्रा का कुछ हिस्सा या नियमित रूप से ${commuteAltComparison.alternative.factor.labelHi} में बदलें।`
          : `Shift regular commutes from ${commuteAltComparison.baseline.factor.labelEn} to ${commuteAltComparison.alternative.factor.labelEn}${profile.budgetTier === "free" ? " using existing transit routes" : ""}.`,
        whyRecommended: hi
          ? `प्रति यात्री परिचालन उत्सर्जन कारक (${commuteAltComparison.alternative.factor.numericalFactorKgCo2e} vs ${commuteAltComparison.baseline.factor.numericalFactorKgCo2e} ${commuteAltComparison.baseline.factor.unit}) काफी कम है।`
          : `Substantially lower operational per-passenger factor (${commuteAltComparison.alternative.factor.numericalFactorKgCo2e} vs ${commuteAltComparison.baseline.factor.numericalFactorKgCo2e} ${commuteAltComparison.baseline.factor.unit}).`,
        supportingEvidence: basisNote,
        dataSource: `${commuteAltComparison.baseline.factor.sourceTitle} & ${commuteAltComparison.alternative.factor.sourceTitle}`,
        timeWindow: hi ? `${daysPerWeek} यात्रा दिन/सप्ताह` : `${daysPerWeek} commute days/week`,
        expectedBenefit: hi
          ? `अनुमानित वार्षिक परिचालन उत्सर्जन बचत: ${commuteAltComparison.avoidedAnnualKgCo2e.toFixed(1)} kg CO2e${pctText}।`
          : `Estimated annual operational emissions reduction: ${commuteAltComparison.avoidedAnnualKgCo2e.toFixed(1)} kg CO2e${pctText}.`,
        limitations: hi
          ? "यह केवल परिचालन टेलपाइप/विद्युत उत्सर्जन (CO2e) अनुमान है, न कि जीवनचक्र उत्सर्जन या मापी गई स्थानीय हवा में सुधार।"
          : "Operational tailpipe/Scope-2 estimate only (not full lifecycle emissions, measured ambient AQI drop, or health outcome).",
        priority: "medium",
        quantified: true,
      };
    }

    return {
      id: "rec-sustainable-transport",
      category: "sustainable_transport_alternatives",
      title: hi ? "निम्न-उत्सर्जन यात्रा बनाए रखें" : "Maintain Low-Emission Commute Footprint",
      action: hi
        ? "आपकी वर्तमान यात्रा प्रणाली पहले से कम-उत्सर्जन श्रेणी में है; नियमित वाहन जांच या सप्ताह में एक दिन रिमोट कार्य बनाए रखें।"
        : `Your current routine (${effectiveRoundTripKm} km/day, ${daysPerWeek}d/wk) already avoids high solo tailpipe factors; combine errands to trim leftover trips.`,
      whyRecommended: hi
        ? "मौजूदा कम-कार्बन परिवहन विकल्प को बनाए रखने से अनावश्यक उत्सर्जन नहीं बढ़ता।"
        : "No higher-saving modeled switch beats your current zero/low-tailpipe baseline under these conditions.",
      supportingEvidence: hi
        ? `आधार मोड: ${currentMode}, दूरी आधार: ${effectiveRoundTripKm} किमी/दिन।`
        : `Baseline mode ${currentMode}, effective distance ${effectiveRoundTripKm} km/day.`,
      dataSource: "VayuWise Verified Emission Factor Registry (v1)",
      timeWindow: hi ? "साप्ताहिक यात्रा कार्यक्रम" : "Weekly travel pattern",
      expectedBenefit: hi
        ? "निम्न परिचालन कार्बन फुटप्रिंट बना रहता है (कोई अतिरिक्त मात्रात्मक बचत दावा नहीं)।"
        : "Sustains low operational CO2e baseline (no artificial numeric reduction claimed).",
      limitations: hi
        ? "अतिरिक्त उत्सर्जन बचत की गणना नहीं की गई क्योंकि कोई प्रमाणित कम-उत्सर्जन प्रतिस्थापन आवश्यक नहीं था।"
        : "Impact not quantified further where baseline is already low/zero-emission or AQI advises against open-air switches.",
      priority: "low",
      quantified: false,
    };
  })();

  // 3. Outdoor Activity Scheduling
  const outdoorRec: PersonalizedRecommendation = (() => {
    const actLabel = activityLabel(profile.preferredOutdoorActivity, locale);
    const indoorsOnly =
      profile.preferredOutdoorActivity === "none_indoors" ||
      profile.outdoorPreference === "mostly_indoors";
    const sensitive = ctx.householdContext.hasVulnerableMembers;
    const blockThreshold = sensitive ? 101 : 151;
    const pollutedOutdoor = usAqi !== null && usAqi >= blockThreshold;

    if (!hasForecast || !forecastSummary24 || !lowerWindows) {
      return {
        id: "rec-outdoor-scheduling",
        category: "outdoor_activity_scheduling",
        title: hi ? "बाहरी गतिविधि अनुसूची" : "Outdoor Activity Scheduling",
        action: hi
          ? `${actLabel} को तब तक हल्का या घर के भीतर रखें जब तक 24-घंटे का AQI पूर्वानुमान उपलब्ध न हो जाए।`
          : `Keep ${actLabel} flexible or indoors until 24h–48h modeled AQI forecast windows are available.`,
        whyRecommended: hi
          ? "बिना प्रति घंटा पूर्वानुमान डेटा के कम-प्रदूषण समय विंडो का अनुमान नहीं लगाया जा सकता।"
          : "Hourly exposure windows cannot be identified when forecast time series data is missing.",
        supportingEvidence: `${weatherMeta.summary}`,
        dataSource: sourceLabel,
        timeWindow: hi ? "डेटा उपलब्धता लंबित" : "Pending forecast availability",
        expectedBenefit: hi
          ? "अपुष्ट घंटों में बाहरी प्रदूषण जोखिम से बचाता है।"
          : "Prevents relying on unverified assumptions about outdoor hourly air quality.",
        limitations: hi
          ? "मौसम/प्रदूषण पूर्वानुमान अनुपलब्ध होने से विशिष्ट घंटे का सुझाव नहीं दिया जा सका।"
          : "No hourly forecast window available; schedule cannot be tuned to modeled dispersion troughs yet.",
        priority: "medium",
        quantified: false,
      };
    }

    if (indoorsOnly) {
      return {
        id: "rec-outdoor-scheduling",
        category: "outdoor_activity_scheduling",
        title: hi ? "इनडोर-प्राथमिक गतिविधि योजना" : "Indoor-First Activity Routine",
        action: hi
          ? "आपकी प्राथमिकता के अनुसार योग, स्ट्रेचिंग या घर के भीतर हल्के व्यायाम को प्राथमिकता दें।"
          : "Focus physical exercise indoors (mobility, strength, stretching) consistent with your indoor routine preference.",
        whyRecommended: hi
          ? "आपकी प्रोफ़ाइल और बाहरी जोखिम को देखते हुए अनावश्यक बाहरी सांस-दर बढ़ाने से बचना बेहतर है।"
          : "Honors your indoor preference while minimizing fine particulate inhalation rate outdoors.",
        supportingEvidence: `US AQI ${usAqi ?? "N/A"}${staleTag}. ${weatherMeta.summary}`,
        dataSource: sourceLabel,
        timeWindow: practicalWindowStr ?? (hi ? "दिन के व्यावहारिक घंटे" : "Daytime active hours"),
        expectedBenefit: hi
          ? "उच्च श्वसन दर के दौरान बाहरी PM2.5 अंतर्ग्रहण से बचाव।"
          : "Avoids elevated minute-ventilation intake of ambient particulates outdoors.",
        limitations: hi
          ? "यह बाहरी मॉडल्ड पूर्वानुमान पर आधारित है, न कि इनडोर माप या चिकित्सा निर्देश पर।"
          : "Modeled outdoor forecast only; not a measurement of indoor room air or medical directive.",
        priority: pollutedOutdoor ? "high" : "low",
        quantified: false,
      };
    }

    const windowMsg = practicalWindowStr
      ? hi
        ? `अपेक्षाकृत कम-प्रदूषण दिन की विंडो (${practicalWindowStr})`
        : `Relatively lower daytime window (${practicalWindowStr})`
      : hi
        ? "कोई कम-प्रदूषण दिन की विंडो नहीं"
        : "No low-AQI daytime window in horizon";

    return {
      id: "rec-outdoor-scheduling",
      category: "outdoor_activity_scheduling",
      title: pollutedOutdoor
        ? hi
          ? `${actLabel} को इनडोर स्थानांतरित करें`
          : `Shift ${actLabel.replace(/^[a-z]/, (c) => c.toUpperCase())} Indoors Today`
        : hi
          ? `अपेक्षाकृत कम-प्रदूषण अवधि में ${actLabel}`
          : `Schedule ${actLabel.replace(/^[a-z]/, (c) => c.toUpperCase())} in Lower-AQI Window`,
      action:
        pollutedOutdoor || !lowerWindows.practicalWindow
          ? hi
            ? `${actLabel} को घर के भीतर हल्की कसरत से बदलें; केवल अति आवश्यक कामों के लिए बाहर निकलें।`
            : `Move strenuous ${actLabel} indoors today; postpone vigorous outdoor exertion even during brief dips.`
          : hi
            ? `${practicalWindowStr} के आसपास ${actLabel} की योजना बनाएं (औसत मॉडल्ड US AQI ~${lowerWindows.practicalWindow.averageUsAqi}) और मुख्य सड़कों से दूर रहें।`
            : `Aim ${actLabel} around ${practicalWindowStr} (modeled avg US AQI ~${lowerWindows.practicalWindow.averageUsAqi}) away from heavy road traffic.`,
      whyRecommended: sensitive
        ? hi
          ? `परिवार में संवेदनशील/बच्चे या वरिष्ठ सदस्य होने के कारण ${blockThreshold}+ AQI पर अतिरिक्त सावधानी आवश्यक है।`
          : `Protective ${blockThreshold} US AQI threshold applies for households with children, seniors, or respiratory sensitivity opt-in.`
        : hi
          ? "मॉडल्ड 48-घंटे की श्रृंखला में व्यस्त या सुबह-शाम की तुलना में अपेक्षाकृत कम सांद्रता वाले दिन के घंटे चुने गए हैं।"
          : "Selects daytime hours with relatively lower modeled concentration in the 48h Open-Meteo horizon.",
      supportingEvidence: `${windowMsg}; 24h peak US AQI ${forecastSummary24.highestPoint?.usAqi ?? "N/A"}${staleTag}. ${weatherMeta.summary}`,
      dataSource: sourceLabel,
      timeWindow: practicalWindowStr ?? (hi ? "आगामी 24–48 घंटे (सभी सक्रिय घंटे ऊंचे)" : "Next 24–48h (daytime hours elevated)"),
      expectedBenefit: hi
        ? "उच्चतम प्रदूषण शिखर के दौरान तीव्र बाहरी सांस-दर से बचाव में सहायक।"
        : "Helps avoid peak ambient concentration hours during vigorous breathing.",
      limitations: hi
        ? "अपेक्षाकृत कम-प्रदूषण अवधि का अर्थ 'पूर्णतः सुरक्षित हवा' की गारंटी नहीं है; यह केवल मॉडल्ड पूर्वानुमान तुलना है।"
        : "A relatively lower-exposure window is NOT a guarantee of safe air; modeled hourly comparison only.",
      priority: pollutedOutdoor ? "high" : "medium",
      quantified: false,
    };
  })();

  // 4. Indoor Environmental Habits
  const indoorRec: PersonalizedRecommendation = (() => {
    const ventText = ventilationLabel(profile.ventilationPreference, locale);
    const keepSealed =
      profile.ventilationPreference === "keep_sealed_high_aqi" ||
      (usAqi !== null && usAqi >= 151);

    const cookingStep =
      profile.cookingPractice === "solid_fuel_nearby"
        ? hi
          ? "खाना बनाते समय धुआं तुरंत बाहर निकालें और पास के बायोमास धुएं से खिड़कियां सील रखें।"
          : "Vent active cooking fumes briefly, then keep exterior gaps sealed against nearby biomass smoke."
        : profile.cookingPractice === "lpg_gas" || profile.cookingPractice === "mixed"
          ? hi
            ? "केवल खाना पकाने के दौरान किचन चिमनी/एग्जॉस्ट चलाएं, उसके तुरंत बाद बंद करें ताकि बाहर की प्रदूषित हवा भीतर न खिंचे।"
            : "Run range exhaust strictly while cooking to vent PM2.5/NO2, then switch off so outside haze isn't pulled indoors."
          : hi
            ? "इलेक्ट्रिक/इंडक्शन खाना पकाना घर के भीतर PM2.5 कम रखता है; सूखे झाड़ू के बजाय गीला पोंछा उपयोग करें।"
            : "Electric/induction cooking avoids combustion NO2 indoors; pair with damp mopping instead of dry sweeping.";

    return {
      id: "rec-indoor-habits",
      category: "indoor_environmental_habits",
      title: profile.hasHepaPurifier
        ? hi
          ? "HEPA और स्रोत-नियंत्रण समन्वय"
          : "Coordinate HEPA Filtration & Source Control"
        : hi
          ? "बजट-अनुकूल इनडोर स्वच्छ हवा आदतें"
          : "Practical Indoor Source & Ventilation Habits",
      action: profile.hasHepaPurifier
        ? hi
          ? `${keepSealed ? "उच्च AQI पर खिड़कियां बंद रखकर" : `${ventText} के साथ`} मुख्य लिविंग/बेडरूम में HEPA प्यूरीफायर लगातार मध्यम गति पर चलाएं। ${cookingStep}`
          : `${keepSealed ? "Keep exterior openings sealed while outdoor haze stays elevated and run your HEPA unit continuously in occupied rooms." : `Pair ${ventText} with HEPA filtration.`} ${cookingStep}`
        : hi
          ? `${keepSealed ? "उच्च बाहरी AQI के समय खिड़कियां सील रखें" : `${ventText} अपनाएं`} और अगरबत्ती/मोमबत्ती से बचें। ${cookingStep}`
          : `${keepSealed ? "Keep exterior windows/doors sealed during elevated haze," : `Use ${ventText},`} avoid incense/candles, and ${cookingStep.charAt(0).toLowerCase()}${cookingStep.slice(1)}`,
      whyRecommended: hi
        ? `आपकी इनडोर सेटिंग (${profile.hasHepaPurifier ? "HEPA उपलब्ध" : "HEPA रहित"}, बजट: ${profile.budgetTier}, खाना पकाना: ${profile.cookingPractice ?? "lpg_gas"}) के अनुरूप।`
        : `Adapted to your home setup (${profile.hasHepaPurifier ? "HEPA available" : "no HEPA listed"}, cooking: ${profile.cookingPractice ?? "lpg_gas"}, budget: ${profile.budgetTier}).`,
      supportingEvidence: `${activeLocation.name} ambient US AQI ${usAqi ?? "unavailable"}; ${profile.hasHepaPurifier ? "HEPA configured" : "source-control & timing focus"}.`,
      dataSource: hi
        ? "US EPA इनडोर गाइड + Open-Meteo बाहरी संदर्भ"
        : "US EPA Indoor Air Guidance + Open-Meteo Ambient Reference",
      timeWindow: keepSealed
        ? hi
          ? "पूरा दिन (कम बाहरी AQI होने तक बंद)"
          : "Continuous sealing until ambient haze subsides"
        : practicalWindowStr ?? (hi ? "दोपहर के हल्के वेंटिलेशन के दौरान 10–15 मिनट" : "10–15 min during calmer midday dispersion"),
      expectedBenefit: hi
        ? "घर के भीतर खाना पकाने के धुएं और बाहरी कणों के प्रवेश को सीमित करने में मदद करता है।"
        : "Reduces indoor combustion spikes and unwanted ambient particle infiltration.",
      limitations: hi
        ? "महत्वपूर्ण: बाहरी US AQI आपके कमरे की वास्तविक इनडोर हवा को नहीं मापता; कमरे की हवा बिना इनडोर सेंसर के अप्रमाणित रहती है।"
        : "Important: Ambient outdoor US AQI does NOT represent measured indoor room air quality; indoor monitors would be needed for room-level readings.",
      priority: keepSealed ? "high" : "medium",
      quantified: false,
    };
  })();

  // 5. Pollution Exposure Reduction
  const exposureRec: PersonalizedRecommendation = (() => {
    const vulnerableList: string[] = [];
    if (profile.childrenCount > 0) vulnerableList.push(hi ? `${profile.childrenCount} बच्चे` : `${profile.childrenCount} child(ren)`);
    if (profile.seniorsCount > 0) vulnerableList.push(hi ? `${profile.seniorsCount} वरिष्ठ` : `${profile.seniorsCount} senior(s)`);
    if (ctx.healthProtectionConsiderations.sensitivityOptIn) {
      vulnerableList.push(hi ? "श्वसन संवेदनशीलता प्राथमिकता" : "respiratory caution opt-in");
    }

    const domPollutant = forecast?.dominantPollutant
      ? `${forecast.dominantPollutant.toUpperCase()} (${forecast.dominantPollutantReason ?? ""})`.trim()
      : hi
        ? "सूक्ष्म कण (PM2.5)"
        : "Fine particulates (PM2.5)";

    const workplaceNote =
      workplaceName && workplaceUsAqi !== null && usAqi !== null && workplaceUsAqi > usAqi
        ? hi
          ? ` ध्यान दें: आपके कार्यस्थल ${workplaceName} का AQI (${workplaceUsAqi}) घर (${usAqi}) से अधिक है।`
          : ` Note: Workplace city ${workplaceName} (${workplaceUsAqi}) currently reads higher than home (${usAqi}).`
        : "";

    return {
      id: "rec-exposure-reduction",
      category: "pollution_exposure_reduction",
      title: hi
        ? "व्यक्तिगत प्रदूषण संपर्क न्यूनीकरण"
        : "Household Pollution Exposure Protection",
      action:
        usAqi !== null && usAqi >= 151
          ? hi
            ? `सभी आवश्यक कामों को एक साथ समेटें, भीड़भाड़ वाली सड़कों से बचें, और ${profile.budgetTier === "investment" ? "प्रमाणित N95/FFP2 मास्क व HEPA उपयोग करें" : "बिना-लागत स्रोत नियंत्रण व अच्छी फिटिंग वाले N95 मास्क को प्राथमिकता दें"}।${workplaceNote}`
            : `Batch essential trips to cut total outdoor dwell time, stay off busy arterial intersections, and ${profile.budgetTier === "investment" ? "use fitted N95/FFP2 + indoor HEPA zones" : "rely on zero-cost trip timing and a snug N95/FFP2 respirator"}.${workplaceNote}`
          : hi
            ? `दैनिक शेड्यूल (${profile.workScheduleMode ?? "onsite"}) के साथ मुख्य प्रदूषक रुझानों पर नज़र रखें और शाम/सुबह के ट्रैफिक पीक से बचें।${workplaceNote}`
            : `Keep checking hourly AQI before heading out around your ${profile.workScheduleMode ?? "onsite"} routine and avoid heavy rush-hour plumes.${workplaceNote}`,
      whyRecommended:
        vulnerableList.length > 0
          ? hi
            ? `घर की प्राथमिकता (${vulnerableList.join(", ")}) कम AQI सीमा पर सुरक्षात्मक सावधानी की मांग करती है।`
            : `Household profile (${vulnerableList.join(", ")}) applies conservative particulate caution at lower AQI thresholds.`
          : hi
            ? `बजट (${profile.budgetTier}) और वर्तमान प्रमुख प्रदूषक स्थिति के अनुसार व्यावहारिक सुरक्षा।`
            : `Balances practical exposure reduction within your ${profile.budgetTier.replace("_", " ")} budget preference.`,
      supportingEvidence: `${domPollutant}; ${activeLocation.name} US AQI ${usAqi ?? "unavailable"}${staleTag}.`,
      dataSource: sourceLabel,
      timeWindow: hi ? "पूरा दिन (पीक घंटों पर विशेष ध्यान)" : "All day (extra caution during peak hours)",
      expectedBenefit: hi
        ? "व्यस्त सड़कों व संचय-समय पर संचयी PM2.5 संपर्क कम करने में सहायक।"
        : "Helps limit cumulative fine particulate intake across daily home-to-work routines.",
      limitations: hi
        ? "केवल पर्यावरण तैयारी मार्गदर्शन — चिकित्सीय सलाह या स्वास्थ्य परिणाम की गारंटी नहीं। लक्षण दिखने पर डॉक्टर से सलाह लें।"
        : "Environmental preparedness guidance only — NOT medical advice or guaranteed health improvement. Consult a clinician for symptoms.",
      priority: usAqi !== null && usAqi >= 101 ? "high" : "medium",
      quantified: false,
    };
  })();

  const dataAvailabilityNotice = !hasForecast
    ? hi
      ? "लाइव पर्यावरण डेटा अनुपलब्ध है। अनुशंसाएं केवल सुरक्षित सामान्य तैयारियों और आपकी प्रोफ़ाइल पर आधारित हैं।"
      : "Environmental telemetry is currently unavailable; recommendations stay conservative without inventing live AQI readings."
    : isStale
      ? hi
        ? "चेतावनी: प्रदर्शित पर्यावरण पूर्वानुमान पुराना हो सकता है। ताज़ा निर्णय लेने से पहले रीफ़्रेश करें।"
        : "Notice: Displayed environmental forecast data is stale; refresh telemetry before finalizing outdoor timing."
      : hi
        ? "सभी सुझाव Open-Meteo मॉडल्ड क्षेत्रीय पूर्वानुमान (मापे गए स्टेशन या इनडोर सेंसर नहीं) और सत्यापित परिवहन कारकों पर आधारित हैं।"
        : "All guidance relies on modeled regional Open-Meteo forecasts (not measured station or indoor air monitors) and verified transport factors.";

  return {
    locationSummary: {
      cityName: activeLocation.name,
      region: activeLocation.region,
      targetType: profile.preferredForecastLocation ?? "home",
      workplaceCityName: workplaceName,
      workplaceUsAqi,
      usAqi,
      pm25UgM3: pm25,
      severityLabel: hasForecast
        ? locale === "hi"
          ? (aqiBand.band?.labelHi ?? "अनुपलब्ध")
          : (aqiBand.band?.labelEn ?? "Unavailable")
        : hi
          ? "अनुपलब्ध"
          : "Unavailable",
      dataSourceType,
      freshnessStatus,
      isStale,
      fetchedAtIso: forecast?.provenance.fetchedAtIso ?? null,
      weatherAvailable: weatherMeta.available,
      weatherSummary: weatherMeta.summary,
    },
    completeness,
    recommendations: [
      commuteRec,
      outdoorRec,
      indoorRec,
      exposureRec,
      sustainRec,
    ],
    dataAvailabilityNotice,
  };
}
