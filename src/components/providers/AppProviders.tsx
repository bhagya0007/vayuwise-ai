"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { MotionConfig } from "motion/react";
import { CheckCircle2, Info, X } from "lucide-react";
import { PwaAndOfflineBar } from "@/components/providers/PwaAndOfflineBar";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  DEFAULT_DEMO_CITY_ID,
  DEMO_LOCATIONS,
  getDemoLocationById,
} from "@/lib/demo/air-quality-demo";
import { APP_DICTIONARY, type AppDictionary } from "@/lib/i18n/dictionary";
import {
  PHASE04_DICTIONARY,
  type Phase04Dictionary,
} from "@/lib/i18n/phase04-dictionary";
import {
  ACTIVITY_STORAGE_KEY,
  addActivityRecord,
  COMPARISON_HISTORY_STORAGE_KEY,
  environmentalGoalsSchema,
  GOALS_STORAGE_KEY,
  parseStoredActivities,
  parseStoredComparisonHistory,
  parseStoredGoals,
  removeActivityRecord,
  summarizeActivities,
  updateActivityRecord,
} from "@/lib/impact/activity-tracker";
import { DEFAULT_ENVIRONMENTAL_GOALS } from "@/lib/impact/progress-engine";
import { computeRecommendationFingerprint } from "@/lib/personalization/engine";
import {
  DEFAULT_PROACTIVE_STATE,
  INDOOR_SOURCES_STORAGE_KEY,
  parseStoredIndoorSources,
  parseStoredProactiveState,
  PROACTIVE_STORAGE_KEY,
} from "@/lib/personalization/proactive-storage";
import {
  applyProactiveCompletionTransition,
  applyProactiveDismissTransition,
  applyProactiveSnoozeTransition,
  applyProactiveViewTransition,
} from "@/lib/personalization/proactive-engine";
import {
  DEFAULT_FAMILY_PROFILE,
  DEFAULT_LOCATION,
  migratePersistedProfile,
  resolvePreferredProfileLocation,
} from "@/lib/personalization/profile-storage";
import {
  familyProfileSchema,
  geoLocationSchema,
  localeSchema,
  themeModeSchema,
} from "@/lib/schemas";
import type {
  ActivityLogRecord,
  ActivitySummary,
  ActivityType,
  CommuteDistanceBasis,
  CommuteMode,
  EnvironmentalGoalsConfig,
  FamilyProfile,
  GeoLocation,
  IndoorPollutionSourceKey,
  Locale,
  ProactiveBaselineSnapshot,
  ProactivePersistedState,
  ProactiveRecommendation,
  ThemeMode,
  TransportComparisonHistoryRecord,
} from "@/types/domain";

const STORAGE_KEYS = {
  locale: "vayuwise.locale.v1",
  theme: "vayuwise.theme.v1",
  cityId: "vayuwise.cityId.v1",
  selectedLocation: "vayuwise.selectedLocation.v1",
  recentLocations: "vayuwise.recentLocations.v1",
  profile: "vayuwise.profile.v1",
  activities: ACTIVITY_STORAGE_KEY,
  comparisons: COMPARISON_HISTORY_STORAGE_KEY,
  goals: GOALS_STORAGE_KEY,
  proactive: PROACTIVE_STORAGE_KEY,
  indoorSources: INDOOR_SOURCES_STORAGE_KEY,
} as const;

export { DEFAULT_FAMILY_PROFILE, DEFAULT_LOCATION };

interface PersistedSnapshot {
  locale: Locale;
  theme: ThemeMode;
  selectedCityId: string;
  selectedLocation: GeoLocation;
  recentLocations: GeoLocation[];
  profile: FamilyProfile;
  hasSavedProfile: boolean;
  activities: ActivityLogRecord[];
  comparisonHistory: TransportComparisonHistoryRecord[];
  goals: EnvironmentalGoalsConfig;
  proactiveState: ProactivePersistedState;
  storedIndoorSources: IndoorPollutionSourceKey[] | null;
}

