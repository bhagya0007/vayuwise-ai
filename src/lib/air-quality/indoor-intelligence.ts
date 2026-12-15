import {
  classifyUsAqi,
  findRelativelyLowerExposureWindows,
  formatWindowRangeInTz,
  summarizeForecast,
} from "@/lib/air-quality/intelligence";
import type { PersonalizedWeatherConditionInput } from "@/lib/personalization/recommendations";
import type {
  AirQualityForecast,
  BudgetTier,
  CookingPractice,
  FamilyProfile,
  HepaFiltrationGuidanceReport,
  IndoorAirIntelligenceBundle,
  IndoorDailyActionItem,
  IndoorPollutionSourceKey,
  IndoorSourceAssessmentItem,
  Locale,
  RoomSizeCategory,
  VentilationDecision,
  VentilationIntelligenceReport,
  VentilationPreference,
} from "@/types/domain";

export const ALL_INDOOR_POLLUTION_SOURCES: readonly IndoorPollutionSourceKey[] = [
  "cooking_emissions",
  "dust_accumulation",
  "poor_ventilation",
  "outdoor_infiltration",
  "incense_candles_combustion",
  "lack_of_filtration",
  "cleaning_household_activity",
] as const;

export interface IndoorIntelligenceInput {
  forecast: AirQualityForecast | null;
  profile?: Pick<
    FamilyProfile,
    | "hasHepaPurifier"
    | "canCrossVentilate"
    | "ventilationPreference"
    | "cookingPractice"
    | "budgetTier"
    | "childrenCount"
    | "seniorsCount"
    | "hasRespiratorySensitivity"
    | "sensitivityOptIn"
  >;
  selectedSources?: IndoorPollutionSourceKey[];
  roomFocus?: "whole_home" | "bedroom" | "kitchen" | "living_room" | "study_work";
  roomSize?: RoomSizeCategory;
  cookingStyle?: CookingPractice;
  budgetTier?: BudgetTier;
  hasPurifier?: boolean;
  ventilationPreference?: VentilationPreference;
  weather?: PersonalizedWeatherConditionInput | null;
  locale?: Locale;
}

/**
 * Infers initially relevant household sources from profile settings and outdoor AQI
 * without assuming every pollution source exists in every home.
 */
export function deriveInitialIndoorSources(params: {
  cookingStyle: CookingPractice;
  canCrossVentilate: boolean;
  hasPurifier: boolean;
  ambientUsAqi: number | null;
}): IndoorPollutionSourceKey[] {
  const active: IndoorPollutionSourceKey[] = [];
  if (params.cookingStyle !== "electric_induction") {
    active.push("cooking_emissions");
  }
  if (!params.canCrossVentilate) {
    active.push("poor_ventilation");
  }
  if (params.ambientUsAqi !== null && params.ambientUsAqi >= 101) {
    active.push("outdoor_infiltration");
  }
  if (!params.hasPurifier) {
    active.push("lack_of_filtration");
  }
  return active;
}

/**
 * Deterministically evaluates the 7 indoor pollution source categories based strictly
 * on household-confirmed selections, kitchen/equipment inputs, and modeled ambient conditions.
 */
