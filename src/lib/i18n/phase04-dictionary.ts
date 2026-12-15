import type {
  ActivityType,
  BudgetTier,
  CommuteDistanceBasis,
  CommuteMode,
  CookingPractice,
  LifestyleCategory,
  Locale,
  PreferredForecastTarget,
  PreferredOutdoorActivity,
  SustainabilityGoal,
  VentilationPreference,
  WorkScheduleMode,
} from "@/types/domain";

export interface Phase04Dictionary {
  profileTypes: Record<LifestyleCategory, { label: string; desc: string }>;
  workSchedules: Record<WorkScheduleMode, string>;
  cookingPractices: Record<CookingPractice, string>;
  commuteModes: Record<CommuteMode, string>;
  commuteDistanceBases: Record<CommuteDistanceBasis, string>;
  forecastLocationTargets: Record<PreferredForecastTarget, string>;
  outdoorActivities: Record<PreferredOutdoorActivity, string>;
  ventilationPreferences: Record<VentilationPreference, string>;
  budgetLabels: Record<BudgetTier, string>;
  sustainabilityGoals: Record<SustainabilityGoal, string>;
  activityTypes: Record<ActivityType, string>;
  onboarding: {
    badge: string;
    title: string;
    subtitle: string;
    stepOf: string;
    back: string;
    next: string;
    skipAll: string;
    finish: string;
    steps: readonly { title: string; subtitle: string }[];
    privacyNote: string;
  };
  profile: {
    title: string;
    subtitle: string;
    launchOnboarding: string;
    deleteAllBtn: string;
    deleteConfirmToast: string;
    sensitivityOptInTitle: string;
    sensitivityOptInDesc: string;
    activePrefsTitle: string;
    scheduleLabel: string;
    commuteDurationLabel: string;
    travelDaysLabel: string;
    workingWeeksLabel: string;
    occupancyLabel: string;
    cookingLabel: string;
    goalsLabel: string;
    homeCityLabel: string;
    workplaceCityLabel: string;
    workplaceNoneOption: string;
    preferredForecastLabel: string;
    distanceBasisLabel: string;
    outdoorActivityLabel: string;
    ventilationPrefLabel: string;
    completenessTitle: string;
    resetBtn: string;
    consentTitle: string;
    consentDesc: string;
    consentCheckboxLabel: string;
    consentRequiredError: string;
    aiConsentTitle: string;
    aiConsentDesc: string;
    aiConsentCheckboxLabel: string;
    aiConsentStatusShared: string;
    aiConsentStatusLocalOnly: string;
  };
  impact: {
    badge: string;
    title: string;
    subtitle: string;
    heroAvoidedLabel: string;
    heroIncreaseLabel: string;
    heroZeroLabel: string;
    estimationNotice: string;
    scenarioPresetsTitle: string;
    baselineHeading: string;
    alternativeHeading: string;
    whatIfTitle: string;
    distanceLabel: string;
    daysLabel: string;
    weeksLabel: string;
    occupancyLabel: string;
    baselineModeLabel: string;
    altModeLabel: string;
    dailyLabel: string;
    weeklyLabel: string;
    monthlyLabel: string;
    annualLabel: string;
    explainBtn: string;
    explainTitle: string;
    methodologyTitle: string;
    exposureTitle: string;
    exposureSubtitle: string;
    exposureDisclaimer: string;
    baselineHourLabel: string;
    altHourLabel: string;
    durationLabel: string;
    trackerTitle: string;
    trackerSubtitle: string;
    logActionBtn: string;
    clearAllBtn: string;
    achievedSavingsNote: string;
  };
  staleNotice: {
    title: string;
    body: string;
    tailoredFor: string;
  };
  proactive: {
    sectionTitle: string;
    sectionSubtitle: string;
    topPickLabel: string;
    additionalHeading: string;
    historyHeading: string;
    noPendingTitle: string;
    noPendingDesc: string;
    markCompleted: string;
    dismiss: string;
    snooze: string;
    viewEvidence: string;
    explainWithAi: string;
    explainingWithAi: string;
    aiExplanationTitle: string;
    aiConsentNote: string;
    categories: Record<
      | "outdoor_pollution"
      | "smart_ventilation"
      | "personalized_commute"
      | "indoor_action"
      | "sustainability_goal"
      | "forecast_change",
      string
    >;
    statuses: Record<
      "new" | "viewed" | "completed" | "dismissed" | "snoozed" | "expired",
      string
    >;
  };
}