const DEFAULT_SNAPSHOT: PersistedSnapshot = {
  locale: "en",
  theme: "dark",
  selectedCityId: DEFAULT_DEMO_CITY_ID,
  selectedLocation: DEFAULT_LOCATION,
  recentLocations: [...DEMO_LOCATIONS.slice(0, 4)],
  profile: DEFAULT_FAMILY_PROFILE,
  hasSavedProfile: false,
  activities: [],
  comparisonHistory: [],
  goals: DEFAULT_ENVIRONMENTAL_GOALS,
  proactiveState: DEFAULT_PROACTIVE_STATE,
  storedIndoorSources: null,
};

let cachedRawState: string | null = null;
let cachedSnapshot: PersistedSnapshot = DEFAULT_SNAPSHOT;
const storeListeners = new Set<() => void>();

function emitStoreChange() {
  for (const listener of storeListeners) {
    listener();
  }
}

function readSnapshot(): PersistedSnapshot {
  if (typeof window === "undefined") return DEFAULT_SNAPSHOT;

  try {
    const rawLocale = window.localStorage.getItem(STORAGE_KEYS.locale);
    const rawTheme = window.localStorage.getItem(STORAGE_KEYS.theme);
    const rawCity = window.localStorage.getItem(STORAGE_KEYS.cityId);
    const rawLocation = window.localStorage.getItem(STORAGE_KEYS.selectedLocation);
    const rawRecent = window.localStorage.getItem(STORAGE_KEYS.recentLocations);
    const rawProfile = window.localStorage.getItem(STORAGE_KEYS.profile);
    const rawActivities = window.localStorage.getItem(STORAGE_KEYS.activities);
    const rawComparisons = window.localStorage.getItem(STORAGE_KEYS.comparisons);
    const rawGoals = window.localStorage.getItem(STORAGE_KEYS.goals);
    const rawProactive = window.localStorage.getItem(STORAGE_KEYS.proactive);
    const rawIndoorSources = window.localStorage.getItem(STORAGE_KEYS.indoorSources);

    const combined = `${rawLocale ?? ""}|${rawTheme ?? ""}|${rawCity ?? ""}|${rawLocation ?? ""}|${rawRecent ?? ""}|${rawProfile ?? ""}|${rawActivities ?? ""}|${rawComparisons ?? ""}|${rawGoals ?? ""}|${rawProactive ?? ""}|${rawIndoorSources ?? ""}`;
    if (combined === cachedRawState) {
      return cachedSnapshot;
    }

    const parsedLocale = localeSchema.safeParse(rawLocale);
    const parsedTheme = themeModeSchema.safeParse(rawTheme);

    let selectedLocation = rawCity
      ? getDemoLocationById(rawCity)
      : DEFAULT_LOCATION;
    if (rawLocation) {
      try {
        const jsonLoc: unknown = JSON.parse(rawLocation);
        const valLoc = geoLocationSchema.safeParse(jsonLoc);
        if (valLoc.success) {
          selectedLocation = valLoc.data;
        }
      } catch {
        // Malformed location JSON safely ignored; fall back cleanly
      }
    }

    let recentLocations: GeoLocation[] = [...DEMO_LOCATIONS.slice(0, 4)];
    if (rawRecent) {
      try {
        const jsonRecent: unknown = JSON.parse(rawRecent);
        if (Array.isArray(jsonRecent)) {
          const validItems = jsonRecent
            .map((item) => geoLocationSchema.safeParse(item))
            .filter((res) => res.success)
            .map((res) => res.data);
          if (validItems.length > 0) {
            recentLocations = validItems;
          }
        }
      } catch {
        // Malformed recent list safely ignored
      }
    }

    let parsedProfile = DEFAULT_FAMILY_PROFILE;
    let hasSavedProfile = false;
    if (rawProfile) {
      try {
        const json: unknown = JSON.parse(rawProfile);
        const migration = migratePersistedProfile(json, DEFAULT_FAMILY_PROFILE);
        parsedProfile = migration.profile;
        hasSavedProfile =
          migration.valid && migration.profile.storageConsentAccepted === true;
      } catch {
        parsedProfile = DEFAULT_FAMILY_PROFILE;
        hasSavedProfile = false;
      }
    }

    const activities = parseStoredActivities(rawActivities);
    const comparisonHistory = parseStoredComparisonHistory(rawComparisons);
    const goals = parseStoredGoals(rawGoals, DEFAULT_ENVIRONMENTAL_GOALS);
    const proactiveState = parseStoredProactiveState(rawProactive);
    const storedIndoorSources = parseStoredIndoorSources(rawIndoorSources);

    cachedRawState = combined;
    cachedSnapshot = {
      locale: parsedLocale.success ? parsedLocale.data : "en",
      theme: parsedTheme.success ? parsedTheme.data : "dark",
      selectedCityId: rawCity || selectedLocation.id || DEFAULT_DEMO_CITY_ID,
      selectedLocation,
      recentLocations,
      profile: parsedProfile,
      hasSavedProfile,
      activities,
      comparisonHistory,
      goals,
      proactiveState,
      storedIndoorSources,
    };
    return cachedSnapshot;
  } catch {
    return DEFAULT_SNAPSHOT;
  }
}