export function assessIndoorPollutionSources(params: {
  selectedSources: readonly IndoorPollutionSourceKey[];
  cookingStyle: CookingPractice;
  canCrossVentilate: boolean;
  hasPurifier: boolean;
  ambientUsAqi: number | null;
  ambientPm25: number | null;
  locale: Locale;
}): IndoorSourceAssessmentItem[] {
  const selectedSet = new Set(params.selectedSources);
  const hi = params.locale === "hi";
  const usAqi = params.ambientUsAqi;
  const highOutdoor = usAqi !== null && usAqi >= 151;
  const moderateOutdoor = usAqi !== null && usAqi >= 101 && usAqi < 151;

  const meta: Record<
    IndoorPollutionSourceKey,
    {
      labelEn: string;
      labelHi: string;
      pollutants: string[];
      relevance: "high" | "moderate" | "low";
      reasonEn: string;
      reasonHi: string;
      hintEn: string;
      hintHi: string;
    }
  > = {
    cooking_emissions: {
      labelEn: "Cooking Emissions",
      labelHi: "खाना पकाने का धुआं",
      pollutants:
        params.cookingStyle === "electric_induction"
          ? ["PM2.5 (cooking aerosols)", "Steam"]
          : ["PM2.5", "NO2", "CO"],
      relevance: selectedSet.has("cooking_emissions")
        ? params.cookingStyle === "solid_fuel_nearby"
          ? "high"
          : params.cookingStyle === "electric_induction"
            ? "moderate"
            : "high"
        : "low",
      reasonEn: selectedSet.has("cooking_emissions")
        ? `Selected for household (${params.cookingStyle.replace(/_/g, " ")}); high-heat frying and open gas burners release sharp PM2.5 and NO2 spikes.`
        : "Not marked active in this household; kitchen source impact stays limited unless high-heat frying rises.",
      reasonHi: selectedSet.has("cooking_emissions")
        ? `घर के लिए चयनित (${params.cookingStyle}); तेज आंच पर तलने और गैस बर्नर से कमरे में PM2.5 और NO2 तेजी से बढ़ते हैं।`
        : "वर्तमान में सक्रिय स्रोत के रूप में चयनित नहीं; सामान्य उपयोग पर असर सीमित माना गया।",
      hintEn:
        "Use kitchen chimney/range exhaust only during active cooking and place lids on pots.",
      hintHi:
        "केवल खाना पकाते समय चिमनी/एग्जॉस्ट चलाएं और बर्तनों पर ढक्कन रखें।",
    },
    dust_accumulation: {
      labelEn: "Dust Accumulation",
      labelHi: "धूल का संचय",
      pollutants: ["PM10", "Resuspended settled particles"],
      relevance: selectedSet.has("dust_accumulation") ? "high" : "low",
      reasonEn: selectedSet.has("dust_accumulation")
        ? "Confirmed by household; accumulated floor, fabric, and shelf dust resuspends into breathing zones during movement."
        : "Not identified as a primary issue in your household setup.",
      reasonHi: selectedSet.has("dust_accumulation")
        ? "घर के लिए चयनित; फर्श, परदों और सतहों की धूल चलने-फिरने से फिर हवा में घुलती है।"
        : "आपकी घर की प्राथमिकताओं में प्रमुख स्रोत के रूप में चयनित नहीं।",
      hintEn: "Replace dry broom sweeping with damp microfiber mopping and wet wiping.",
      hintHi: "सूखे झाड़ू के बजाय गीले माइक्रोफ़ाइबर पोंछे से सफाई करें।",
    },
    poor_ventilation: {
      labelEn: "Poor Ventilation",
      labelHi: "कम वेंटिलेशन / वायु प्रवाह",
      pollutants: ["Indoor CO2 buildup", "Trapped VOCs", "Moisture"],
      relevance:
        selectedSet.has("poor_ventilation") || !params.canCrossVentilate
          ? "high"
          : "moderate",
      reasonEn:
        selectedSet.has("poor_ventilation") || !params.canCrossVentilate
          ? "Limited cross-ventilation traps indoor emissions longer between clean-air refresh intervals."
          : "Cross-ventilation capability is available when outdoor AQI drops safely enough to brief-air.",
      reasonHi:
        selectedSet.has("poor_ventilation") || !params.canCrossVentilate
          ? "सीमित क्रॉस-वेंटिलेशन के कारण भीतर उत्पन्न कण व गैसें अधिक समय तक कमरे में टिकती हैं।"
          : "बाहरी हवा सुधरने पर क्रॉस-वेंटिलेशन का विकल्प उपलब्ध है।",
      hintEn:
        "Coordinate brief daytime cross-breeze strictly with lower outdoor AQI slots rather than stale closed buildup.",
      hintHi:
        "कम बाहरी AQI अवधि में ही संक्षिप्त क्रॉस-वेंटिलेशन करें।",
    },
    outdoor_infiltration: {
      labelEn: "Outdoor Pollution Entering Indoors",
      labelHi: "बाहरी प्रदूषण का प्रवेश",
      pollutants: ["Ambient PM2.5", "Roadside NO2", "Dust"],
      relevance:
        highOutdoor || (selectedSet.has("outdoor_infiltration") && moderateOutdoor)
          ? "high"
          : selectedSet.has("outdoor_infiltration") || moderateOutdoor
            ? "moderate"
            : "low",
      reasonEn:
        usAqi !== null
          ? `Modeled outdoor US AQI is ${usAqi}${params.ambientPm25 !== null ? ` (PM2.5 ${params.ambientPm25.toFixed(1)} µg/m³)` : ""}; window gaps and continuous exhaust depressurization pull ambient haze inside.`
          : selectedSet.has("outdoor_infiltration")
            ? "Selected by household; live outdoor telemetry unavailable, so perimeter sealing during traffic peaks remains helpful."
            : "Outdoor air quality telemetry unavailable to gauge ambient infiltration pressure.",
      reasonHi:
        usAqi !== null
          ? `बाहरी मॉडल्ड US AQI ${usAqi}${params.ambientPm25 !== null ? ` (PM2.5 ${params.ambientPm25.toFixed(1)} µg/m³)` : ""} है; दरारों और अनावश्यक एग्जॉस्ट से बाहरी धुंध भीतर खिंचती है।`
          : selectedSet.has("outdoor_infiltration")
            ? "घर द्वारा चयनित; बाहरी लाइव डेटा अनुपलब्ध है इसलिए व्यस्त समय में सील रखें।"
            : "बाहरी डेटा अनुपलब्ध होने से प्रवेश दबाव की पुष्टि नहीं हो सकी।",
      hintEn:
        "Add simple rubber/foam door sweeps and turn off non-kitchen exhaust fans during unhealthy outdoor haze.",
      hintHi:
        "दरवाजों के नीचे रबर/फोम सील लगाएं और खाना न बनाते समय एग्जॉस्ट पंखे बंद रखें।",
    },
    incense_candles_combustion: {
      labelEn: "Incense, Candles & Indoor Combustion",
      labelHi: "अगरबत्ती, मोमबत्ती व इनडोर दहन",
      pollutants: ["Ultrafine smoke PM2.5", "VOCs", "CO"],
      relevance: selectedSet.has("incense_candles_combustion") ? "high" : "low",
      reasonEn: selectedSet.has("incense_candles_combustion")
        ? "Marked present; burning incense, dhoop, candles, or mosquito coils creates concentrated indoor fine-particle spikes inside closed rooms."
        : "Not marked active in this household — keep combustion-free habits in living and sleeping zones.",
      reasonHi: selectedSet.has("incense_candles_combustion")
        ? "सक्रिय के रूप में चयनित; बंद कमरे में अगरबत्ती, धूप, मोमबत्ती या कॉइल से PM2.5 तुरंत बहुत बढ़ जाता है।"
        : "इस घर में सक्रिय स्रोत नहीं — कमरों को धूम्र-रहित बनाए रखें।",
      hintEn:
        "Switch to smokeless fragrance or electric LED alternatives rather than burning indoors.",
      hintHi:
        "कमरे में जलाने वाले उत्पादों के बजाय धुआं-रहित विकल्प अपनाएं।",
    },
    lack_of_filtration: {
      labelEn: "Filtration Availability",
      labelHi: "फ़िल्ट्रेशन की उपलब्धता",
      pollutants: ["Suspended PM2.5", "Allergens"],
      relevance: !params.hasPurifier
        ? highOutdoor || selectedSet.has("lack_of_filtration")
          ? "high"
          : "moderate"
        : selectedSet.has("lack_of_filtration")
          ? "moderate"
          : "low",
      reasonEn: params.hasPurifier
        ? selectedSet.has("lack_of_filtration")
          ? "HEPA purifier is available, but flagged for placement/filter upkeep review."
          : "Mechanical HEPA filtration is available to support the active clean-air room."
        : "No mechanical HEPA air cleaner configured; indoor PM2.5 control depends primarily on source removal and sealing.",
      reasonHi: params.hasPurifier
        ? selectedSet.has("lack_of_filtration")
          ? "HEPA प्यूरीफ़ायर उपलब्ध है, लेकिन रखरखाव या स्थान की जांच चिह्नित है।"
          : "मैकेनिकल HEPA फ़िल्ट्रेशन सक्रिय कमरे में उपलब्ध है।"
        : "कोई HEPA फ़िल्टर उपलब्ध नहीं; सुरक्षा मुख्यतः धुआं रोकने और सीलिंग पर निर्भर है।",
      hintEn: params.hasPurifier
        ? "Inspect pre-filter weekly and close bedroom doors while running the purifier."
        : "Focus on zero-cost source elimination first; avoid unverified ozone-emitting ionizers.",
      hintHi: params.hasPurifier
        ? "प्री-फ़िल्टर नियमित साफ करें और प्यूरीफ़ायर चलाते समय कमरे का दरवाजा बंद रखें।"
        : "पहले शून्य-खर्च धुआं नियंत्रण अपनाएं और ओज़ोन उपकरणों से बचें।",
    },
    cleaning_household_activity: {
      labelEn: "Cleaning & Household Activity",
      labelHi: "सफाई और घरेलू गतिविधियाँ",
      pollutants: ["Coarse PM10", "Chemical spray aerosols", "VOCs"],
      relevance: selectedSet.has("cleaning_household_activity") ? "high" : "low",
      reasonEn: selectedSet.has("cleaning_household_activity")
        ? "Marked present; harsh chemical sprays, aerosolized cleaners, and vigorous dry dusting temporarily elevate indoor particulates and irritants."
        : "Not selected as a current household issue; prefer unscented liquid cleaners over pump/aerosol sprays.",
      reasonHi: selectedSet.has("cleaning_household_activity")
        ? "चयनित; तेज स्प्रे क्लीनर और सूखी झाड़-पोंछ से कमरे में एरोसोल और धूल कण अस्थायी रूप से बढ़ जाते हैं।"
        : "वर्तमान घरेलू चिंता के रूप में चयनित नहीं; सामान्यतः हल्के लिक्विड क्लीनर ही बेहतर हैं।",
      hintEn:
        "Use fragrance-free diluted liquid cleaners applied onto damp cloths rather than air-misting sprays.",
      hintHi:
        "हवा में स्प्रे करने के बजाय गीले कपड़े पर हल्का बिना-गंध क्लीनर उपयोग करें।",
    },
  };

  return ALL_INDOOR_POLLUTION_SOURCES.map((key) => {
    const item = meta[key];
    return {
      key,
      label: hi ? item.labelHi : item.labelEn,
      selectedByHousehold: selectedSet.has(key),
      relevanceLevel: item.relevance,
      primaryPollutants: item.pollutants,
      reasoning: hi ? item.reasonHi : item.reasonEn,
      mitigationHint: hi ? item.hintHi : item.hintEn,
    };
  });
}

