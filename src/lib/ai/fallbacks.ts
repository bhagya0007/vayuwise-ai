import { detectUserIntent } from "@/lib/ai/safety";
import type {
  AiChatResponse,
  AiCommunityPlanResponse,
  AiDailyPlanResponse,
  AiImpactExplainResponse,
  AiIndoorAirResponse,
  AiSustainabilityResponse,
} from "@/lib/ai/schemas";
import type { GeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { formatWindowWithDateAndTz } from "@/lib/air-quality/intelligence";
import type { Locale, TransportComparisonResult } from "@/types/domain";

function buildWindowSummaryLabel(ctx: GeminiAirQualityContext, locale: Locale): string {
  const isHi = locale === "hi";
  const tz = ctx.location.timezone || "UTC";
  if (
    ctx.practicalActivityWindow.available &&
    ctx.practicalActivityWindow.startIso &&
    ctx.practicalActivityWindow.endIso
  ) {
    const formatted = formatWindowWithDateAndTz(
      ctx.practicalActivityWindow.startIso,
      ctx.practicalActivityWindow.endIso,
      tz
    );
    const aqiPart =
      ctx.practicalActivityWindow.averageUsAqi !== null
        ? `${ctx.practicalActivityWindow.averageUsAqi} US AQI`
        : "modeled";
    return isHi
      ? `${formatted} (मॉडल्ड ${aqiPart}; सुरक्षित हवा की गारंटी नहीं)`
      : `${formatted} (modeled ${aqiPart}; relatively lower exposure only — not safe air)`;
  }
  if (
    ctx.relativelyLowerWindow.available &&
    ctx.relativelyLowerWindow.startIso &&
    ctx.relativelyLowerWindow.endIso
  ) {
    const formatted = formatWindowWithDateAndTz(
      ctx.relativelyLowerWindow.startIso,
      ctx.relativelyLowerWindow.endIso,
      tz
    );
    const aqiPart =
      ctx.relativelyLowerWindow.averageUsAqi !== null
        ? `${ctx.relativelyLowerWindow.averageUsAqi} US AQI`
        : "modeled";
    return isHi
      ? `सबसे कम सापेक्ष अवधि ${formatted} (मॉडल्ड ${aqiPart}; अस्वस्थ स्तर — सुरक्षित हवा नहीं)`
      : `Lowest relative window ${formatted} (modeled ${aqiPart}; still elevated — not guaranteed safe air)`;
  }
  return isHi
    ? `दिनभर सतर्क रहें (${tz})`
    : `No lower-exposure window verified (${tz}); minimize outdoor exertion`;
}

/**
 * Deterministic rule-based fallbacks when Gemini is unconfigured or unavailable.
 * Always served with `aiGenerated: false` so UI never mistakes them for Gemini output.
 */
export function buildDeterministicChatFallback(
  ctx: GeminiAirQualityContext,
  locale: Locale,
  message?: string
): AiChatResponse {
  const isHi = locale === "hi";
  const aqiText =
    ctx.current.usAqi !== null ? `${Math.round(ctx.current.usAqi)} US AQI` : "unavailable";
  const intent = detectUserIntent(message ?? "");
  const windowLabel = buildWindowSummaryLabel(ctx, locale);
  const commuteSummary = `${ctx.nonSensitiveProfileSummary.primaryCommute.replace(/_/g, " ")} (${ctx.nonSensitiveProfileSummary.effectiveRoundTripKm} km/day round-trip)`;

  if (intent === "kitchen_cooking") {
    return {
      reply: isHi
        ? `नियम-आधारित रसोई व इनडोर मार्गदर्शन (Gemini AI नहीं): ${ctx.location.name} में बाहरी स्तर ${aqiText} (${ctx.current.severityLabel}) है। खाना पकाते समय ही किचन एग्जॉस्ट या चिमनी चलाएं (ताकि गैस/तड़के का PM2.5 व NO₂ बाहर निकले), बर्तन ढककर/प्रेशर कुकर से पकाएं, और पकाने के बाद एग्जॉस्ट बंद कर दें ताकि बाहरी स्मॉग अंदर न खिंचे।`
        : `Deterministic Rule-Based Cooking Guidance (Not Gemini AI): While ambient ${ctx.location.name} conditions sit at ${aqiText} (${ctx.current.severityLabel}), manage indoor cooking pollution by running a vented kitchen exhaust hood strictly while cooking, covering pots or pressure-cooking to cut simmering smoke, avoiding indoor incense/open flames, and switching exhaust off once clear if outdoor haze is high.`,
      recommendations: [
        {
          id: "det-chat-cook-1",
          category: "kitchen_ventilation",
          title: isHi ? "रसोई धुआं व गैस निकासी" : "Source-Timed Kitchen Exhaust Control",
          suggestedAction: isHi
            ? "केवल खाना पकाते समय किचन एग्जॉस्ट चलाएं, ढक्कन लगाकर पकाएं और बाद में पंखा बंद कर दरारें सील रखें।"
            : "Run kitchen range exhaust strictly during cooking/frying, cover pans to cut aerosol & NO2 buildup, and turn it off afterward during peak outdoor smog.",
          whyItMatters: isHi
            ? "खाना पकाने से घर के अंदर PM2.5 और NO₂ तेजी से बढ़ते हैं जो बाहरी मॉडल से मापे नहीं जाते।"
            : "Cooking generates concentrated indoor PM2.5 and NO2 peaks that exterior satellites do not measure.",
          suggestedTiming: isHi
            ? "खाना पकाने की पूरी अवधि में व उसके 5 मिनट बाद तक"
            : "Throughout active cooking plus 5 minutes after stove shutoff",
          expectedQualitativeBenefit: isHi
            ? "रसोई से लिविंग रूम में फैलने वाले सूक्ष्म कणों और धुएं को कम करने में मदद।"
            : "Helps vent stove smoke and NO2 outdoors without continuously pulling polluted smog indoors.",
          practicalAlternative: isHi
            ? "अधिक धुएं वाले तलने के बजाय स्टीमिंग, प्रेशर कुकिंग या उपलब्ध होने पर इंडक्शन अपनाएं।"
            : "Prefer pressure cooking, steaming, or electric induction over high-heat frying.",
          relativeCost: "low_cost",
          effortLevel: "low",
          caution: isHi
            ? "बाहरी स्मॉग अधिक होने पर लगातार एग्जॉस्ट चलाने से बाहर की धुंध भीतर आ सकती है।"
            : "Leaving exhaust fans running nonstop during high ambient smog pulls unmasked outdoor PM2.5 indoors.",
          sourceIds: ["US_EPA_INDOOR", "WHO_AQG_2021"],
          dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
          whyThisRecommendation: isHi
            ? "रसोई प्रदूषण प्रश्न पर आधारित लक्षित नियम-आधारित सुरक्षा सलाह।"
            : "Targeted cooking-emissions fallback triggered for your kitchen pollution query.",
        },
      ],
      cautions: [
        isHi
          ? "यह नियम-आधारित बैकअप है, Gemini AI उत्तर नहीं। इनडोर AQI सेंसर बिना मापा नहीं गया है।"
          : "Deterministic rule-based guidance (not Gemini AI). Indoor AQI is not measured directly.",
      ],
      sourceIds: ["US_EPA_INDOOR", "WHO_AQG_2021"],
      dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
      whyThisRecommendation: isHi
        ? "खाना पकाने और इनडोर स्रोत नियंत्रण नियमों से तैयार।"
        : "Generated deterministically from kitchen source-control rules and ambient conditions.",
      disclaimer: isHi
        ? "यह चिकित्सीय निदान या उपचार सलाह नहीं है। गंभीर लक्षणों पर डॉक्टर से मिलें।"
        : "Informational environmental guidance only — not medical diagnosis or treatment advice.",
    };
  }

  if (intent === "commute") {
    const high = ctx.deterministicGuidance.healthProtectionPriority;
    return {
      reply: isHi
        ? `नियम-आधारित यात्रा मार्गदर्शन (Gemini AI नहीं): ${ctx.location.name} में वर्तमान स्तर ${aqiText} (${ctx.current.severityLabel}) है। आपके ${commuteSummary} आवागमन के लिए ${high ? "बंद मेट्रो, एसी बस या संभव हो तो रिमोट कार्य चुनें और बाहर अच्छी फिट वाला N95/FFP2 मास्क पहनें" : "मेट्रो, सार्वजनिक बस या कारपूलिंग चुनें"}। सटीक CO₂e बचत देखने के लिए Impact Calculator (/impact) का उपयोग करें।`
        : `Deterministic Rule-Based Commute Guidance (Not Gemini AI): With ${ctx.location.name} at ${aqiText} (${ctx.current.severityLabel}), adjust your ${commuteSummary} trip by ${high ? "choosing enclosed metro rail, AC bus, or remote work over open-road walking/cycling, and wear a snug N95/FFP2 respirator" : "shifting solo driving/two-wheeler trips to metro rail, public bus, or shared carpooling"}. Open /impact for exact deterministic CO2e math.`,
      recommendations: [
        {
          id: "det-chat-commute-1",
          category: "commute_protection",
          title: isHi ? "कम-प्रदूषण व सुरक्षित यात्रा विकल्प" : "Low-Exposure & Lower-Emission Transit Shift",
          suggestedAction: high
            ? isHi
              ? "खुले दुपहिया या साइकिल के बजाय बंद मेट्रो, एसी बस या हाइब्रिड रिमोट कार्य चुनें।"
              : "Prioritize enclosed metro rail, AC bus transit, or hybrid remote work instead of open-air cycling or two-wheeler exposure."
            : isHi
              ? "अकेले वाहन के बजाय मेट्रो, बस या कारपूलिंग चुनकर प्रति-यात्री उत्सर्जन घटाएं।"
              : "Shift solo vehicle commutes to metro rail, public bus, or multi-occupant carpooling.",
          whyItMatters: isHi
            ? "सड़क पर टेलपाइप धुआं क्षेत्रीय मॉडल से अधिक होता है; सही साधन चुनने से स्वास्थ्य व उत्सर्जन दोनों सुधरते हैं।"
            : "Roadside exhaust elevates inhalation near traffic; choosing enclosed transit cuts both exposure and per-trip emissions.",
          suggestedTiming: isHi
            ? `ऑफ-पीक यात्रा का प्रयास करें · ${windowLabel}`
            : `Avoid stagnant peak rush traffic · ${windowLabel}`,
          expectedQualitativeBenefit: isHi
            ? "यात्रा के दौरान कण-श्वसन और प्रति व्यक्ति ईंधन उत्सर्जन कम करने में सहायता।"
            : "Helps reduce in-transit fine particulate intake and per-passenger tailpipe exhaust.",
          practicalAlternative: isHi
            ? "यात्रा बचत गणना के लिए Impact Lab (/impact) में दूरी व वाहन दर्ज करें।"
            : "Run exact mode and distance comparisons inside VayuWise Impact Lab (/impact).",
          relativeCost: "low_cost",
          effortLevel: "low",
          caution: isHi
            ? "सार्वजनिक परिवहन में किराया लागू होता है; उच्च AQI में खुले व्यायाम-कम्यूट से बचें।"
            : "Paid transit fares apply; avoid open-road active cycling during unhealthy AQI.",
          sourceIds: ["US_EPA_AQI", "INDIA_GHG_TRANSPORT"],
          dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
          whyThisRecommendation: isHi
            ? "आवागमन प्रश्न पर आधारित लक्षित नियम-आधारित यात्रा सलाह।"
            : "Targeted transport fallback triggered for your commuting query.",
        },
      ],
      cautions: [
        isHi
          ? "यह नियम-आधारित बैकअप है, Gemini AI उत्तर नहीं।"
          : "This is deterministic rule-based guidance, not a Gemini AI response.",
      ],
      sourceIds: ["US_EPA_AQI", "INDIA_GHG_TRANSPORT", "OPEN_METEO_AQ"],
      dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
      whyThisRecommendation: isHi
        ? "यात्रा प्रोफ़ाइल और वर्तमान वायु गुणवत्ता नियमों से तैयार।"
        : "Generated deterministically from commute profile context and ambient air severity.",
      disclaimer: isHi
        ? "यह चिकित्सीय निदान या उपचार सलाह नहीं है। गंभीर लक्षणों पर डॉक्टर से मिलें।"
        : "Informational environmental guidance only — not medical diagnosis or treatment advice.",
    };
  }

  if (intent === "outdoor_activity") {
    const high = ctx.deterministicGuidance.healthProtectionPriority;
    return {
      reply: isHi
        ? `नियम-आधारित बाहरी गतिविधि मार्गदर्शन (Gemini AI नहीं): ${ctx.location.name} (${aqiText}, ${ctx.current.severityLabel}) के लिए ${windowLabel}। ${high ? "स्तर ऊंचा होने से भारी दौड़ या कसरत घर के अंदर शिफ्ट करें; कम अवधि का अर्थ सुरक्षित हवा नहीं है।" : "केवल हल्की गतिविधि रखें और भारी ट्रैफ़िक सड़कों से दूर रहें; कम AQI पूर्ण सुरक्षा की गारंटी नहीं देता।"}`
        : `Deterministic Rule-Based Outdoor Activity Guidance (Not Gemini AI): For ${ctx.location.name} (${aqiText}, ${ctx.current.severityLabel}), modeled exposure check shows: ${windowLabel}. ${high ? "Because ambient conditions remain unhealthy/elevated, postpone strenuous outdoor workouts indoors and keep any brief errands to that lowest relative window." : "Keep exertion light away from busy roads; remember lower modeled AQI is never a guarantee of clean air."}`,
      recommendations: [
        {
          id: "det-chat-outdoor-1",
          category: "outdoor_exposure",
          title: isHi ? "सापेक्ष कम-संपर्क समय व सावधानी" : "Lowest Relative Exposure Window & Safety",
          suggestedAction: high
            ? isHi
              ? `तेज बाहरी व्यायाम टालें; आवश्यक काम ${windowLabel} में हल्के स्तर पर रखें।`
              : `Move strenuous exercise indoors; schedule brief essential errands during ${windowLabel}.`
            : isHi
              ? `बाहरी काम ${windowLabel} के आसपास रखें और मुख्य सड़कों से बचें।`
              : `Time brief outdoor activity near ${windowLabel} and choose low-traffic streets.`,
          whyItMatters: isHi
            ? "मॉडल्ड अवधि केवल तुलनात्मक सापेक्ष गिरावट दिखाती है, पूर्ण सुरक्षा की गारंटी नहीं देती।"
            : "Hourly forecast comparisons identify relatively lower ambient concentration hours, not guaranteed clean air.",
          suggestedTiming: windowLabel.slice(0, 155),
          expectedQualitativeBenefit: isHi
            ? "पीक स्मॉग घंटों की तुलना में तीव्र कण-संपर्क कम करने में मदद।"
            : "Reduces overlap with peak inversion hours when surface particulates accumulate.",
          practicalAlternative: isHi
            ? "अस्वस्थ AQI में घर के भीतर योग, स्ट्रेचिंग या हल्का व्यायाम चुनें।"
            : "Substitute outdoor cardio with indoor mobility, yoga, or home workouts on unhealthy days.",
          relativeCost: "free",
          effortLevel: "low",
          caution: isHi
            ? "कम मॉडल्ड AQI अवधि भी सड़क के किनारे ट्रैफ़िक में सुरक्षित हवा की गारंटी नहीं देती।"
            : "Relatively lower modeled AQI does not mean safe air; street-level pollution near traffic stays higher.",
          sourceIds: ["OPEN_METEO_AQ", "WHO_AQG_2021", "US_EPA_AQI"],
          dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
          whyThisRecommendation: isHi
            ? "बाहरी गतिविधि प्रश्न और समय-विंडो डेटा पर आधारित नियम-आधारित मार्गदर्शन।"
            : "Targeted outdoor-exposure fallback using modeled forecast timing and timezone.",
        },
      ],
      cautions: [
        isHi
          ? "यह नियम-आधारित बैकअप है, Gemini AI उत्तर नहीं।"
          : "This is deterministic rule-based guidance, not a Gemini AI response.",
      ],
      sourceIds: ["OPEN_METEO_AQ", "WHO_AQG_2021", "US_EPA_AQI"],
      dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
      whyThisRecommendation: isHi
        ? "प्रति घंटा मॉडल्ड पूर्वानुमान और सुरक्षा नियमों से तैयार।"
        : "Generated deterministically from hourly modeled forecast windows and safety policies.",
      disclaimer: isHi
        ? "यह चिकित्सीय निदान या उपचार सलाह नहीं है। गंभीर लक्षणों पर डॉक्टर से मिलें।"
        : "Informational environmental guidance only — not medical diagnosis or treatment advice.",
    };
  }

  return {
    reply: isHi
      ? `नियम-आधारित मार्गदर्शन (Gemini AI नहीं): ${ctx.location.name} में वर्तमान मॉडल्ड स्तर ${aqiText} (${ctx.current.severityLabel}) है। ${ctx.deterministicGuidance.headline}। ${ctx.deterministicGuidance.recommendedPrimaryAction}`
      : `Deterministic Rule-Based Guidance (Not Gemini AI): Current modeled air quality in ${ctx.location.name} is ${aqiText} (${ctx.current.severityLabel}). ${ctx.deterministicGuidance.headline}. ${ctx.deterministicGuidance.recommendedPrimaryAction}`,
    recommendations: [
      {
        id: "det-chat-1",
        category: "health_protection",
        title: isHi ? "प्राथमिक सुरक्षा कदम" : "Primary Protection Step",
        suggestedAction: ctx.deterministicGuidance.recommendedPrimaryAction,
        whyItMatters: isHi
          ? "मॉडल्ड कण स्तर और घरेलू संवेदनशीलता के आधार पर नियम-आधारित सुरक्षा।"
          : "Rule-based precaution grounded in current modeled particulate severity and household profile.",
        suggestedTiming: windowLabel.slice(0, 155),
        expectedQualitativeBenefit: isHi
          ? "तीव्र कण-संपर्क कम करने में मदद।"
          : "Helps reduce acute respiratory particulate exposure.",
        practicalAlternative: isHi
          ? "इनडोर गतिविधियां और बंद सार्वजनिक परिवहन चुनें।"
          : "Choose indoor alternatives and enclosed metro/bus transit.",
        relativeCost: "free",
        effortLevel: "low",
        caution:
          ctx.provenance.staleWarning ??
          (isHi
            ? "क्षेत्रीय मॉडल मान स्थानीय सड़क प्रदूषण से भिन्न हो सकते हैं।"
            : "Regional modeled data may differ from street-level traffic pollution."),
        sourceIds: ["WHO_AQG_2021", "US_EPA_AQI"],
        dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
        whyThisRecommendation: isHi
          ? "Gemini उपलब्ध न होने पर भी सुरक्षित नियम-आधारित मार्गदर्शन।"
          : "Deterministic baseline shown because live Gemini AI is not active.",
      },
    ],
    cautions: [
      isHi
        ? "यह नियम-आधारित बैकअप है, Gemini AI उत्तर नहीं।"
        : "This is deterministic rule-based guidance, not a Gemini AI response.",
    ],
    sourceIds: ["WHO_AQG_2021", "US_EPA_AQI", "OPEN_METEO_AQ"],
    dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
    whyThisRecommendation: isHi
      ? "सर्वर पर उपलब्ध पर्यावरणीय डेटा और सुरक्षा नियमों से तैयार।"
      : "Generated deterministically from server air quality context and public-health rules.",
    disclaimer: isHi
      ? "यह चिकित्सीय निदान या उपचार सलाह नहीं है। गंभीर लक्षणों पर डॉक्टर से मिलें।"
      : "Informational environmental guidance only — not medical diagnosis or treatment advice.",
  };
}

export function buildDeterministicDailyPlanFallback(
  ctx: GeminiAirQualityContext,
  locale: Locale,
  scheduleNote?: string
): AiDailyPlanResponse {
  const high = ctx.deterministicGuidance.healthProtectionPriority;
  const isHi = locale === "hi";
  const basis = `${ctx.location.name} · ${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`;
  const cleanedSchedule = scheduleNote?.trim();
  const scheduleSnippet = cleanedSchedule ? cleanedSchedule.slice(0, 110) : "";
  const windowLabel = buildWindowSummaryLabel(ctx, locale).slice(0, 150);

  const morningFocusMatch = cleanedSchedule
    ? /(morning|school|office|commute|0?[6-9]|1[0-1]|am|सुबह|स्कूल|ऑफिस)/i.test(
        cleanedSchedule
      )
    : false;
  const eveningFocusMatch = cleanedSchedule
    ? /(evening|gym|workout|run|dinner|0?[5-9]\s*pm|1[7-9]|2[0-2]|शाम|जिम)/i.test(
        cleanedSchedule
      )
    : false;

  const scheduleAddonEn = scheduleSnippet
    ? ` Around your schedule ("${scheduleSnippet}"):`
    : "";
  const scheduleAddonHi = scheduleSnippet
    ? ` आपके शेड्यूल ("${scheduleSnippet}") के अनुसार:`
    : "";

  const basePersonalization = `${ctx.nonSensitiveProfileSummary.householdSize} ${isHi ? "सदस्य" : "household members"} · ${ctx.nonSensitiveProfileSummary.primaryCommute} (${ctx.nonSensitiveProfileSummary.effectiveRoundTripKm} km/day)`;
  const personalizationBasis = (
    scheduleSnippet
      ? `${basePersonalization} · ${scheduleSnippet}`
      : basePersonalization
  ).slice(0, 215);

  return {
    headline: scheduleSnippet
      ? `${ctx.deterministicGuidance.headline} (${scheduleSnippet.slice(0, 48)})`
      : ctx.deterministicGuidance.headline,
    healthProtectionPriority: high,
    dataBasis: basis,
    personalizationBasis,
    slots: [
      {
        window: "early_morning",
        timeRange: "06:00 – 08:30",
        title: isHi ? "सुबह इनडोर शुरुआत" : "Indoors-First Morning Start",
        whatToDo: isHi
          ? high
            ? `${morningFocusMatch ? scheduleAddonHi + " " : ""}सुबह के इनवर्जन धुंध में खिड़कियां बंद रखें और व्यायाम घर के अंदर करें।`
            : `${morningFocusMatch ? scheduleAddonHi + " " : ""}निकलने से पहले प्रति घंटा धुंध जांचें और शांत गलियों को चुनें।`
          : high
            ? `${morningFocusMatch ? scheduleAddonEn + " " : ""}Keep windows closed during early inversion haze and stretch or exercise indoors.`
            : `${morningFocusMatch ? scheduleAddonEn + " " : ""}Check hourly haze before stepping out and prefer lower-traffic streets.`,
        whenToDoIt: isHi ? "06:00 – 08:30 स्थानीय समय" : "06:00 – 08:30 local time",
        whyRecommended: isHi
          ? "सुबह की ठंडी हवा सतही प्रदूषकों को जमीन के पास रोके रखती है।"
          : "Cold early-morning inversion commonly traps surface particulates.",
        expectedBenefit: isHi
          ? "सुबह के उच्च कण-संपर्क से बचाव में सहायता।"
          : "Avoids peak morning particulate inhalation.",
        alternativeAction: isHi
          ? "सुबह जल्दी बाहर जाना जरूरी हो तो अच्छी फिट वाला N95/FFP2 मास्क पहनें।"
          : "Wear a well-fitted N95/FFP2 respirator if early outdoor travel is unavoidable.",
        healthPriority: high,
        caution: isHi
          ? "सुबह की ठंडक स्वच्छ हवा का संकेत नहीं है।"
          : "Lower morning chill does not mean clean air.",
        sourceIds: ["WHO_AQG_2021", "US_EPA_AQI"],
        whyThisRecommendation: isHi
          ? "स्थानीय AQI गंभीरता पर आधारित सुबह की इनवर्जन सावधानी।"
          : "Rule-based inversion precaution grounded in local AQI severity.",
      },
      {
        window: "morning_commute",
        timeRange: "08:30 – 10:30",
        title: isHi ? "शेड्यूल व सुरक्षित आवागमन" : "Scheduled Commute Protection",
        whatToDo: isHi
          ? high
            ? `${scheduleSnippet ? scheduleAddonHi + " " : ""}खुली साइकिल या दुपहिया के बजाय बंद मेट्रो, एसी बस या संभव हो तो रिमोट कार्य चुनें।`
            : `${scheduleSnippet ? scheduleAddonHi + " " : ""}उत्सर्जन व संपर्क घटाने के लिए मेट्रो, बस या कारपूल अपनाएं।`
          : high
            ? `${scheduleSnippet ? scheduleAddonEn + " " : ""}Choose enclosed metro/AC bus or remote flexibility instead of open-road two-wheeler/cycling.`
            : `${scheduleSnippet ? scheduleAddonEn + " " : ""}Use metro, public bus, or shared carpooling to lower corridor exposure and emissions.`,
        whenToDoIt: morningFocusMatch && scheduleSnippet
          ? (isHi ? `आपके सुबह के शेड्यूल के समय (${scheduleSnippet.slice(0, 60)})` : `Morning schedule (${scheduleSnippet.slice(0, 60)})`)
          : isHi
            ? "सुबह आवागमन अवधि"
            : "Morning commute hours",
        whyRecommended: isHi
          ? "अस्वस्थ AQI में खुले आवागमन से अधिक स्वास्थ्य सुरक्षा आवश्यक है।"
          : "Health protection takes priority over open-road active transit during elevated AQI.",
        expectedBenefit: isHi
          ? "सड़क किनारे टेलपाइप धुएं और धूल का श्वसन घटता है।"
          : "Limits roadside tailpipe and brake-dust exposure.",
        alternativeAction: isHi
          ? "यात्रा अवधि कम करने के लिए काम एक साथ निपटाएं।"
          : "Batch errands to minimize road dwell time.",
        healthPriority: high,
        caution: isHi
          ? "स्कूल या ऑफिस ड्रॉप जोन के पास वाहन निष्क्रिय खड़ा न रखें।"
          : "Avoid idling at school or office drop-off zones.",
        sourceIds: ["US_EPA_AQI", "MOHFW_INDIA"],
        whyThisRecommendation: isHi
          ? "पीक ट्रैफ़िक में बंद ट्रांज़िट को प्राथमिकता देता है।"
          : "Prioritizes enclosed transit aligned with your stated routine.",
      },
      {
        window: "midday",
        timeRange: "12:00 – 15:00",
        title: isHi ? "दोपहर सापेक्ष फैलाव समय" : "Midday Dispersion & Errand Window",
        whatToDo: isHi
          ? `${high ? "गैर-जरूरी बाहरी श्रम टालें; आवश्यक काम केवल सापेक्ष कम अवधि में करें।" : "सापेक्ष फैलाव सुधार पर हल्के बाहरी काम निपटाएं।"} (${windowLabel})`
          : `${high ? "Keep outdoor exertion light; handle strictly necessary errands near relatively lower hours." : "Handle brief essential outdoor errands if dispersion improves; keep exertion light."} (${windowLabel})`,
        whenToDoIt: windowLabel,
        whyRecommended: isHi
          ? "दिन के तापमान से प्रदूषकों का मिश्रण प्रायः सुबह की तुलना में थोड़ा बेहतर होता है।"
          : "Daytime solar mixing often disperses surface haze better than dawn inversion.",
        expectedBenefit: isHi
          ? "सुबह-शाम की पीक स्मॉग अवधि से टकराव कम होता है।"
          : "Reduces overlap with stagnant morning/evening peaks.",
        alternativeAction: isHi
          ? "यदि पूर्वानुमान अस्वस्थ रहे तो काम ऑनलाइन या इनडोर रखें।"
          : "If forecast remains unhealthy, keep activities indoors.",
        healthPriority: high,
        caution: isHi
          ? "सापेक्ष कम AQI अवधि भी सुरक्षित हवा की गारंटी नहीं देती।"
          : "Relatively lower AQI never guarantees safe outdoor air.",
        sourceIds: ["OPEN_METEO_AQ", "US_EPA_AQI"],
        whyThisRecommendation: isHi
          ? "सुरक्षा की झूठी गारंटी दिए बिना मॉडल्ड समय दर्शाता है।"
          : "Reflects modeled intraday dispersion trend without promising safe air.",
      },
      {
        window: "afternoon",
        timeRange: "15:00 – 17:30",
        title: isHi ? "इनडोर वेंटिलेशन निर्णय" : "Targeted Indoor Refresh",
        whatToDo: isHi
          ? high
            ? "बाहरी दरवाजे सील रखें और उपलब्ध होने पर HEPA फ़िल्ट्रेशन व गीला पोंछा उपयोग करें।"
            : "केवल दृश्य धुंध साफ होने पर 15 मिनट क्रॉस-वेंटिलेशन करें।"
          : high
            ? "Keep exterior doors sealed and rely on HEPA filtration and damp-mopping if available."
            : "Cross-ventilate briefly for 15 minutes only if ambient AQI is lower and haze clears.",
        whenToDoIt: isHi ? "दोपहर बाद" : "Mid-afternoon",
        whyRecommended: isHi
          ? "इनडोर CO₂ जमाव और बाहरी स्मॉग प्रवेश के बीच संतुलन।"
          : "Balances indoor CO2 buildup against outdoor particulate infiltration.",
        expectedBenefit: isHi
          ? "घर के रहने वाले कमरों में कण जमाव कम रहता है।"
          : "Maintains cleaner indoor living spaces.",
        alternativeAction: isHi
          ? "सूखी झाड़ू के बजाय गीला पोंछा लगाएं।"
          : "Damp-mop surfaces instead of dry sweeping.",
        healthPriority: high,
        caution: isHi
          ? "शाम की ठंडक शुरू होने से पहले खिड़कियां तुरंत बंद कर दें।"
          : "Close windows promptly before evening cooling begins.",
        sourceIds: ["US_EPA_INDOOR"],
        whyThisRecommendation: isHi
          ? "US EPA इनडोर स्रोत नियंत्रण और वेंटिलेशन सिद्धांत पर आधारित।"
          : "Follows US EPA indoor source-control and ventilation guidance.",
      },
      {
        window: "evening",
        timeRange: "17:30 – 20:30",
        title: isHi ? "शाम शेड्यूल व कम-धुआं रसोई" : "Evening Routine & Low-Smoke Cooking",
        whatToDo: isHi
          ? `${eveningFocusMatch ? scheduleAddonHi + " " : ""}खाना बनाते समय ही किचन एग्जॉस्ट चलाएं (बाद में बंद करें), बर्तन ढकें और शाम का व्यायाम इनडोर रखें।`
          : `${eveningFocusMatch ? scheduleAddonEn + " " : ""}Run kitchen exhaust strictly while cooking (turn off afterward), cover pans, and keep gym/workouts indoors.`,
        whenToDoIt: eveningFocusMatch && scheduleSnippet
          ? (isHi ? `शाम का शेड्यूल (${scheduleSnippet.slice(0, 60)})` : `Evening schedule (${scheduleSnippet.slice(0, 60)})`)
          : isHi
            ? "शाम भोजन व फिटनेस समय"
            : "Evening meal prep & routine",
        whyRecommended: isHi
          ? "शाम के भोजन का धुआं और बाहरी स्मॉग तेजी से इनडोर PM2.5 बढ़ाते हैं।"
          : "Evening cooking aerosols compound rapidly with cooling outdoor haze.",
        expectedBenefit: isHi
          ? "लिविंग रूम और बेडरूम में इनडोर PM2.5 उछाल से बचाव।"
          : "Prevents indoor PM2.5 spikes in living spaces.",
        alternativeAction: isHi
          ? "तेज तलने की जगह स्टीमिंग या प्रेशर कुकिंग चुनें।"
          : "Prefer steaming or pressure cooking over high-heat frying.",
        healthPriority: true,
        caution: isHi
          ? "घर के अंदर अगरबत्ती, धूप या सुगंधित मोमबत्ती न जलाएं।"
          : "Avoid indoor incense, dhoop, or scented candles.",
        sourceIds: ["US_EPA_INDOOR", "NCDC_INDIA"],
        whyThisRecommendation: isHi
          ? "नियंत्रित किए जा सकने वाले प्रमुख इनडोर दहन स्रोतों पर केंद्रित।"
          : "Addresses primary controllable indoor combustion sources.",
      },
      {
        window: "night",
        timeRange: "20:30 – 23:00",
        title: isHi ? "स्वच्छ शयनकक्ष क्षेत्र" : "Clean-Air Sleep Zone",
        whatToDo: isHi
          ? "बेडरूम के दरवाजे बंद रखें, HEPA प्यूरीफ़ायर उपलब्ध हो तो चलाएं, और सुबह के लिए N95 मास्क व दवाएं तैयार रखें।"
          : "Keep bedroom doors closed, run HEPA purifier if available, and prepare masks/medicines for morning.",
        whenToDoIt: isHi ? "सोने से पहले तैयारी" : "Bedtime prep",
        whyRecommended: isHi
          ? "रात में ठंडक से प्रदूषक सतह के करीब फंस जाते हैं और भीतर रिस सकते हैं।"
          : "Overnight cooling lowers mixing height and increases stagnant smoke intrusion.",
        expectedBenefit: isHi
          ? "रात में स्वच्छ श्वसन विश्राम में मदद मिलती है।"
          : "Supports cleaner overnight breathing recovery.",
        alternativeAction: isHi
          ? "बिना किसी खर्च/कम खर्च के बाहरी दरवाजों के नीचे ड्राफ्ट-स्टॉपर लगाएं।"
          : "Use simple draft stoppers under exterior doors on a low budget.",
        healthPriority: true,
        caution: isHi
          ? "रात में घरघराहट या सीने में जकड़न हो तो तुरंत चिकित्सकीय सलाह लें।"
          : "Seek medical care promptly for nocturnal wheezing or chest tightness.",
        sourceIds: ["MOHFW_INDIA", "US_EPA_INDOOR"],
        whyThisRecommendation: isHi
          ? "बच्चों, वरिष्ठजनों और संवेदनशील सदस्यों के लिए रात्रिकालीन सुरक्षा।"
          : "Protects sleeping hours for children, seniors, and sensitive members.",
      },
    ],
    sourceIds: ["WHO_AQG_2021", "US_EPA_AQI", "US_EPA_INDOOR", "MOHFW_INDIA"],
    disclaimer: isHi
      ? "नियम-आधारित दैनिक शेड्यूल (Gemini AI नहीं) — यह चिकित्सीय सलाह नहीं है।"
      : "Deterministic rule-based schedule (not Gemini AI) — not medical advice.",
  };
}

export function buildDeterministicIndoorFallback(
  ctx: GeminiAirQualityContext
): AiIndoorAirResponse {
  return {
    headline: `Deterministic Indoor Air Baseline (${ctx.location.name})`,
    ventilationSummary: ctx.deterministicGuidance.healthProtectionPriority
      ? "Keep windows closed during unhealthy ambient hours and do not assume late-night/early-morning air is cleaner. Use kitchen exhaust only while cooking (exhaust fans pull outdoor polluted air inside when left on) and rely on source control/HEPA."
      : "Brief daytime cross-ventilation (not overnight) may help refresh indoor air only when modeled and visible outdoor haze is lower.",
    dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
    cards: [
      {
        id: "det-in-kitchen",
        room: "kitchen",
        sourceCategory: "cooking_smoke",
        title: "Vent cooking smoke during active stove use",
        suggestedAction:
          "Run kitchen range exhaust/chimney while cooking with lids on pans, then switch it off afterward.",
        whyItMatters:
          "Cooking rapidly spikes indoor PM2.5 and NO2 inside closed homes.",
        ventilationGuidance:
          "An ordinary exhaust fan does not guarantee cleaner indoor air if outdoor smog is high, because negative pressure draws outdoor air through leaks—restrict use to active cooking.",
        relativeCost: "free",
        effortLevel: "low",
        caution: "Indoor levels are unmeasured by regional forecasts without a local sensor.",
        sourceIds: ["US_EPA_INDOOR"],
        whyThisRecommendation: "Evidence-based US EPA indoor source control.",
      },
      {
        id: "det-in-living",
        room: "living_room",
        sourceCategory: "indoor_combustion",
        title: "Eliminate indoor incense, dhoop, and candle smoke",
        suggestedAction:
          "Pause indoor burning rituals or switch to smoke-free alternatives during smog alerts.",
        whyItMatters:
          "Combustion indoors releases concentrated particulates into unventilated spaces.",
        ventilationGuidance: "Keep living area sealed from highway dust.",
        relativeCost: "free",
        effortLevel: "low",
        caution: "Houseplants alone cannot clean PM2.5 from indoor air.",
        sourceIds: ["US_EPA_INDOOR", "NCDC_INDIA"],
        whyThisRecommendation: "Prevents avoidable indoor particulate spikes.",
      },
      {
        id: "det-in-bedroom",
        room: "bedroom",
        sourceCategory: "filtration",
        title: "Seal gaps & run mechanical HEPA filtration if owned",
        suggestedAction:
          "Use inexpensive door draft stoppers and run true-HEPA filtration in bedrooms overnight.",
        whyItMatters:
          "Reduces infiltration of outdoor winter smog while sleeping.",
        ventilationGuidance: "Keep bedroom door shut when running purifier.",
        relativeCost: ctx.nonSensitiveProfileSummary.hasHepaPurifier
          ? "free"
          : "low_cost",
        effortLevel: "low",
        caution: "Never use ozone-generating air purifiers indoors.",
        sourceIds: ["US_EPA_INDOOR"],
        whyThisRecommendation: "Aligned with US EPA indoor air cleaner guidance.",
      },
    ],
    avoidList: [
      "Avoid ozone-generating air cleaners indoors.",
      "Do not rely on houseplants as a substitute for mechanical filtration.",
      "Avoid dry sweeping that resuspends settled dust.",
    ],
    sourceIds: ["US_EPA_INDOOR", "NCDC_INDIA"],
    disclaimer:
      "Deterministic rule-based indoor baseline (not Gemini AI).",
  };
}

export function buildDeterministicSustainabilityFallback(
  ctx: GeminiAirQualityContext,
  focusArea:
    | "all"
    | "daily_commute"
    | "school_college_travel"
    | "household_energy"
    | "waste_practices"
    | "community_sustainability" = "all",
  locale: Locale = "en"
): AiSustainabilityResponse {
  const high = ctx.deterministicGuidance.healthProtectionPriority;
  const isHi = locale === "hi";
  const allOptions: AiSustainabilityResponse["alternatives"] = [
    {
      id: "det-sus-1",
      domain: "daily_commute",
      currentActivity: isHi
        ? `दैनिक यात्रा (${ctx.nonSensitiveProfileSummary.primaryCommute})`
        : `Primary commute (${ctx.nonSensitiveProfileSummary.primaryCommute})`,
      suggestedAlternative: high
        ? isHi
          ? "अकेले वाहन से यात्रा को बंद मेट्रो रेल, एसी बस या हाइब्रिड रिमोट कार्य में बदलें।"
          : "Shift solo car/two-wheeler trips to enclosed metro rail, AC bus transit, or flexible work from home."
        : isHi
          ? "दैनिक यात्रा के लिए मेट्रो रेल, सार्वजनिक बस या कारपूलिंग चुनें।"
          : "Combine metro rail, public bus, or carpooling for daily commutes.",
      feasibility: "high",
      relativeCost: "low_cost",
      qualitativeEnvironmentalBenefit: isHi
        ? "प्रति-यात्री टेलपाइप उत्सर्जन कम होता है (सटीक CO2e हेतु Impact Calculator देखें)।"
        : "Reduces per-passenger tailpipe exhaust and congestion (open the Impact Calculator for deterministic CO2e math).",
      healthAndPracticalTradeOff: high
        ? isHi
          ? "तेज स्मॉग में खुले साइकिल/पैदल की तुलना में फेफड़ों की बेहतर सुरक्षा।"
          : "Protects lungs better than open-road cycling during severe smog; transit fares apply."
        : isHi
          ? "ईंधन खर्च बचता है; मेट्रो/बस समय के अनुसार योजना बनाएं।"
          : "Lowers personal fuel spend; fare applies based on transit distance.",
      sourceIds: ["US_EPA_AQI", "INDIA_GHG_TRANSPORT"],
      whyThisRecommendation: isHi
        ? "कम उत्सर्जन और श्वसन सुरक्षा के बीच संतुलन।"
        : "Balances emissions reduction with acute respiratory protection.",
    },
    {
      id: "det-sus-commute-2",
      domain: "daily_commute",
      currentActivity: isHi ? "सप्ताह में 5 दिन एकल कार/दुपहिया यात्रा" : "5-day solo office car or two-wheeler trips",
      suggestedAlternative: isHi
        ? "सप्ताह में 1-2 दिन पहले से उपलब्ध कार्य-विकल्प पर वर्क फ्रॉम होम अपनाएं (कोई नई खरीद नहीं)।"
        : "Shift 1–2 existing flexible workdays to work from home (uses existing setup with no added travel purchase).",
      feasibility: "high",
      relativeCost: "free",
      qualitativeEnvironmentalBenefit: isHi
        ? "सड़क पर कुल वाहन-किलोमीटर कम करने में सहायक।"
        : "Directly avoids recurring vehicle-kilometers on high-traffic corridors.",
      healthAndPracticalTradeOff: isHi
        ? "कोई अतिरिक्त उपकरण खरीद आवश्यक नहीं (नियोक्ता नीति पर निर्भर)।"
        : "Zero added purchase required when flexible WFH is already permitted by your workplace.",
      sourceIds: ["INDIA_GHG_TRANSPORT", "WHO_AQG_2021"],
      whyThisRecommendation: isHi
        ? "बिना किसी नई खरीद के यात्रा उत्सर्जन कम करता है।"
        : "Eliminates recurring commute miles without purchasing new hardware.",
    },
    {
      id: "det-sus-school-1",
      domain: "school_college_travel",
      currentActivity: isHi ? "निजी कार द्वारा स्कूल/कॉलेज ड्रॉप-ऑफ" : "Solo private car school or college drop-off",
      suggestedAlternative: isHi
        ? "नियोजित स्कूल बस, बंद मेट्रो रेल या पड़ोसी परिवारों के साथ कारपूल अपनाएं।"
        : "Switch solo school runs to enclosed school bus transit, metro rail, or coordinated parent carpooling.",
      feasibility: "high",
      relativeCost: "low_cost",
      qualitativeEnvironmentalBenefit: isHi
        ? "परिसर गेट पर वाहन जमाव व निष्क्रिय धुएं को कम करता है।"
        : "Cuts gate-side idling exhaust and repeated solo passenger trips.",
      healthAndPracticalTradeOff: isHi
        ? "बस/मेट्रो पास खर्च लागू होता है; उच्च स्मॉग में बंद वाहन बच्चों के लिए सुरक्षित रहता है।"
        : "Transit pass or bus fees apply; keeps children inside enclosed cabins during elevated smog.",
      sourceIds: ["MOHFW_INDIA", "INDIA_GHG_TRANSPORT"],
      whyThisRecommendation: isHi
        ? "छात्र यात्रा के लिए सुरक्षित व कम उत्सर्जन वाला मार्ग।"
        : "Pairs lower transport emissions with child respiratory protection.",
    },
    {
      id: "det-sus-2",
      domain: "household_energy",
      currentActivity: isHi ? "दैनिक घरेलू खाना पकाना व उपकरण उपयोग" : "Daily household cooking & standby appliance usage",
      suggestedAlternative: isHi
        ? "मौजूदा बर्तनों पर ढक्कन व प्रेशर कुकर का उपयोग करें और उपयोग न होने पर उपकरण मुख्य स्विच से बंद करें।"
        : "Cover pots with existing lids, use a pressure cooker to cut simmering time, and switch off standby appliances.",
      feasibility: "high",
      relativeCost: "free",
      qualitativeEnvironmentalBenefit: isHi
        ? "घरेलू ऊर्जा मांग और इनडोर दहन कण कम होते हैं।"
        : "Lowers household cooking fuel demand and indoor combustion byproducts.",
      healthAndPracticalTradeOff: isHi
        ? "अतिरिक्त खर्च के बिना इनडोर NO2 और रसोई धुआं घटता है।"
        : "Cuts indoor NO2 and stove smoke simultaneously without requiring new appliance purchases.",
      sourceIds: ["US_EPA_INDOOR", "CEA_INDIA_CO2_V20"],
      whyThisRecommendation: isHi
        ? "बिना खर्च घरेलू ऊर्जा व इनडोर हवा में दोहरा लाभ।"
        : "Zero-purchase habit helping both indoor air and energy efficiency.",
    },
    {
      id: "det-sus-3",
      domain: "waste_practices",
      currentActivity: isHi ? "बगीचे या सूखे कचरे का निपटान" : "Garden or household dry waste disposal",
      suggestedAlternative: isHi
        ? "सूखी पत्तियों और कचरे को जलाने पर पूर्ण रोक लगाएं और नगर निगम खाद/गीले-सूखे अलगाव प्रणाली का उपयोग करें।"
        : "Strictly avoid open leaf or trash burning and sort organic waste for existing municipal/society composting.",
      feasibility: "medium",
      relativeCost: "free",
      qualitativeEnvironmentalBenefit: isHi
        ? "मोहल्ले में खतरनाक स्थानीय धुएं के गुबार रोकता है।"
        : "Prevents severe hyperlocal smoke plumes and soot in residential neighborhoods.",
      healthAndPracticalTradeOff: isHi
        ? "मौजूदा पृथक्करण डिब्बों का उपयोग करता है; आरडब्ल्यूए समन्वय की आवश्यकता हो सकती है।"
        : "Requires waste sorting compliance using existing household collection bins.",
      sourceIds: ["NCDC_INDIA"],
      whyThisRecommendation: isHi
        ? "स्थानीय खुले दहन स्मॉग स्रोतों को सीधे रोकता है।"
        : "Directly eliminates avoidable neighborhood biomass burning.",
    },
    {
      id: "det-sus-comm-1",
      domain: "community_sustainability",
      currentActivity: isHi ? "आरडब्ल्यूए व मोहल्ले में धुआं व वाहन निष्क्रियता" : "Society gate vehicle idling and seasonal leaf piles",
      suggestedAlternative: isHi
        ? "सोसायटी गेट पर नो-आइडलिंग नियम और कम्पोस्ट पिट/साझा पिकअप समन्वय लागू करें।"
        : "Coordinate a community no-idling gate policy and shared organic leaf collection instead of bonfires.",
      feasibility: "medium",
      relativeCost: "low_cost",
      qualitativeEnvironmentalBenefit: isHi
        ? "सामूहिक स्तर पर डीजल/बायोमास उत्सर्जन में कमी।"
        : "Reduces neighborhood idling fumes and seasonal biomass burning together.",
      healthAndPracticalTradeOff: isHi
        ? "संकेत बोर्ड या बगीचा रखरखाव के लिए सीमित सोसायटी समन्वय लागत संभव।"
        : "May involve nominal signage or shared society garden maintenance spend.",
      sourceIds: ["NCDC_INDIA", "WHO_AQG_2021"],
      whyThisRecommendation: isHi
        ? "सामूहिक स्तर पर स्मॉग के कारणों पर नियंत्रण।"
        : "Addresses shared local pollution hotspots beyond one household.",
    },
  ];

  const selectedAlternatives =
    focusArea === "all"
      ? allOptions.filter((a) =>
          ["daily_commute", "household_energy", "waste_practices"].includes(a.domain)
        )
      : allOptions.filter((a) => a.domain === focusArea);

  const alternatives = selectedAlternatives.length > 0 ? selectedAlternatives : [allOptions[0]];

  return {
    headline: isHi
      ? `नियम-आधारित हरित विकल्प (${ctx.location.name})`
      : `Deterministic Sustainable Alternatives (${ctx.location.name})`,
    healthPriorityNote: isHi
      ? high
        ? "बाहरी वायु गुणवत्ता अस्वस्थ होने से बंद सार्वजनिक परिवहन और रिमोट कार्य को खुले पैदल/साइकिल से ऊपर प्राथमिकता दें।"
        : "सार्वजनिक परिवहन और घरेलू ऊर्जा सुधार उत्सर्जन घटाने में सहायक हैं।"
      : high
        ? "Because ambient air is unhealthy, enclosed low-emission transit and remote work take priority over open-air walking/cycling."
        : "Enclosed public transit and household energy swaps help cut emissions while keeping personal exposure low.",
    dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
    alternatives,
    sourceIds: ["WHO_AQG_2021", "US_EPA_INDOOR", "NCDC_INDIA", "INDIA_GHG_TRANSPORT"],
    disclaimer: isHi
      ? "नियम-आधारित हरित विकल्प (Gemini AI नहीं) — सटीक CO2e गणित हेतु Impact Calculator (/impact) देखें।"
      : "Deterministic rule-based alternatives (not Gemini AI). Use the Impact Calculator (/impact) for deterministic CO2e math.",
  };
}

export function buildDeterministicCommunityFallback(
  ctx: GeminiAirQualityContext,
  communityType: string
): AiCommunityPlanResponse {
  return {
    headline: `Deterministic ${communityType.replace("_", " ")} Smog Action Baseline (${ctx.location.name})`,
    dataBasis: `${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
    immediateActions: [
      "Enforce zero burning of dry leaves, trash, or bonfires on premises.",
      "Provide well-fitting N95/FFP2 masks and indoor rest rotations for outdoor security/maintenance staff.",
    ],
    weeklyActions: [
      "Set up carpool / bus-pool coordination boards for commuters and families.",
      "Audit dust suppression covers around any local repair or construction work.",
    ],
    longTermActions: [
      "Maintain compost pits for garden waste and upgrade shared indoor rooms with MERV-13/HEPA filtration.",
      "Create an annual winter smog readiness protocol aligned with local health advisories.",
    ],
    responsibilityCategories: [
      "Facilities & Maintenance Lead",
      "Health & Safety Coordinator",
      "Commute & Logistics Volunteers",
    ],
    expectedQualitativeOutcomes: [
      "Eliminates avoidable on-site smoke sources such as leaf burning.",
      "Reduces peak smog exposure for vulnerable community members and outdoor staff.",
    ],
    implementationChecklist: [
      "Circulate bilingual (EN/HI) smog-alert notice to residents or staff.",
      "Designate an enclosed clean-air room during severe AQI episodes.",
      "Stock verified N95/FFP2 masks for essential outdoor workers.",
    ],
    healthAndSafetyNotes: [
      "Move group sports and outdoor assemblies indoors when US AQI >= 151.",
      "Advise anyone experiencing breathing distress to seek prompt medical attention.",
    ],
    whyThisRecommendation:
      "Deterministic community safety baseline (Gemini AI not active).",
    sourceIds: ["NCDC_INDIA", "MOHFW_INDIA", "US_EPA_AQI"],
    disclaimer:
      "Deterministic rule-based community checklist (not Gemini AI).",
  };
}

export function buildDeterministicImpactFallback(
  ctx: GeminiAirQualityContext,
  comparison: TransportComparisonResult,
  locale: Locale
): AiImpactExplainResponse {
  const isHi = locale === "hi";
  const aqiText =
    ctx.current.usAqi !== null ? `${Math.round(ctx.current.usAqi)} US AQI` : "unavailable";

  return {
    headline: isHi
      ? `नियतात्मक प्रभाव सारांश: ${comparison.baseline.factor.labelHi} बनाम ${comparison.alternative.factor.labelHi}`
      : `Deterministic Impact Summary: ${comparison.baseline.factor.labelEn} vs ${comparison.alternative.factor.labelEn}`,
    whatItMeans: isHi
      ? `नियम-आधारित व्याख्या (Gemini AI नहीं): ${comparison.baseline.annualKgCo2e.toFixed(1)} kg CO2e/वर्ष की तुलना में वैकल्पिक मोड ${comparison.alternative.annualKgCo2e.toFixed(1)} kg CO2e/वर्ष उत्पन्न करता है (वार्षिक अंतर: ${comparison.avoidedAnnualKgCo2e.toFixed(1)} kg CO2e)।`
      : `Deterministic Rule-Based Explanation (Not Gemini AI): Your baseline mode (${comparison.baseline.factor.labelEn}) totals ${comparison.baseline.annualKgCo2e.toFixed(1)} kg CO2e/yr compared to ${comparison.alternative.annualKgCo2e.toFixed(1)} kg CO2e/yr for ${comparison.alternative.factor.labelEn}, a net annual difference of ${comparison.avoidedAnnualKgCo2e.toFixed(1)} kg CO2e (${comparison.percentageNote}).`,
    practicalTradeOffs: isHi
      ? comparison.boundaryNotice.summaryHi
      : comparison.boundaryNotice.summaryEn,
    exposureVsClimateNote: isHi
      ? `${ctx.location.name} का वर्तमान स्तर ${aqiText} है। कार्बन उत्सर्जन बचत स्थानीय PM2.5 श्वसन जोखिम से अलग है; उच्च प्रदूषण में खुली हवा में यात्रा से बचें।`
      : `Current ${ctx.location.name} reading is ${aqiText}. Transport CO2e savings are separate from inhaled PM2.5 exposure; during high AQI, prefer enclosed metro/AC transit or remote work over open-road cycling/walking.`,
    nextSteps: isHi
      ? [
          "यदि कोई बदलाव लागू किया गया है तो नीचे एक्टिविटी ट्रैकर में वास्तविक यात्रा लॉग करें।",
          "सर्दियों के स्मॉग में बाहर निकलने से पहले प्रति घंटा PM2.5 विंडो की जांच करें।",
        ]
      : [
          "Log completed trips in the Green Activity Progress Tracker to record achieved (not hypothetical) savings.",
          "Check hourly ambient PM2.5 before choosing open-air commutes on hazy winter mornings.",
        ],
    whyThisRecommendation: isHi
      ? "यह व्याख्या सीधे नियतात्मक उत्सर्जन कारक रजिस्ट्री (CEA / India GHG Program / UK DESNZ) और Open-Meteo डेटा पर आधारित है।"
      : "Grounded strictly in the deterministic emission factor registry (CEA / India GHG Program / UK DESNZ) and Open-Meteo server context.",
    dataBasis: `${comparison.registryVersion} · ${ctx.provenance.sourceName} (${ctx.provenance.dataSourceType})`,
    sourceIds: ["CEA_INDIA_CO2_V20", "INDIA_GHG_TRANSPORT", "UK_DESNZ_GHG_2024", "WHO_AQG_2021"],
    disclaimer: isHi
      ? "केवल नियतात्मक परिचालन CO2e अनुमान — मापी गई AQI या स्वास्थ्य जोखिम में कमी नहीं।"
      : "Deterministic operational CO2e estimate only — not a measured AQI or clinical health-risk reduction.",
  };
}