export const PHASE04_DICTIONARY: Record<Locale, Phase04Dictionary> = {
  en: {
    profileTypes: {
      individual: { label: "Individual", desc: "Single-person urban routine & solo commute" },
      student: { label: "Student", desc: "College/school commute & budget-first actions" },
      working_professional: { label: "Working Professional", desc: "Office, hybrid, or WFH daily schedule" },
      family_household: { label: "Family Household", desc: "Multi-member home with shared indoor air" },
      senior_citizen: { label: "Senior Household", desc: "Extra respiratory margin & gentle routines" },
      community_representative: { label: "Community Rep", desc: "Society, campus, or neighborhood coordination" },
      outdoor_fitness: { label: "Outdoor Fitness", desc: "Active exercise timed around lower PM2.5" },
    },
    workSchedules: {
      onsite: "On-site Daily (Fixed Travel)",
      hybrid: "Hybrid (Mixed Office & Home)",
      remote: "Remote Work / Online Study",
      student_schedule: "School / College Timetable",
      flexible: "Flexible / Mixed Errands",
    },
    cookingPractices: {
      lpg_gas: "LPG / Piped Gas Stove",
      electric_induction: "Electric / Induction Cooktop",
      mixed: "Mixed Gas & Electric",
      solid_fuel_nearby: "Solid Fuel / Nearby Biomass Smoke",
    },
    commuteModes: {
      car_petrol: "Petrol Car",
      car_diesel: "Diesel Car",
      car_cng: "CNG Car",
      car_electric: "Electric Car (Grid-charged)",
      two_wheeler: "Petrol Two-Wheeler",
      two_wheeler_electric: "Electric Two-Wheeler",
      carpool: "Shared Carpool",
      bus: "Public Intracity Bus",
      metro_rail: "Metro / Urban Rail",
      walk: "Walking",
      cycle: "Cycling",
      work_from_home: "Remote Work / Study",
      walk_cycle: "Walk / Cycle",
    },
    commuteDistanceBases: {
      round_trip: "Total Daily Round-Trip",
      one_way: "One-Way Distance (auto ×2)",
    },
    forecastLocationTargets: {
      home: "Home City",
      workplace: "Workplace City",
      custom: "Custom / Active Header City",
    },
    outdoorActivities: {
      walking: "Walking",
      running_jogging: "Running / Jogging",
      cycling: "Cycling",
      outdoor_errands: "Outdoor Errands",
      none_indoors: "Indoors Only",
    },
    ventilationPreferences: {
      lower_aqi_windows: "Brief Lower-AQI Windows Only",
      keep_sealed_high_aqi: "Keep Sealed During High Ambient AQI",
      natural_cross_ventilation: "Natural Cross-Ventilation When Clear",
    },
    budgetLabels: {
      free: "Zero-Cost Actions Only",
      low_cost: "Low-Cost Practical Swaps",
      investment: "Equipment / Upgrade Ready",
    },
    sustainabilityGoals: {
      reduce_commute_emissions: "Lower Commute CO2e",
      cleaner_indoor_air: "Cleaner Indoor Air",
      low_cost_swaps: "Zero/Low-Cost Daily Swaps",
      protect_vulnerable_members: "Protect Children & Seniors",
      community_action: "Neighborhood & Society Action",
    },
    activityTypes: {
      used_public_transport: "Used Public Transit",
      carpooled: "Shared Carpool",
      avoided_travel: "Avoided / Remote Travel",
      indoor_air_action: "Indoor Air Action",
      outdoor_exposure_action: "Outdoor Exposure Timing",
      household_reduction_action: "Household Source Reduction",
      ventilation_practice: "Smart Ventilation Habit",
      daily_planner_action: "Planner Slot Completed",
      community_action: "Community Smog Action",
    },
    onboarding: {
      badge: "Optional 6-Step Guided Setup",
      title: "Personalize VayuWise AI to Your Routine",
      subtitle: "No names, medical records, or exact addresses required. You can skip at any time or edit later in Profile.",
      stepOf: "Step {current} of {total}",
      back: "Back",
      next: "Continue",
      skipAll: "Skip to Dashboard",
      finish: "Save & Launch Workspace",
      steps: [
        { title: "Choose Your City", subtitle: "Select the urban airshed you navigate daily." },
        { title: "Household Profile", subtitle: "Pick the household type and age composition." },
        { title: "Daily Schedule", subtitle: "Align tips to on-site, hybrid, student, or indoor routines." },
        { title: "Commute Setup", subtitle: "Set current travel mode, distance, frequency, and occupancy." },
        { title: "Indoor Environment", subtitle: "Tell us about HEPA filtration, cross-ventilation, and cooking fuel." },
        { title: "Goals & Privacy Review", subtitle: "Select sustainability priorities and confirm local-only storage." },
      ],
      privacyNote: "Saved strictly in browser localStorage. Optional sensitivity priority requires explicit opt-in.",
    },
    profile: {
      title: "Family & Lifestyle Profile",
      subtitle: "Configure non-sensitive preferences used across AI modules and deterministic impact calculations.",
      launchOnboarding: "Guided Onboarding",
      deleteAllBtn: "Delete All Local Data",
      deleteConfirmToast: "All local profile, onboarding, and activity logs deleted.",
      sensitivityOptInTitle: "Opt-in Respiratory Protection Priority",
      sensitivityOptInDesc: "Optional preference only (not persisted unless enabled; no medical records stored).",
      activePrefsTitle: "Active Personalization Context",
      scheduleLabel: "Work / Study Schedule",
      commuteDurationLabel: "One-Way Commute Duration (min)",
      travelDaysLabel: "Travel Days / Week",
      workingWeeksLabel: "Active Weeks / Year",
      occupancyLabel: "Vehicle Occupancy (People)",
      cookingLabel: "Primary Cooking Practice",
      goalsLabel: "Sustainability & Protection Goals",
      homeCityLabel: "Home City",
      workplaceCityLabel: "Optional Workplace City",
      workplaceNoneOption: "None / Not applicable",
      preferredForecastLabel: "Preferred Forecast Target",
      distanceBasisLabel: "Distance Basis",
      outdoorActivityLabel: "Preferred Outdoor Activity",
      ventilationPrefLabel: "Ventilation Preference",
      completenessTitle: "Profile Completeness",
      resetBtn: "Reset to Defaults",
      consentTitle: "Privacy & Explicit Local Storage Consent (Required to Save Locally)",
      consentDesc:
        "VayuWise AI stores your optional routine preferences strictly in this browser (no database, names, street addresses, or medical records). Deterministic dashboard, planner, and impact calculations use this local profile inside your browser even if AI sharing below is off.",
      consentCheckboxLabel:
        "I understand and explicitly consent to storing my non-sensitive environmental profile locally in this browser.",
      consentRequiredError:
        "Please tick the explicit privacy consent box below before saving your personal environmental profile.",
      aiConsentTitle: "Optional Consent: Share Minimal Context with Gemini AI",
      aiConsentDesc:
        "Optional and disabled by default. When checked, only minimal non-sensitive fields (city/workplace city, commute mode & distance, outdoor activity preference, filtration/ventilation preference, budget, language) are sent to Gemini during AI requests. Decline to keep local personalization only without sending profile fields to Gemini.",
      aiConsentCheckboxLabel:
        "Optional: Also allow VayuWise AI to share my minimal non-sensitive routine context with Gemini when I request AI guidance.",
      aiConsentStatusShared: "Gemini Sharing: Enabled",
      aiConsentStatusLocalOnly: "Gemini Sharing: Off (Local Personalization Only)",
    },
    impact: {
      badge: "Verified Emission Factors · Transparent Math",
      title: "Your Environmental Impact",
      subtitle: "Compare travel choices and see how outdoor PM2.5 shifts across the day.",
      heroAvoidedLabel: "Estimated Operational CO2e Avoided",
      heroIncreaseLabel: "Estimated Operational CO2e Increase",
      heroZeroLabel: "Equal Operational Emissions",
      estimationNotice: "Modeled operational estimate (not measured AQI or health-risk reduction)",
      scenarioPresetsTitle: "Quick What-If Presets",
      baselineHeading: "Current Choice",
      alternativeHeading: "Alternative Choice",
      whatIfTitle: "Compare Your Travel Choices",
      distanceLabel: "Daily Travel Distance (km / day)",
      daysLabel: "Travel Days / Week",
      weeksLabel: "Working Weeks / Year",
      occupancyLabel: "Occupancy (People in Car)",
      baselineModeLabel: "Current Transport",
      altModeLabel: "Alternative Transport",
      dailyLabel: "Daily",
      weeklyLabel: "Weekly",
      monthlyLabel: "Monthly Avg",
      annualLabel: "Annual Projection",
      explainBtn: "What does this impact mean?",
      explainTitle: "What This Means for You (AI Explanation)",
      methodologyTitle: "How We Calculate This",
      exposureTitle: "Outdoor Ambient Concentration-Time Comparison",
      exposureSubtitle: "Separate PM2.5 × Duration indicator (µg·h/m³) using Open-Meteo hourly concentrations.",
      exposureDisclaimer: "Simplified ambient concentration-time indicator only — NOT measured inhaled dose or disease risk.",
      baselineHourLabel: "Baseline Hour Slot",
      altHourLabel: "Alternative Hour Slot",
      durationLabel: "Outdoor Duration (hours)",
      trackerTitle: "Green Activity Progress Tracker",
      trackerSubtitle: "Log real completed actions locally without duplicate counting or fabricated achievements.",
      logActionBtn: "Log Completed Action",
      clearAllBtn: "Clear History",
      achievedSavingsNote: "Achieved savings reflect only logged completed trips, never hypothetical projections.",
    },
    staleNotice: {
      title: "Profile or Location Changed",
      body: "Your active city or preferences changed since this response was generated. Regenerate to align with your current profile.",
      tailoredFor: "Tailored using",
    },
    proactive: {
      sectionTitle: "Proactive Environmental Intelligence",
      sectionSubtitle:
        "Deterministic, context-aware recommendations ranked from outdoor forecasts, indoor setup, commute choices, and your goals.",
      topPickLabel: "Most Relevant Now",
      additionalHeading: "Additional Recommended Actions",
      historyHeading: "Completed, Dismissed & Lifecycle History",
      noPendingTitle: "All active recommendations handled",
      noPendingDesc:
        "You have completed, snoozed, or dismissed all currently relevant items. New suggestions appear automatically if forecasts shift or cooldowns end.",
      markCompleted: "Mark completed",
      dismiss: "Dismiss",
      snooze: "Snooze 4h",
      viewEvidence: "View supporting evidence",
      explainWithAi: "Explain with Vayu AI",
      explainingWithAi: "Analyzing triggers...",
      aiExplanationTitle: "Vayu AI Contextual Explanation",
      aiConsentNote:
        "Personal routine, goal, and activity context are shared with Gemini only if enabled in Profile Privacy Settings.",
      categories: {
        outdoor_pollution: "Outdoor Pollution",
        smart_ventilation: "Smart Ventilation",
        personalized_commute: "Personalized Commute",
        indoor_action: "Indoor Air Action",
        sustainability_goal: "Sustainability Goal",
        forecast_change: "Forecast Change",
      },
      statuses: {
        new: "New",
        viewed: "Viewed",
        completed: "Completed",
        dismissed: "Dismissed",
        snoozed: "Snoozed",
        expired: "Expired",
      },
    },
  },
  hi: {
    profileTypes: {
      individual: { label: "व्यक्तिगत", desc: "एकल शहरी दिनचर्या और यात्रा" },
      student: { label: "छात्र", desc: "स्कूल/कॉलेज यात्रा और कम खर्च वाले उपाय" },
      working_professional: { label: "कामकाजी पेशेवर", desc: "ऑफ़िस, हाइब्रिड या रिमोट कार्य शेड्यूल" },
      family_household: { label: "परिवार", desc: "बच्चों व वरिष्ठों सहित साझा घरेलू हवा" },
      senior_citizen: { label: "वरिष्ठ नागरिक परिवार", desc: "अतिरिक्त श्वसन सुरक्षा प्राथमिकता" },
      community_representative: { label: "सामुदायिक प्रतिनिधि", desc: "सोसायटी, कैंपस या मोहल्ला समन्वय" },
      outdoor_fitness: { label: "आउटडोर फ़िटनेस", desc: "कम PM2.5 समय के अनुसार व्यायाम" },
    },
    workSchedules: {
      onsite: "नियमित ऑफ़िस / साइट यात्रा",
      hybrid: "हाइब्रिड (ऑफ़िस + घर)",
      remote: "रिमोट कार्य / ऑनलाइन अध्ययन",
      student_schedule: "स्कूल / कॉलेज समय-सारिणी",
      flexible: "लचीला / मिश्रित समय",
    },
    cookingPractices: {
      lpg_gas: "एलपीजी / पाइप्ड गैस स्टोव",
      electric_induction: "इलेक्ट्रिक / इंडक्शन कुकटॉप",
      mixed: "मिश्रित गैस और इंडक्शन",
      solid_fuel_nearby: "ठोस ईंधन / आस-पास बायोमास धुआं",
    },
    commuteModes: {
      car_petrol: "पेट्रोल कार",
      car_diesel: "डीज़ल कार",
      car_cng: "सीएनजी कार",
      car_electric: "इलेक्ट्रिक कार (ग्रिड चार्ज)",
      two_wheeler: "पेट्रोल दोपहिया वाहन",
      two_wheeler_electric: "इलेक्ट्रिक दोपहिया वाहन",
      carpool: "साझा कारपूल",
      bus: "सार्वजनिक सिटी बस",
      metro_rail: "मेट्रो / शहरी रेल",
      walk: "पैदल चलना",
      cycle: "साइकिल चलाना",
      work_from_home: "वर्क फ्रॉम होम / ऑनलाइन अध्ययन",
      walk_cycle: "पैदल / साइकिल",
    },
    commuteDistanceBases: {
      round_trip: "कुल दैनिक राउंड-ट्रिप दूरी",
      one_way: "एक-तरफा दूरी (स्वतः ×2)",
    },
    forecastLocationTargets: {
      home: "घर का शहर",
      workplace: "कार्यस्थल का शहर",
      custom: "वर्तमान चयनित शहर",
    },
    outdoorActivities: {
      walking: "सैर / पैदल चलना",
      running_jogging: "दौड़ / जॉगिंग",
      cycling: "साइकिल चलाना",
      outdoor_errands: "बाहरी आवश्यक कार्य",
      none_indoors: "केवल इनडोर गतिविधियाँ",
    },
    ventilationPreferences: {
      lower_aqi_windows: "केवल कम AQI अवधि में संक्षिप्त वेंटिलेशन",
      keep_sealed_high_aqi: "अधिक बाहरी AQI में खिड़कियाँ बंद रखें",
      natural_cross_ventilation: "हवा साफ होने पर क्रॉस-वेंटिलेशन",
    },
    budgetLabels: {
      free: "केवल शून्य-खर्च उपाय",
      low_cost: "कम खर्च वाले व्यावहारिक बदलाव",
      investment: "उपकरण / अपग्रेड सक्षम",
    },
    sustainabilityGoals: {
      reduce_commute_emissions: "यात्रा CO2e कम करना",
      cleaner_indoor_air: "स्वच्छ इनडोर हवा",
      low_cost_swaps: "कम-खर्च दैनिक आदतें",
      protect_vulnerable_members: "बच्चों व बुजुर्गों की सुरक्षा",
      community_action: "सामुदायिक स्मॉग कार्रवाई",
    },
    activityTypes: {
      used_public_transport: "सार्वजनिक परिवहन उपयोग",
      carpooled: "साझा कारपूल किया",
      avoided_travel: "यात्रा टाली / रिमोट कार्य",
      indoor_air_action: "इनडोर वायु सुरक्षा कार्य",
      outdoor_exposure_action: "बाहरी समय प्रबंधन",
      household_reduction_action: "घरेलू प्रदूषण कमी कार्य",
      ventilation_practice: "स्मार्ट वेंटिलेशन अभ्यास",
      daily_planner_action: "दैनिक योजना कार्य पूर्ण",
      community_action: "सामुदायिक कार्य",
    },
    onboarding: {
      badge: "वैकल्पिक 6-चरणीय मार्गदर्शित सेटअप",
      title: "अपनी दिनचर्या के अनुसार VayuWise AI सेट करें",
      subtitle: "नाम, मेडिकल रिकॉर्ड या सटीक पते की आवश्यकता नहीं है। आप कभी भी स्किप कर सकते हैं।",
      stepOf: "चरण {current} / {total}",
      back: "पिछला",
      next: "आगे बढ़ें",
      skipAll: "डैशबोर्ड पर जाएं",
      finish: "सहेजें और शुरू करें",
      steps: [
        { title: "अपना शहर चुनें", subtitle: "वह शहरी क्षेत्र चुनें जहाँ आप दैनिक यात्रा करते हैं।" },
        { title: "परिवार की संरचना", subtitle: "प्रोफ़ाइल प्रकार और आयु वर्ग चुनें।" },
        { title: "दैनिक कार्य शेड्यूल", subtitle: "ऑफ़िस, हाइब्रिड, छात्र या घर से कार्य सेट करें।" },
        { title: "यात्रा प्राथमिकताएँ", subtitle: "यात्रा माध्यम, दूरी, दिन और सह-यात्री संख्या चुनें।" },
        { title: "इनडोर वातावरण", subtitle: "HEPA फ़िल्टर, वेंटिलेशन और रसोई ईंधन बताएं।" },
        { title: "लक्ष्य और गोपनीयता", subtitle: "प्राथमिकताएँ चुनें और ब्राउज़र-आधारित स्टोरेज की पुष्टि करें।" },
      ],
      privacyNote: "डेटा केवल आपके ब्राउज़र localStorage में रहता है। संवेदनशीलता प्राथमिकता पूर्णतः वैकल्पिक है।",
    },
    profile: {
      title: "परिवार एवं जीवनशैली प्रोफ़ाइल",
      subtitle: "AI मॉड्यूल और नियतात्मक गणना के लिए गैर-संवेदनशील प्राथमिकताएँ सेट करें।",
      launchOnboarding: "मार्गदर्शित सेटअप",
      deleteAllBtn: "सारा स्थानीय डेटा हटाएं",
      deleteConfirmToast: "सभी स्थानीय प्रोफ़ाइल, ऑनबोर्डिंग और गतिविधि रिकॉर्ड हटा दिए गए।",
      sensitivityOptInTitle: "वैकल्पिक श्वसन सुरक्षा प्राथमिकता (Opt-in)",
      sensitivityOptInDesc: "पूर्णतः वैकल्पिक प्राथमिकता; कोई मेडिकल रिकॉर्ड संग्रहीत नहीं होता।",
      activePrefsTitle: "सक्रिय वैयक्तिकरण संदर्भ",
      scheduleLabel: "कार्य / अध्ययन शेड्यूल",
      commuteDurationLabel: "एक-तरफा यात्रा समय (मिनट)",
      travelDaysLabel: "सप्ताह में यात्रा दिन",
      workingWeeksLabel: "वर्ष में सक्रिय सप्ताह",
      occupancyLabel: "वाहन में यात्री संख्या",
      cookingLabel: "रसोई ईंधन प्रकार",
      goalsLabel: "स्थिरता और सुरक्षा लक्ष्य",
      homeCityLabel: "घर का शहर",
      workplaceCityLabel: "वैकल्पिक कार्यस्थल शहर",
      workplaceNoneOption: "कोई नहीं / लागू नहीं",
      preferredForecastLabel: "पसंदीदा पूर्वानुमान स्थान",
      distanceBasisLabel: "दूरी का आधार",
      outdoorActivityLabel: "पसंदीदा बाहरी गतिविधि",
      ventilationPrefLabel: "वेंटिलेशन प्राथमिकता",
      completenessTitle: "प्रोफ़ाइल पूर्णता",
      resetBtn: "डिफ़ॉल्ट पर रीसेट करें",
      consentTitle: "गोपनीयता और स्पष्ट स्थानीय स्टोरेज सहमति (ब्राउज़र में सहेजने हेतु आवश्यक)",
      consentDesc:
        "VayuWise AI आपकी वैकल्पिक दिनचर्या प्राथमिकताओं को केवल इस ब्राउज़र में सहेजता है (कोई डेटाबेस, नाम, सटीक पता या मेडिकल रिकॉर्ड नहीं)। नीचे दी गई Gemini साझाकरण सहमति बंद होने पर भी डैशबोर्ड, प्लानर और प्रभाव गणना स्थानीय रूप से काम करती रहेंगी।",
      consentCheckboxLabel:
        "मैं समझता/समझती हूँ और इस ब्राउज़र में अपनी गैर-संवेदनशील पर्यावरण प्रोफ़ाइल स्थानीय रूप से सहेजने की स्पष्ट सहमति देता/देती हूँ।",
      consentRequiredError:
        "अपनी व्यक्तिगत पर्यावरण प्रोफ़ाइल सहेजने से पहले कृपया नीचे दी गई स्पष्ट गोपनीयता सहमति पर टिक करें।",
      aiConsentTitle: "वैकल्पिक सहमति: Gemini AI के साथ न्यूनतम संदर्भ साझा करना",
      aiConsentDesc:
        "यह विकल्प वैकल्पिक है और डिफ़ॉल्ट रूप से बंद रहता है। चालू करने पर, AI अनुरोध के समय केवल न्यूनतम गैर-संवेदनशील जानकारी (शहर/कार्यस्थल शहर, यात्रा माध्यम व दूरी, बाहरी गतिविधि, फ़िल्ट्रेशन/वेंटिलेशन, बजट, भाषा) Gemini को भेजी जाती है। इसे बंद रखने पर प्रोफ़ाइल केवल स्थानीय रूप से उपयोग होगी और Gemini को नहीं भेजी जाएगी।",
      aiConsentCheckboxLabel:
        "वैकल्पिक: जब मैं AI मार्गदर्शन का अनुरोध करूं, तो Gemini के साथ मेरा न्यूनतम गैर-संवेदनशील दिनचर्या संदर्भ साझा करने की अनुमति दें।",
      aiConsentStatusShared: "Gemini साझाकरण: सक्रिय",
      aiConsentStatusLocalOnly: "Gemini साझाकरण: बंद (केवल स्थानीय वैयक्तिकरण)",
    },
    impact: {
      badge: "सत्यापित उत्सर्जन कारक · पारदर्शी गणना",
      title: "आपका पर्यावरणीय प्रभाव",
      subtitle: "यात्रा विकल्पों की तुलना करें और घंटों के अनुसार बाहरी PM2.5 देखें।",
      heroAvoidedLabel: "अनुमानित परिचालन CO2e बचत",
      heroIncreaseLabel: "अनुमानित परिचालन CO2e वृद्धि",
      heroZeroLabel: "समान परिचालन उत्सर्जन",
      estimationNotice: "मॉडल्ड परिचालन अनुमान (मापा गया AQI या स्वास्थ्य जोखिम नहीं)",
      scenarioPresetsTitle: "त्वरित तुलना प्रीसेट",
      baselineHeading: "वर्तमान विकल्प",
      alternativeHeading: "वैकल्पिक विकल्प",
      whatIfTitle: "अपने यात्रा विकल्पों की तुलना करें",
      distanceLabel: "दैनिक यात्रा दूरी (किमी / दिन)",
      daysLabel: "सप्ताह में यात्रा दिन",
      weeksLabel: "वर्ष में कार्य सप्ताह",
      occupancyLabel: "सह-यात्री संख्या (कार में)",
      baselineModeLabel: "वर्तमान साधन",
      altModeLabel: "वैकल्पिक साधन",
      dailyLabel: "दैनिक",
      weeklyLabel: "साप्ताहिक",
      monthlyLabel: "मासिक औसत",
      annualLabel: "वार्षिक अनुमान",
      explainBtn: "इस प्रभाव का क्या अर्थ है?",
      explainTitle: "इस प्रभाव का अर्थ (AI व्याख्या)",
      methodologyTitle: "हम इसकी गणना कैसे करते हैं",
      exposureTitle: "बाहरी परिवेश सांद्रता-समय तुलना",
      exposureSubtitle: "Open-Meteo प्रति घंटा डेटा से PM2.5 × अवधि संकेतक (µg·h/m³)।",
      exposureDisclaimer: "यह केवल सरलीकृत बाहरी सांद्रता-समय संकेतक है — मापी गई श्वसन खुराक या रोग जोखिम नहीं।",
      baselineHourLabel: "बेसलाइन घंटा स्लॉट",
      altHourLabel: "वैकल्पिक घंटा स्लॉट",
      durationLabel: "बाहरी अवधि (घंटे)",
      trackerTitle: "हरित गतिविधि प्रगति ट्रैकर",
      trackerSubtitle: "दोहरी गिनती के बिना वास्तविक पूर्ण की गई गतिविधियाँ स्थानीय रूप से दर्ज करें।",
      logActionBtn: "पूर्ण गतिविधि दर्ज करें",
      clearAllBtn: "इतिहास हटाएं",
      achievedSavingsNote: "अर्जित बचत केवल दर्ज की गई वास्तविक यात्राओं पर आधारित है।",
    },
    staleNotice: {
      title: "प्रोफ़ाइल या स्थान बदला गया",
      body: "यह सुझाव बनने के बाद आपका शहर या प्राथमिकताएँ बदली हैं। अद्यतन सुझावों के लिए रीफ़्रेश करें।",
      tailoredFor: "इन प्राथमिकताओं पर आधारित",
    },
    proactive: {
      sectionTitle: "सक्रिय पर्यावरण बुद्धिमत्ता",
      sectionSubtitle:
        "बाहरी पूर्वानुमान, घरेलू स्रोत, यात्रा प्राथमिकता और आपके लक्ष्यों के आधार पर पारदर्शी प्राथमिकता वाले सुझाव।",
      topPickLabel: "वर्तमान प्रमुख अनुशंसा",
      additionalHeading: "अतिरिक्त अनुशंसित कार्य",
      historyHeading: "पूर्ण, अस्वीकृत और जीवनचक्र इतिहास",
      noPendingTitle: "सभी सक्रिय अनुशंसाएँ पूरी या प्रबंधित",
      noPendingDesc:
        "वर्तमान सभी सक्रिय सुझाव पूर्ण, स्नूज़ या अस्वीकृत किए जा चुके हैं। पूर्वानुमान में बदलाव होने पर नए सुझाव स्वतः दिखाई देंगे।",
      markCompleted: "पूर्ण चिह्नित करें",
      dismiss: "हटाएं",
      snooze: "4 घंटे टालें",
      viewEvidence: "सहायक साक्ष्य देखें",
      explainWithAi: "Vayu AI से समझें",
      explainingWithAi: "विश्लेषण जारी...",
      aiExplanationTitle: "Vayu AI संदर्भात्मक व्याख्या",
      aiConsentNote:
        "आपकी दिनचर्या, लक्ष्य और गतिविधि विवरण Gemini को केवल तभी भेजे जाते हैं जब आपने प्रोफ़ाइल में AI सहमति चालू की हो।",
      categories: {
        outdoor_pollution: "बाहरी प्रदूषण",
        smart_ventilation: "स्मार्ट वेंटिलेशन",
        personalized_commute: "व्यक्तिगत आवागमन",
        indoor_action: "इनडोर वायु कार्य",
        sustainability_goal: "स्थिरता लक्ष्य",
        forecast_change: "पूर्वानुमान बदलाव",
      },
      statuses: {
        new: "नया",
        viewed: "देखा गया",
        completed: "पूर्ण",
        dismissed: "हटाया गया",
        snoozed: "स्नूज़",
        expired: "समाप्त",
      },
    },
  },
};