/**
 * Evaluates whether outdoor cross-ventilation helps or hurts right now using
 * Open-Meteo hourly forecast windows, rising-trend checks, household preferences, and optional weather.
 */
export function evaluateVentilationOpportunities(params: {
  forecast: AirQualityForecast | null;
  profile?: IndoorIntelligenceInput["profile"];
  ventilationPreference?: VentilationPreference;
  weather?: PersonalizedWeatherConditionInput | null;
  locale: Locale;
}): VentilationIntelligenceReport {
  const hi = params.locale === "hi";
  const forecast = params.forecast;
  const ventPref =
    params.ventilationPreference ??
    params.profile?.ventilationPreference ??
    "lower_aqi_windows";
  const isVulnerable = Boolean(
    (params.profile?.childrenCount ?? 0) > 0 ||
      (params.profile?.seniorsCount ?? 0) > 0 ||
      (params.profile?.sensitivityOptIn && params.profile?.hasRespiratorySensitivity)
  );

  const weatherNote =
    params.weather &&
    (typeof params.weather.windSpeedKmh === "number" ||
      typeof params.weather.temperatureC === "number")
      ? hi
        ? `प्रदत्त मौसम संदर्भ: ${typeof params.weather.temperatureC === "number" ? `${params.weather.temperatureC.toFixed(1)}°C` : ""}${typeof params.weather.windSpeedKmh === "number" ? ` · हवा ${params.weather.windSpeedKmh.toFixed(1)} km/h` : ""}`.trim()
        : `Provided meteorological context: ${typeof params.weather.temperatureC === "number" ? `${params.weather.temperatureC.toFixed(1)}°C` : ""}${typeof params.weather.windSpeedKmh === "number" ? ` · Wind ${params.weather.windSpeedKmh.toFixed(1)} km/h` : ""}`.trim()
      : hi
        ? "मौसम/पवन गति Open-Meteo एयर क्वालिटी एंडपॉइंट में उपलब्ध नहीं है; मूल्यांकन केवल मॉडल्ड प्रदूषक डेटा पर आधारित है।"
        : "Wind speed/temperature telemetry is not returned by Open-Meteo's air-quality endpoint; evaluation relies strictly on modeled pollutant trends.";

  const alternativesClosed = hi
    ? [
        "खाना पकाते समय केवल स्टव के ऊपर का चिमनी/एग्जॉस्ट चलाएं, बाद में तुरंत बंद करें।",
        "बाहरी दरवाजों व खिड़कियों के निचले अंतराल पर ड्राफ्ट-सीलिंग लगाएं।",
        "यदि उपलब्ध हो तो बंद कमरे में मैकेनिकल HEPA प्यूरीफ़ायर चलाएं और गीला पोंछा लगाएं।",
      ]
    : [
        "Run kitchen range exhaust strictly during active cooking, then switch off so outside haze isn't drawn inside.",
        "Seal exterior window/door bottom gaps with simple foam tape or cloth draft stoppers.",
        "Keep a closed breathing-zone room using mechanical HEPA filtration (if available) and damp surface cleaning.",
      ];

  const hasForecast = Boolean(
    forecast && forecast.provenance.dataSourceType !== "unavailable"
  );
  const usAqi = hasForecast ? (forecast?.current.usAqi ?? null) : null;

  if (!hasForecast || !forecast || usAqi === null) {
    return {
      decision: "unknown_missing_data",
      headline: hi
        ? "बाहरी डेटा अनुपलब्ध — खिड़कियां खोलने की पुष्टि नहीं हो सकी"
        : "Outdoor telemetry unavailable — keep ventilation conservative",
      openingWindowsBeneficial: false,
      recommendedWindow: null,
      windowAverageUsAqi: null,
      worseningWarning: null,
      whyCounterproductive: hi
        ? "जब वर्तमान बाहरी AQI डेटा उपलब्ध न हो, तो खिड़कियां खोलने से अनदेखा स्मॉग या सड़क धुआं कमरे में आ सकता है।"
        : "Without verified ambient AQI readings, opening exterior windows risks drawing unmonitored particulate pollution inside.",
      alternativesWhenAdvisedClosed: alternativesClosed,
      meteorologicalNote: weatherNote,
      dataStatusNote: hi
        ? "Open-Meteo पूर्वानुमान अनुपलब्ध है — केवल सुरक्षित स्रोत-नियंत्रण दिखाया जा रहा है।"
        : "Open-Meteo forecast unavailable; refusing to invent safe ventilation hours.",
      isStale: Boolean(forecast?.provenance.isStale),
      isMissingData: true,
    };
  }

  const isStale = Boolean(forecast.provenance.isStale);
  const tz = forecast.location.timezone || "UTC";
  const summary24 = summarizeForecast(forecast.hourly, 24);
  const lowerWindows = findRelativelyLowerExposureWindows(forecast.hourly, 2, 48, {
    timezone: tz,
  });

  const practical = lowerWindows.practicalWindow;
  const formattedPractical = practical
    ? formatWindowRangeInTz(practical.startIso, practical.endIso, tz, true)
    : null;

  const worseningWarning =
    summary24.trend === "rising" ||
    (summary24.highestPoint !== null && summary24.highestPoint.usAqi >= Math.max(151, usAqi + 25))
      ? hi
        ? `बाहरी प्रदूषण बढ़ने का अनुमान (24 घंटे शिखर ~US AQI ${summary24.highestPoint?.usAqi ?? usAqi}); शाम/रात्रि शिखर से पहले खिड़कियां बंद कर दें।`
        : `Outdoor AQI is projected to worsen (24h peak ~US AQI ${summary24.highestPoint?.usAqi ?? usAqi}); shut windows before rising plume hours arrive.`
      : null;

  const avoidThreshold = isVulnerable ? 101 : 151;
  const blockedByHighAmbient =
    usAqi >= avoidThreshold ||
    ventPref === "keep_sealed_high_aqi" && usAqi >= 101;

  let decision: VentilationDecision;
  let openingWindowsBeneficial = false;
  let headline: string;
  let whyCounterproductive: string;

  if (blockedByHighAmbient || !practical) {
    decision = "avoid_opening_windows";
    openingWindowsBeneficial = false;
    headline = hi
      ? "खिड़कियां खोलने से बचें — बाहरी प्रदूषण स्तर उच्च है"
      : "Avoid sustained window opening — ambient air elevates indoor haze";
    whyCounterproductive = hi
      ? `वर्तमान मॉडल्ड US AQI ${usAqi} है। ऐसे समय में या देर रात/तड़के की ठंडी हवा को "ताज़ा" मानकर खिड़कियां खोलने से सूक्ष्म PM2.5 तेजी से भीतर प्रवेश करता है।`
      : `Current modeled US AQI is ${usAqi}. Opening windows now — or assuming late-night/early-morning air is clean — counterproductively floods rooms with fine particulate matter.`;
  } else if (usAqi <= 50 && ventPref !== "keep_sealed_high_aqi") {
    decision = "brief_window_feasible";
    openingWindowsBeneficial = true;
    headline = hi
      ? `अपेक्षाकृत कम बाहरी प्रदूषण अवधि में संक्षिप्त क्रॉस-वेंटिलेशन उपयुक्त (${formattedPractical})`
      : `Brief daytime cross-ventilation feasible around ${formattedPractical}`;
    whyCounterproductive = hi
      ? "वर्तमान AQI कम होने पर भी व्यस्त ट्रैफिक के समय या जब सड़क पर धुआं दिखे तो खिड़कियां बंद रखें।"
      : "Even on moderate days, opening windows facing idling traffic or burning waste stays counterproductive.";
  } else {
    decision = "caution_short_vent";
    openingWindowsBeneficial = Boolean(practical && practical.averageUsAqi < avoidThreshold);
    headline = hi
      ? `केवल कम-AQI दिन विंडो (${formattedPractical}) में 10–15 मिनट सावधानीपूर्वक हवा बदलें`
      : `Short 10–15 min ventilation feasible only near ${formattedPractical} (avg US AQI ${practical.averageUsAqi})`;
    whyCounterproductive = hi
      ? "यदि बाहरी AQI अचानक बढ़े या पास में धुआं हो तो लंबी वेंटिलेशन उलटा असर डालती है और HEPA लाभ कम करती है।"
      : "Prolonged open windows during stagnant periods or traffic spikes pull outdoor PM2.5 indoors faster than indoor air settles.";
  }

  return {
    decision,
    headline,
    openingWindowsBeneficial,
    recommendedWindow: formattedPractical,
    windowAverageUsAqi: practical?.averageUsAqi ?? null,
    worseningWarning,
    whyCounterproductive,
    alternativesWhenAdvisedClosed: alternativesClosed,
    meteorologicalNote: weatherNote,
    dataStatusNote: isStale
      ? hi
        ? `चेतावनी: Open-Meteo डेटा (${forecast.provenance.dataSourceType}) पुराना है; रीफ़्रेश के बाद ही वेंटिलेशन निर्णय लें।`
        : `Stale notice: ${forecast.provenance.sourceName} data (${forecast.provenance.dataSourceType}) is stale; refresh telemetry before airing out.`
      : hi
        ? `${forecast.provenance.sourceName} (${forecast.provenance.dataSourceType}) — केवल क्षेत्रीय मॉडल पूर्वानुमान, इनडोर सेंसर नहीं।`
        : `${forecast.provenance.sourceName} (${forecast.provenance.dataSourceType}) — regional modeled series, not measured indoor room readings.`,
    isStale,
    isMissingData: false,
  };
}