function subscribeStore(listener: () => void) {
  storeListeners.add(listener);
  if (typeof window !== "undefined") {
    window.addEventListener("storage", listener);
  }
  return () => {
    storeListeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", listener);
    }
  };
}

export interface ToastMessage {
  id: string;
  title: string;
  tone?: "success" | "info";
}

interface AppPreferencesContextValue {
  locale: Locale;
  theme: ThemeMode;
  selectedCityId: string;
  selectedLocation: GeoLocation;
  recentLocations: GeoLocation[];
  profile: FamilyProfile;
  hasSavedProfile: boolean;
  activities: ActivityLogRecord[];
  comparisonHistory: TransportComparisonHistoryRecord[];
  goals: EnvironmentalGoalsConfig;
  proactiveState: ProactivePersistedState;
  storedIndoorSources: IndoorPollutionSourceKey[] | null;
  clientNow: Date | null;
  activitySummary: ActivitySummary;
  recommendationFingerprint: string;
  dict: AppDictionary;
  phase04Dict: Phase04Dictionary;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setSelectedCityId: (cityId: string) => void;
  selectLocation: (
    location: GeoLocation,
    options?: { persistPreference?: boolean }
  ) => void;
  saveProfile: (next: FamilyProfile) => boolean;
  resetProfile: () => void;
  deleteAllLocalData: () => void;
  logActivity: (input: {
    activityType: ActivityType;
    title: string;
    dedupeKey: string;
    completedAtIso?: string;
    baselineMode?: CommuteMode;
    alternativeMode?: CommuteMode;
    distanceKm?: number;
    distanceBasis?: CommuteDistanceBasis;
    occupancy?: number;
    notes?: string;
  }) => { added: boolean; duplicateReason?: string };
  editActivity: (
    id: string,
    patch: { title?: string; distanceKm?: number; notes?: string }
  ) => void;
  deleteActivity: (id: string) => void;
  clearActivities: () => void;
  saveComparisonHistoryRecord: (
    record: Omit<TransportComparisonHistoryRecord, "id" | "createdAtIso">
  ) => void;
  clearComparisonHistory: () => void;
  saveGoals: (next: EnvironmentalGoalsConfig) => boolean;
  resetGoals: () => void;
  saveIndoorSources: (sources: IndoorPollutionSourceKey[]) => void;
  markProactiveViewed: (recommendations: ProactiveRecommendation[]) => void;
  completeProactiveRecommendation: (
    rec: ProactiveRecommendation,
    nextBaseline?: ProactiveBaselineSnapshot | null
  ) => { addedActivity: boolean };
  dismissProactiveRecommendation: (
    rec: ProactiveRecommendation,
    nextBaseline?: ProactiveBaselineSnapshot | null
  ) => void;
  snoozeProactiveRecommendation: (
    rec: ProactiveRecommendation,
    hours?: number
  ) => void;
  recordProactiveBaseline: (baseline: ProactiveBaselineSnapshot | null) => void;
  resetProactiveHistory: () => void;
  addToast: (title: string, tone?: ToastMessage["tone"]) => void;
}