/**
 * Generates realistic, non-exaggerated HEPA filtration placement, maintenance,
 * and room-size guidance without fabricating CADR figures or measured removal %.
 */
export function buildHepaFiltrationGuidance(params: {
  roomSize: RoomSizeCategory;
  hasPurifier: boolean;
  budgetTier: BudgetTier;
  ambientUsAqi: number | null;
  locale: Locale;
}): HepaFiltrationGuidanceReport {
  const hi = params.locale === "hi";
  const equipmentStatus = params.hasPurifier
    ? "hepa_present"
    : params.budgetTier === "free"
      ? "no_hepa_budget_free"
      : params.budgetTier === "low_cost"
        ? "no_hepa_low_cost"
        : "no_hepa_investment";

  const roomLabelEn: Record<RoomSizeCategory, string> = {
    compact_bedroom: "compact bedroom (~10–15 m²)",
    medium_living: "standard living/study room (~15–25 m²)",
    open_large_space: "large open living zone (>25 m²)",
  };
  const roomLabelHi: Record<RoomSizeCategory, string> = {
    compact_bedroom: "छोटा शयनकक्ष (~10–15 m²)",
    medium_living: "सामान्य लिविंग/स्टडी कक्ष (~15–25 m²)",
    open_large_space: "बड़ा खुला हॉल (>25 m²)",
  };

  const headline = params.hasPurifier
    ? hi
      ? `${roomLabelHi[params.roomSize]} के लिए HEPA प्यूरीफ़ायर संचालन व रखरखाव`
      : `HEPA placement & maintenance for ${roomLabelEn[params.roomSize]}`
    : hi
      ? `बिना HEPA प्यूरीफ़ायर (${roomLabelHi[params.roomSize]}) के लिए व्यावहारिक विकल्प`
      : `Practical filtration & clean-zone plan without HEPA (${roomLabelEn[params.roomSize]})`;

  const placementGuidance = params.hasPurifier
    ? hi
      ? [
          "यूनिट को दीवार या भारी परदों से कम से कम 30–50 सेमी दूर खुले स्थान में रखें ताकि हवा का संचार बाधित न हो।",
          params.roomSize === "open_large_space"
            ? "बड़े खुले कमरों में एक छोटा प्यूरीफ़ायर पूरे क्षेत्र में कम प्रभावी रहता है — रात में बेडरूम का दरवाजा बंद कर 'क्लीन-एयर रूम' बनाएं।"
            : "शयनकक्ष या उपयोग किए जा रहे कमरे का दरवाजा और खिड़की बंद रखकर प्यूरीफ़ायर लगातार मध्यम गति पर चलाएं।",
        ]
      : [
          "Place the purifier 30–50 cm clear of walls, curtains, and furniture corners so intake and discharge airflow are unobstructed.",
          params.roomSize === "open_large_space"
            ? "A single portable unit struggles in large open halls; close one bedroom door at night to concentrate filtration into one clean-air sleep zone."
            : "Keep exterior doors and windows closed in the target room so filtered air is not immediately diluted by incoming haze.",
        ]
    : hi
      ? [
          "बिना प्यूरीफ़ायर के, सबसे कम धुएं वाले आंतरिक कमरे (जहाँ दरवाजे कम खुलते हों) को सोने के स्वच्छ क्षेत्र के रूप में चिह्नित करें।",
          "यदि बाहरी AQI उच्च है तो खाना पकाने वाले क्षेत्र के दरवाजे बंद रखें ताकि धुआं बेडरूम में न फैले।",
        ]
      : [
          "Designate an interior room with few exterior wall leaks as the household's clean-air rest room during high smog episodes.",
          "Close interior connecting doors while cooking so kitchen aerosols stay localized away from sleeping rooms.",
        ];

  const maintenanceGuidance = params.hasPurifier
    ? hi
      ? [
          "बाहरी जाली / प्री-फ़िल्टर को हर 1–2 सप्ताह में सूखे ब्रश या वैक्यूम से साफ करें; गैर-धोने योग्य True-HEPA पेपर फ़िल्टर को पानी से न धोएं।",
          "निर्माता द्वारा अनुशंसित अवधि (या गहरे रंग/वायु प्रवाह घटने पर) True-HEPA कार्ट्रिज बदलें।",
        ]
      : [
          "Vacuum or wipe the reusable outer mesh pre-filter every 1–2 weeks to maintain airflow; never wash non-washable True HEPA media with water.",
          "Replace the internal True HEPA cartridge on schedule or sooner when dust loading visibly darkens pleats and airflow slows.",
        ]
    : hi
      ? [
          "दरवाजों की सील, खिड़की की जाली और रसोई चिमनी के ग्रीस फ़िल्टर को नियमित साफ रखें ताकि धूल संचय न बढ़े।",
        ]
      : [
          "Inspect window seals, door sweeps, and kitchen hood grease filters regularly so indoor emissions vent efficiently.",
        ];

  const operationBestPractices = hi
    ? [
        "ओज़ोन जनरेटर, UV-ओज़ोन आयनाइज़र या केवल इनडोर पौधों को HEPA का विकल्प न मानें।",
        params.ambientUsAqi !== null && params.ambientUsAqi >= 151
          ? "उच्च बाहरी AQI पर प्यूरीफ़ायर को 'Auto' की बजाय स्थिर मध्यम/उच्च गति पर चलाना अधिक सुसंगत रहता है।"
          : "केवल उच्च प्रदूषण घंटों या खाना पकाने के बाद प्यूरीफ़ायर की गति बढ़ाएं।",
      ]
    : [
        "Avoid ozone-generating air cleaners/ionizers and never treat houseplants as a substitute for mechanical filtration.",
        params.ambientUsAqi !== null && params.ambientUsAqi >= 151
          ? "During Unhealthy outdoor smog, continuous steady medium/high fan speed is generally steadier than intermittent low Auto cycles."
          : "Increase fan speed temporarily after cooking episodes, lowering speed overnight for sleep comfort.",
      ];

  const budgetOptions = hi
    ? params.budgetTier === "free"
      ? [
          "शून्य-लागत: सबसे पहले धुआं स्रोतों (अगरबत्ती, मोमबत्ती, सूखी झाड़ू) को बंद करें और रूम डोर ज़ोनिंग अपनाएं।",
        ]
      : params.budgetTier === "low_cost"
        ? [
            "कम-खर्च: 100–300 रुपये के फोम डोर-ड्राफ्ट सील व माइक्रोफ़ाइबर गीले मॉप से बाहरी रिसाव व धूल घटाएं।",
          ]
        : [
            "निवेश: केवल True-HEPA (बिना ओज़ोन उत्सर्जन वाले) मॉडल चुनें जो आपके कमरे के वास्तविक क्षेत्रफल (m²/sq ft) के अनुरूप हों।",
          ]
    : params.budgetTier === "free"
      ? [
          "Zero-cost path: prioritize closing indoor combustion sources, wet mopping, and isolating clean rooms.",
        ]
      : params.budgetTier === "low_cost"
        ? [
            "Low-cost swaps: foam weather-stripping/door sweeps plus damp microfiber mopping reduce dust infiltration without expensive gear.",
          ]
        : [
            "Equipment option: verify third-party tested mechanical True HEPA specs with zero intentional ozone generation, sized appropriately for your target room area.",
          ];

  return {
    roomSize: params.roomSize,
    equipmentStatus,
    headline,
    placementGuidance,
    maintenanceGuidance,
    operationBestPractices,
    budgetOptions,
    safetyDisclosure: hi
      ? "अस्वीकरण: कोई सटीक CADR संख्या या मापी गई इनडोर PM2.5 प्रतिशत कमी का दावा नहीं किया जाता; वास्तविक कमरा सुधार केवल स्थानीय पार्टिकल सेंसर से मापा जा सकता है।"
      : "Disclosure: VayuWise AI does NOT invent purifier CADR ratings or claim a measured percentage drop in indoor PM2.5 without an indoor particle monitor.",
  };
}

/**
 * Generates deterministic, personalized daily indoor actions where each recommendation
 * carries all 8 structured evidence & limitation fields and qualitative-only benefit claims.
 */
export function buildIndoorDailyActionPlan(params: {
  locationName: string;
  roomFocus: NonNullable<IndoorIntelligenceInput["roomFocus"]>;
  roomSize: RoomSizeCategory;
  cookingStyle: CookingPractice;
  hasPurifier: boolean;
  budgetTier: BudgetTier;
  sources: IndoorSourceAssessmentItem[];
  ventilation: VentilationIntelligenceReport;
  ambientUsAqi: number | null;
  dataSourceLabel: string;
  locale: Locale;
}): IndoorDailyActionItem[] {
  const hi = params.locale === "hi";
  const selectedKeys = new Set(
    params.sources.filter((s) => s.selectedByHousehold).map((s) => s.key)
  );
  const aqiText =
    params.ambientUsAqi !== null
      ? `${params.locationName} US AQI ${params.ambientUsAqi}`
      : hi
        ? `${params.locationName} बाहरी AQI डेटा अनुपलब्ध`
        : `${params.locationName} outdoor AQI unavailable`;

  const commonLimitation = hi
    ? "यह इनडोर कण माप नहीं है; इसे पूरा करने से किसी मापे गए AQI सुधार की गारंटी नहीं मिलती। यह चिकित्सा सलाह नहीं है।"
    : "Not an indoor sensor reading; completing this action does NOT produce a measured indoor AQI guarantee and is not medical advice.";

  const actions: IndoorDailyActionItem[] = [
    {
      id: "act-seal-gaps",
      title: hi
        ? "बाहरी खिड़की-दरवाजों के अंतराल सील करें"
        : "Seal window/door gaps during high outdoor haze",
      instructions: params.ventilation.openingWindowsBeneficial
        ? hi
          ? `केवल ${params.ventilation.recommendedWindow ?? "दिन की अवधि"} में 10–15 मिनट हवा बदलें और शेष समय अंतराल सील रखें।`
          : `Limit window airing strictly to ${params.ventilation.recommendedWindow ?? "the calmer midday slot"} (10–15 min) and seal gaps afterward.`
        : hi
          ? "दरवाजों के निचले अंतराल पर तौलिया/फोम स्ट्रिप रखें और बाहरी खिड़कियां बंद रखें।"
          : "Place simple cloth draft stoppers or foam weather-stripping at exterior door/window gaps while ambient haze stays elevated.",
      reason: params.ventilation.headline,
      relevantSource: "outdoor_infiltration",
      supportingEvidence: `${aqiText}; ${params.ventilation.dataStatusNote}`,
      dataSource: params.dataSourceLabel,
      expectedQualitativeBenefit: hi
        ? "बाहरी धूल और धुएं के कणों का घर में प्रवेश कम करने में सहायक।"
        : "Helps limit ambient particulate infiltration from outdoors.",
      limitations: commonLimitation,
      priority:
        params.ventilation.decision === "avoid_opening_windows" ||
        selectedKeys.has("outdoor_infiltration")
          ? "high"
          : "medium",
    },
  ];

  if (selectedKeys.has("cooking_emissions") || params.roomFocus === "kitchen") {
    actions.push({
      id: "act-cooking-exhaust",
      title: hi
        ? "रसोई एग्जॉस्ट केवल पकाते समय चलाएं"
        : "Run kitchen range exhaust strictly while actively cooking",
      instructions: hi
        ? `स्टव ऑन करने से ठीक पहले चिमनी/एग्जॉस्ट चलाएं, बर्तनों पर ढक्कन रखें (${params.cookingStyle}), और पकाने के बाद तुरंत बंद करें।`
        : `Switch range exhaust/chimney on while actively cooking (${params.cookingStyle.replace(/_/g, " ")}), keep lids on pans, and turn it off promptly afterward so outside smog isn't pulled in.`,
      reason: hi
        ? "बंद घर में तलने और गैस दहन से सबसे तेज इनडोर PM2.5 व NO2 उछाल आता है।"
        : "Cooking emits rapid indoor PM2.5 and NO2 spikes, while left-on exhaust depressurizes rooms and draws ambient haze inside.",
      relevantSource: "cooking_emissions",
      supportingEvidence: `${aqiText}; ${hi ? "चयनित रसोई स्रोत" : "household kitchen source configured"}.`,
      dataSource: "US EPA Indoor Air Guidance + Open-Meteo Ambient Context",
      expectedQualitativeBenefit: hi
        ? "रसोई से शयनकक्ष तक धुएं का फैलाव कम करता है।"
        : "Reduces localized cooking-aerosol buildup and spillover into sleeping rooms.",
      limitations: commonLimitation,
      priority: "high",
    });
  }

  if (
    selectedKeys.has("dust_accumulation") ||
    selectedKeys.has("cleaning_household_activity") ||
    actions.length < 3
  ) {
    actions.push({
      id: "act-damp-mop",
      title: hi
        ? "सूखी झाड़ू की जगह गीला पोंछा अपनाएं"
        : "Damp-mop floors & wipe surfaces instead of dry sweeping",
      instructions: hi
        ? "बिना-गंध हल्के लिक्विड वाले गीले कपड़े/मॉप से सफाई करें और हवा में रासायनिक स्प्रे से बचें।"
        : "Use a damp microfiber cloth or mop rather than dry brooms, and avoid pump/aerosol spray cleaners inside closed rooms.",
      reason: hi
        ? "सूखी झाड़ू व स्प्रे से बैठी हुई धूल (PM10) फिर से सांस के स्तर पर आ जाती है।"
        : "Dry sweeping and chemical misting resuspend coarse dust and irritants directly back into breathing zones.",
      relevantSource: selectedKeys.has("cleaning_household_activity")
        ? "cleaning_household_activity"
        : "dust_accumulation",
      supportingEvidence: `${aqiText}; ${params.roomFocus.replace(/_/g, " ")} routine focus.`,
      dataSource: "US EPA Indoor Guide / NCDC India Clean-Home Advisory",
      expectedQualitativeBenefit: hi
        ? "कमरे के अंदर उड़ने वाली धूल और सतही एलर्जेन में कमी लाता है।"
        : "Lowers indoor dust resuspension and respiratory surface irritants cleanly.",
      limitations: commonLimitation,
      priority:
        selectedKeys.has("dust_accumulation") ||
        selectedKeys.has("cleaning_household_activity")
          ? "high"
          : "medium",
    });
  }

  if (selectedKeys.has("incense_candles_combustion")) {
    actions.push({
      id: "act-zero-combustion",
      title: hi
        ? "अगरबत्ती, धूप व मोमबत्ती बंद करें"
        : "Eliminate indoor incense, dhoop, candles, and smoke coils",
      instructions: hi
        ? "खासकर बंद शयनकक्ष व लिविंग रूम में किसी भी जलने वाली सुगंध या कॉइल के बजाय विद्युत/धुआं-रहित विकल्प अपनाएं।"
        : "Avoid burning incense, dhoop, scented candles, or mosquito coils indoors, especially in closed bedrooms.",
      reason: hi
        ? "सक्रिय दहन स्रोतों के रूप में चिह्नित — धुआं कण बंद स्थान में तेजी से जमा होते हैं।"
        : "Selected as active household combustion source; indoor smoke aerosols accumulate rapidly when windows are closed.",
      relevantSource: "incense_candles_combustion",
      supportingEvidence: `${aqiText}; ${hi ? "घरेलू दहन स्रोत चयनित" : "indoor combustion marked active"}.`,
      dataSource: "US EPA Indoor Guide + NCDC India",
      expectedQualitativeBenefit: hi
        ? "कमरे के भीतर अनावश्यक सूक्ष्म धुआं कणों को सीधे समाप्त करता है।"
        : "Eliminates avoidable fine combustion particles at the indoor source.",
      limitations: commonLimitation,
      priority: "high",
    });
  }

  actions.push({
    id: params.hasPurifier ? "act-hepa-zone" : "act-clean-room-zone",
    title: params.hasPurifier
      ? hi
        ? "स्वच्छ शयनकक्ष में HEPA प्यूरीफ़ायर चलाएं"
        : "Maintain HEPA clean-air sleep/work zone with closed door"
      : hi
        ? "सबसे शांत आंतरिक कमरे को 'स्वच्छ वायु क्षेत्र' बनाएं"
        : "Maintain an isolated low-traffic indoor rest zone",
    instructions: params.hasPurifier
      ? hi
        ? `${params.roomSize === "compact_bedroom" ? "कमरे" : "लक्षित क्षेत्र"} का दरवाजा बंद रखकर HEPA प्यूरीफ़ायर को दीवार से 30–50 सेमी दूर चलाएं और प्री-फ़िल्टर साफ रखें।`
        : `Keep the door closed in your active room (${params.roomSize.replace(/_/g, " ")}), set purifier 30–50 cm from walls, and maintain the pre-filter weekly.`
      : hi
        ? "बाहरी हवा से कम जुड़े कमरे का दरवाजा बंद रखें; धुआं-स्रोत से अलग यह कमरा सोने व बच्चों के लिए प्राथमिकता दें।"
        : "Keep one low-traffic interior room closed off from cooking fumes and high outdoor drafts; budget path avoids ozone gadgets.",
    reason: params.hasPurifier
      ? hi
        ? "सही स्थान व बंद कमरे में मैकेनिकल HEPA निरंतर कण पकड़ने में मदद करता है।"
        : "Mechanical True HEPA performs most consistently inside an enclosed, source-controlled zone."
      : hi
        ? `HEPA प्यूरीफ़ायर न होने (${params.budgetTier}) पर स्रोत अलगाव सबसे व्यावहारिक सुरक्षा है।`
        : `Without HEPA filtration (${params.budgetTier.replace(/_/g, " ")} budget), room isolation limits smoke drift safely.`,
    relevantSource: "lack_of_filtration",
    supportingEvidence: `${aqiText}; ${params.hasPurifier ? "HEPA available" : "No HEPA"} · ${params.budgetTier}.`,
    dataSource: "US EPA Guide to Air Cleaners in the Home",
    expectedQualitativeBenefit: hi
      ? "सोने व अध्ययन के घंटों के लिए अपेक्षाकृत कम धुएं वाला क्षेत्र तैयार करता है।"
      : "Supports a lower-smoke indoor breathing zone without unsupported purifier claims.",
    limitations: commonLimitation,
    priority: params.ambientUsAqi !== null && params.ambientUsAqi >= 151 ? "high" : "medium",
  });

  return actions;
}