const AppPreferencesContext = createContext<AppPreferencesContextValue | null>(
  null
);

export function AppProviders({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(
    subscribeStore,
    readSnapshot,
    () => DEFAULT_SNAPSHOT
  );
  const [ephemeralLocation, setEphemeralLocation] =
    useState<GeoLocation | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [clientNow, setClientNow] = useState<Date | null>(null);

  const activeLocation = ephemeralLocation ?? snapshot.selectedLocation;

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      setClientNow(new Date());
    });
    const root = document.documentElement;
    root.classList.toggle("dark", snapshot.theme === "dark");
    root.lang = snapshot.locale;
    return () => window.cancelAnimationFrame(rafId);
  }, [snapshot.theme, snapshot.locale]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const addToast = useCallback(
    (title: string, tone: ToastMessage["tone"] = "success") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-2), { id, title, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
    },
    []
  );

  const setLocale = useCallback((nextLocale: Locale) => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.locale, nextLocale);
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(snapshot.locale === "en" ? "hi" : "en");
  }, [setLocale, snapshot.locale]);

  const setTheme = useCallback((nextTheme: ThemeMode) => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.theme, nextTheme);
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(snapshot.theme === "light" ? "dark" : "light");
  }, [setTheme, snapshot.theme]);

  const selectLocation = useCallback(
    (
      location: GeoLocation,
      options: { persistPreference?: boolean } = { persistPreference: true }
    ) => {
      const shouldPersist = options.persistPreference !== false && !location.isCurrentCoordinates;
      if (!shouldPersist) {
        setEphemeralLocation(location);
        return;
      }

      setEphemeralLocation(null);
      try {
        window.localStorage.setItem(STORAGE_KEYS.cityId, location.id);
        window.localStorage.setItem(
          STORAGE_KEYS.selectedLocation,
          JSON.stringify(location)
        );
        const deduped = [
          location,
          ...snapshot.recentLocations.filter((c) => c.id !== location.id),
        ].slice(0, 6);
        window.localStorage.setItem(
          STORAGE_KEYS.recentLocations,
          JSON.stringify(deduped)
        );
      } catch {
        // ignore storage quota failures
      }
      emitStoreChange();
    },
    [snapshot.recentLocations]
  );

  const setSelectedCityId = useCallback(
    (cityId: string) => {
      const preset = getDemoLocationById(cityId);
      selectLocation(preset, { persistPreference: true });
    },
    [selectLocation]
  );

  const saveProfile = useCallback((next: FamilyProfile): boolean => {
    const normalized = migratePersistedProfile(next, DEFAULT_FAMILY_PROFILE).profile;
    const validated = familyProfileSchema.parse(normalized);
    if (validated.storageConsentAccepted !== true) {
      return false;
    }
    const stamped: FamilyProfile = {
      ...validated,
      profileUpdatedAtIso: new Date().toISOString(),
    };
    const resolvedLocation = resolvePreferredProfileLocation(
      stamped,
      stamped.selectedLocation ?? DEFAULT_LOCATION
    );
    setEphemeralLocation(null);
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.profile,
        JSON.stringify(stamped)
      );
      if (stamped.preferredForecastLocation !== "custom") {
        window.localStorage.setItem(STORAGE_KEYS.cityId, resolvedLocation.id);
        window.localStorage.setItem(
          STORAGE_KEYS.selectedLocation,
          JSON.stringify(resolvedLocation)
        );
      } else if (stamped.selectedLocation) {
        window.localStorage.setItem(
          STORAGE_KEYS.cityId,
          stamped.selectedLocation.id
        );
        window.localStorage.setItem(
          STORAGE_KEYS.selectedLocation,
          JSON.stringify(stamped.selectedLocation)
        );
      } else if (stamped.cityId) {
        const loc = getDemoLocationById(stamped.cityId);
        window.localStorage.setItem(STORAGE_KEYS.cityId, loc.id);
        window.localStorage.setItem(
          STORAGE_KEYS.selectedLocation,
          JSON.stringify(loc)
        );
      }
      window.localStorage.setItem(
        STORAGE_KEYS.locale,
        stamped.preferredLocale
      );
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
    return true;
  }, []);

  const resetProfile = useCallback(() => {
    setEphemeralLocation(null);
    cachedRawState = null;
    cachedSnapshot = DEFAULT_SNAPSHOT;
    try {
      window.localStorage.removeItem(STORAGE_KEYS.profile);
      window.localStorage.removeItem(STORAGE_KEYS.cityId);
      window.localStorage.removeItem(STORAGE_KEYS.selectedLocation);
      window.localStorage.removeItem(STORAGE_KEYS.proactive);
      window.localStorage.removeItem(STORAGE_KEYS.indoorSources);
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const deleteAllLocalData = useCallback(() => {
    setEphemeralLocation(null);
    cachedRawState = null;
    cachedSnapshot = DEFAULT_SNAPSHOT;
    try {
      window.localStorage.removeItem(STORAGE_KEYS.profile);
      window.localStorage.removeItem(STORAGE_KEYS.activities);
      window.localStorage.removeItem(STORAGE_KEYS.comparisons);
      window.localStorage.removeItem(STORAGE_KEYS.goals);
      window.localStorage.removeItem(STORAGE_KEYS.proactive);
      window.localStorage.removeItem(STORAGE_KEYS.indoorSources);
      window.localStorage.removeItem(STORAGE_KEYS.recentLocations);
      window.localStorage.removeItem(STORAGE_KEYS.cityId);
      window.localStorage.removeItem(STORAGE_KEYS.selectedLocation);
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const persistActivities = useCallback((next: ActivityLogRecord[]) => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.activities, JSON.stringify(next));
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const logActivity = useCallback(
    (input: {
      activityType: ActivityType;
      title: string;
      dedupeKey: string;
      completedAtIso?: string;
      baselineMode?: CommuteMode;
      alternativeMode?: CommuteMode;
      distanceKm?: number;
      distanceBasis?: CommuteDistanceBasis;
      occupancy?: number;
      notes?: string;
    }) => {
      const outcome = addActivityRecord(snapshot.activities, input);
      if (outcome.added) {
        persistActivities(outcome.records);
      }
      return {
        added: outcome.added,
        duplicateReason: outcome.duplicateReason,
      };
    },
    [snapshot.activities, persistActivities]
  );

  const editActivity = useCallback(
    (id: string, patch: { title?: string; distanceKm?: number; notes?: string }) => {
      const updated = updateActivityRecord(snapshot.activities, id, patch);
      persistActivities(updated);
    },
    [snapshot.activities, persistActivities]
  );

  const deleteActivity = useCallback(
    (id: string) => {
      persistActivities(removeActivityRecord(snapshot.activities, id));
    },
    [snapshot.activities, persistActivities]
  );

  const clearActivities = useCallback(() => {
    try {
      window.localStorage.removeItem(STORAGE_KEYS.activities);
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const saveComparisonHistoryRecord = useCallback(
    (record: Omit<TransportComparisonHistoryRecord, "id" | "createdAtIso">) => {
      const full: TransportComparisonHistoryRecord = {
        ...record,
        id: `cmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAtIso: new Date().toISOString(),
      };
      const next = [full, ...snapshot.comparisonHistory].slice(0, 20);
      try {
        window.localStorage.setItem(STORAGE_KEYS.comparisons, JSON.stringify(next));
      } catch {
        // ignore storage quota failures
      }
      emitStoreChange();
    },
    [snapshot.comparisonHistory]
  );

  const clearComparisonHistory = useCallback(() => {
    try {
      window.localStorage.removeItem(STORAGE_KEYS.comparisons);
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const saveGoals = useCallback((next: EnvironmentalGoalsConfig): boolean => {
    const parsed = environmentalGoalsSchema.safeParse(next);
    if (!parsed.success || parsed.data.goalsConsentAccepted !== true) {
      return false;
    }
    const stamped: EnvironmentalGoalsConfig = {
      ...parsed.data,
      updatedAtIso: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem(STORAGE_KEYS.goals, JSON.stringify(stamped));
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
    return true;
  }, []);

  const resetGoals = useCallback(() => {
    try {
      window.localStorage.removeItem(STORAGE_KEYS.goals);
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const persistProactiveState = useCallback((next: ProactivePersistedState) => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.proactive, JSON.stringify(next));
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const saveIndoorSources = useCallback((sources: IndoorPollutionSourceKey[]) => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.indoorSources,
        JSON.stringify({ version: 1, sources })
      );
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const markProactiveViewed = useCallback(
    (recommendations: ProactiveRecommendation[]) => {
      if (recommendations.length === 0) return;
      const nowIso = new Date().toISOString();
      const next = applyProactiveViewTransition(
        snapshot.proactiveState,
        recommendations,
        nowIso
      );
      if (next !== snapshot.proactiveState) {
        persistProactiveState(next);
      }
    },
    [snapshot.proactiveState, persistProactiveState]
  );

  const completeProactiveRecommendation = useCallback(
    (
      rec: ProactiveRecommendation,
      nextBaseline?: ProactiveBaselineSnapshot | null
    ) => {
      const nowIso = new Date().toISOString();
      let nextState = applyProactiveCompletionTransition(
        snapshot.proactiveState,
        rec,
        nowIso
      );
      if (rec.category === "forecast_change" && nextBaseline) {
        nextState = { ...nextState, lastBaseline: nextBaseline };
      }
      persistProactiveState(nextState);

      let addedActivity = false;
      if (rec.associatedActivityType && rec.associatedDedupeKey) {
        const outcome = addActivityRecord(snapshot.activities, {
          activityType: rec.associatedActivityType,
          title: rec.title,
          dedupeKey: rec.associatedDedupeKey,
          completedAtIso: nowIso,
          baselineMode: rec.commuteMeta?.baselineMode,
          alternativeMode: rec.commuteMeta?.alternativeMode,
          distanceKm: rec.commuteMeta?.distanceKm,
          distanceBasis: rec.commuteMeta?.distanceBasis,
          occupancy: rec.commuteMeta?.occupancy,
        });
        if (outcome.added) {
          persistActivities(outcome.records);
          addedActivity = true;
        }
      }
      return { addedActivity };
    },
    [snapshot.proactiveState, snapshot.activities, persistProactiveState, persistActivities]
  );

  const dismissProactiveRecommendation = useCallback(
    (
      rec: ProactiveRecommendation,
      nextBaseline?: ProactiveBaselineSnapshot | null
    ) => {
      let nextState = applyProactiveDismissTransition(
        snapshot.proactiveState,
        rec,
        Date.now()
      );
      if (rec.category === "forecast_change" && nextBaseline) {
        nextState = { ...nextState, lastBaseline: nextBaseline };
      }
      persistProactiveState(nextState);
    },
    [snapshot.proactiveState, persistProactiveState]
  );

  const snoozeProactiveRecommendation = useCallback(
    (rec: ProactiveRecommendation, hours?: number) => {
      const nextState = applyProactiveSnoozeTransition(
        snapshot.proactiveState,
        rec,
        Date.now(),
        hours
      );
      persistProactiveState(nextState);
    },
    [snapshot.proactiveState, persistProactiveState]
  );

  const recordProactiveBaseline = useCallback(
    (baseline: ProactiveBaselineSnapshot | null) => {
      if (!baseline) return;
      const existing = snapshot.proactiveState.lastBaseline;
      if (existing && existing.locationId === baseline.locationId) {
        return;
      }
      persistProactiveState({
        ...snapshot.proactiveState,
        lastBaseline: baseline,
      });
    },
    [snapshot.proactiveState, persistProactiveState]
  );

  const resetProactiveHistory = useCallback(() => {
    try {
      window.localStorage.removeItem(STORAGE_KEYS.proactive);
    } catch {
      // ignore storage quota failures
    }
    emitStoreChange();
  }, []);

  const activitySummary = useMemo(
    () => summarizeActivities(snapshot.activities, clientNow),
    [snapshot.activities, clientNow]
  );

  const recommendationFingerprint = useMemo(
    () =>
      computeRecommendationFingerprint(
        activeLocation,
        snapshot.profile,
        snapshot.locale
      ),
    [activeLocation, snapshot.profile, snapshot.locale]
  );

  const value = useMemo<AppPreferencesContextValue>(
    () => ({
      locale: snapshot.locale,
      theme: snapshot.theme,
      selectedCityId: activeLocation.id,
      selectedLocation: activeLocation,
      recentLocations: snapshot.recentLocations,
      profile: snapshot.profile,
      hasSavedProfile: snapshot.hasSavedProfile,
      activities: snapshot.activities,
      comparisonHistory: snapshot.comparisonHistory,
      goals: snapshot.goals,
      proactiveState: snapshot.proactiveState,
      storedIndoorSources: snapshot.storedIndoorSources,
      clientNow,
      activitySummary,
      recommendationFingerprint,
      dict: APP_DICTIONARY[snapshot.locale],
      phase04Dict: PHASE04_DICTIONARY[snapshot.locale],
      setLocale,
      toggleLocale,
      setTheme,
      toggleTheme,
      setSelectedCityId,
      selectLocation,
      saveProfile,
      resetProfile,
      deleteAllLocalData,
      logActivity,
      editActivity,
      deleteActivity,
      clearActivities,
      saveComparisonHistoryRecord,
      clearComparisonHistory,
      saveGoals,
      resetGoals,
      saveIndoorSources,
      markProactiveViewed,
      completeProactiveRecommendation,
      dismissProactiveRecommendation,
      snoozeProactiveRecommendation,
      recordProactiveBaseline,
      resetProactiveHistory,
      addToast,
    }),
    [
      snapshot,
      activeLocation,
      clientNow,
      activitySummary,
      recommendationFingerprint,
      setLocale,
      toggleLocale,
      setTheme,
      toggleTheme,
      setSelectedCityId,
      selectLocation,
      saveProfile,
      resetProfile,
      deleteAllLocalData,
      logActivity,
      editActivity,
      deleteActivity,
      clearActivities,
      saveComparisonHistoryRecord,
      clearComparisonHistory,
      saveGoals,
      resetGoals,
      saveIndoorSources,
      markProactiveViewed,
      completeProactiveRecommendation,
      dismissProactiveRecommendation,
      snoozeProactiveRecommendation,
      recordProactiveBaseline,
      resetProactiveHistory,
      addToast,
    ]
  );

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <AppPreferencesContext.Provider value={value}>
          <PwaAndOfflineBar locale={snapshot.locale} />
          {children}
          <div
            aria-live="polite"
            aria-atomic="true"
            className="print:hidden pointer-events-none fixed right-4 bottom-20 left-4 z-50 flex flex-col gap-2 sm:left-auto sm:w-full sm:max-w-sm lg:bottom-4"
          >
            {toasts.map((toast) => (
              <div
                key={toast.id}
                role="status"
                className="pointer-events-auto flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm text-card-foreground shadow-lg"
              >
                <div className="flex items-center gap-2.5">
                  {toast.tone === "info" ? (
                    <Info className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="size-4 shrink-0 text-emerald-500" aria-hidden="true" />
                  )}
                  <span>{toast.title}</span>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Dismiss notification"
                  className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </AppPreferencesContext.Provider>
      </TooltipProvider>
    </MotionConfig>
  );
}

export function useAppPreferences(): AppPreferencesContextValue {
  const ctx = useContext(AppPreferencesContext);
  if (!ctx) {
    throw new Error("useAppPreferences must be used inside <AppProviders />");
  }
  return ctx;
}