/**
 * Top-level entry point combining all 4 deterministic Indoor Air Quality Intelligence
 * pillars cleanly for UI rendering and server Gemini prompt grounding.
 */
export function buildIndoorAirIntelligenceBundle(
  input: IndoorIntelligenceInput
): IndoorAirIntelligenceBundle {
  const locale = input.locale ?? "en";
  const hi = locale === "hi";
  const forecast = input.forecast;
  const hasForecast = Boolean(
    forecast && forecast.provenance.dataSourceType !== "unavailable"
  );
  const ambientUsAqi = hasForecast ? (forecast?.current.usAqi ?? null) : null;
  const ambientPm25 = hasForecast ? (forecast?.current.pollutants.pm25 ?? null) : null;
  const aqiClass = classifyUsAqi(ambientUsAqi);

  const hasPurifier = input.hasPurifier ?? input.profile?.hasHepaPurifier ?? false;
  const canCrossVentilate = input.profile?.canCrossVentilate ?? true;
  const cookingStyle =
    input.cookingStyle ?? input.profile?.cookingPractice ?? "lpg_gas";
  const budgetTier = input.budgetTier ?? input.profile?.budgetTier ?? "low_cost";
  const roomSize = input.roomSize ?? "medium_living";
  const roomFocus = input.roomFocus ?? "whole_home";

  const effectiveSources =
    input.selectedSources ??
    deriveInitialIndoorSources({
      cookingStyle,
      canCrossVentilate,
      hasPurifier,
      ambientUsAqi,
    });

  const locationName =
    forecast?.location.name ?? (hi ? "चयनित शहर" : "Selected City");

  const sourceAssessment = assessIndoorPollutionSources({
    selectedSources: effectiveSources,
    cookingStyle,
    canCrossVentilate,
    hasPurifier,
    ambientUsAqi,
    ambientPm25,
    locale,
  });

  const ventilation = evaluateVentilationOpportunities({
    forecast,
    profile: input.profile,
    ventilationPreference: input.ventilationPreference,
    weather: input.weather,
    locale,
  });

  const hepaGuidance = buildHepaFiltrationGuidance({
    roomSize,
    hasPurifier,
    budgetTier,
    ambientUsAqi,
    locale,
  });

  const dataSourceLabel = hasForecast && forecast
    ? `${forecast.provenance.sourceName} (${forecast.provenance.dataSourceType})`
    : hi
      ? "Open-Meteo डेटा अनुपलब्ध"
      : "Open-Meteo telemetry unavailable";

  const dailyActionPlan = buildIndoorDailyActionPlan({
    locationName,
    roomFocus,
    roomSize,
    cookingStyle,
    hasPurifier,
    budgetTier,
    sources: sourceAssessment,
    ventilation,
    ambientUsAqi,
    dataSourceLabel,
    locale,
  });

  return {
    locationName,
    ambientUsAqi,
    ambientSeverityLabel: hasForecast
      ? hi
        ? (aqiClass.band?.labelHi ?? "अनुपलब्ध")
        : (aqiClass.band?.labelEn ?? "Unavailable")
      : hi
        ? "अनुपलब्ध"
        : "Unavailable",
    sourceAssessment,
    ventilation,
    hepaGuidance,
    dailyActionPlan,
    indoorLimitationNotice: hi
      ? "महत्वपूर्ण अस्वीकरण: इनडोर हवा सीधे मापी नहीं गई है और बाहरी AQI कभी भी घर के भीतर की वास्तविक हवा का माप नहीं है। ये सुझाव Open-Meteo क्षेत्रीय मॉडल और आपके घर की जानकारी पर आधारित हैं; चिकित्सा सलाह नहीं।"
      : "Important disclosure: Actual indoor air quality is NOT measured (no indoor sensor connected), and outdoor US AQI does NOT represent indoor AQI. Guidance adapts Open-Meteo modeled outdoor conditions to your home setup; not medical advice.",
  };
}
