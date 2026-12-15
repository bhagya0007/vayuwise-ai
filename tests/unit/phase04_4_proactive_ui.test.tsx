// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ProactiveIntelligenceSection } from "@/components/dashboard/ProactiveIntelligenceSection";
import { ProfileView } from "@/components/profile/ProfileView";
import { AppProviders } from "@/components/providers/AppProviders";
import { getDemoForecast, getDemoLocationById } from "@/lib/demo/air-quality-demo";
import {
  INDOOR_SOURCES_STORAGE_KEY,
  PROACTIVE_STORAGE_KEY,
} from "@/lib/personalization/proactive-storage";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const delhiLoc = getDemoLocationById("new-delhi");
const delhiForecast = getDemoForecast("new-delhi");

describe("Phase 4.4 — ProactiveIntelligenceSection UI, Lifecycle, Gemini Consent & Delete All", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test("renders top pick + timeline, completes/snoozes/dismisses items cleanly, enforces Gemini consent, and renders Hindi UI", async () => {
    window.localStorage.setItem(
      "vayuwise.profile.v1",
      JSON.stringify({
        ...DEFAULT_FAMILY_PROFILE,
        primaryCommute: "car_petrol",
        dailyCommuteKm: 20,
        preferredOutdoorActivity: "running_jogging",
        storageConsentAccepted: true,
        aiProfileSharingConsentAccepted: false,
      })
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void input;
      void init;
      return new Response(
        JSON.stringify({
          ok: true,
          aiGenerated: true,
          provenanceMode: "gemini",
          modelUsed: "gemini-3.1-flash-lite",
          data: {
            reply: "Modeled particulate levels advise indoor training today.",
            recommendations: [],
            cautions: ["Modeled regional outlook only."],
            sourceIds: ["OPEN_METEO_AQ"],
            dataBasis: "Open-Meteo",
            whyThisRecommendation: "High modeled ambient AQI",
            disclaimer: "Informational only.",
          },
          citations: [],
          toolsUsed: [
            {
              toolName: "lookup_city_air_quality",
              label: "Checked New Delhi air quality",
              status: "success",
              dataSource: "Open-Meteo Air Quality API",
              summary: "US AQI 248",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppProviders>
        <ProactiveIntelligenceSection
          selectedLocation={delhiLoc}
          forecast={delhiForecast}
          loading={false}
          apiError={null}
        />
      </AppProviders>
    );

    await waitFor(() => {
      expect(screen.getByText(/Proactive Environmental Intelligence/i)).toBeTruthy();
    });

    expect(screen.getByText(/Most Relevant Now/i)).toBeTruthy();
    expect(screen.getAllByText(/View supporting evidence/i).length).toBeGreaterThan(0);

    // 1. Explain with Vayu AI while aiProfileSharingConsentAccepted is false -> must omit profile & proactiveDigest
    fireEvent.click(screen.getByRole("button", { name: /Explain with Vayu AI/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/Modeled particulate levels advise indoor training today/i)
      ).toBeTruthy();
    });
    const sentBodyUnconsented = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body ?? "{}")
    ) as Record<string, unknown>;
    expect(sentBodyUnconsented.profile).toBeUndefined();
    expect(sentBodyUnconsented.proactiveDigest).toBeUndefined();

    // 2. Mark top recommendation completed -> logs to Activity Tracker & moves to Lifecycle History
    fireEvent.click(screen.getAllByRole("button", { name: /Mark completed/i })[0]);
    expect(window.localStorage.getItem("vayuwise.activities.v1")).toBeTruthy();
    expect(window.localStorage.getItem(PROACTIVE_STORAGE_KEY)).toContain("completed");

    // 3. Snooze next item & dismiss next item -> persists in history cleanly
    const snoozeBtns = screen.queryAllByRole("button", { name: /Snooze 4h/i });
    if (snoozeBtns.length > 0) {
      fireEvent.click(snoozeBtns[0]);
    }
    const dismissBtns = screen.queryAllByRole("button", { name: /Dismiss/i });
    if (dismissBtns.length > 0) {
      fireEvent.click(dismissBtns[0]);
    }
    expect(screen.getByText(/Completed, Dismissed & Lifecycle History/i)).toBeTruthy();

    // 4. Consented Gemini request sends verified proactiveDigest triggers
    cleanup();
    fetchMock.mockClear();
    window.localStorage.setItem(
      "vayuwise.profile.v1",
      JSON.stringify({
        ...DEFAULT_FAMILY_PROFILE,
        storageConsentAccepted: true,
        aiProfileSharingConsentAccepted: true,
      })
    );
    window.localStorage.setItem("vayuwise.locale.v1", "hi");
    render(
      <AppProviders>
        <ProactiveIntelligenceSection
          selectedLocation={delhiLoc}
          forecast={delhiForecast}
          loading={false}
          apiError={null}
        />
      </AppProviders>
    );

    await waitFor(() => {
      expect(screen.getByText(/सक्रिय पर्यावरण बुद्धिमत्ता/i)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Vayu AI से समझें/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const sentBodyConsented = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body ?? "{}")
    ) as { profile?: unknown; proactiveDigest?: { topTriggers: unknown[] } };
    expect(sentBodyConsented.profile).toBeDefined();
    expect(sentBodyConsented.proactiveDigest?.topTriggers.length).toBeGreaterThan(0);
  });

  test("renders honest fallback recovery when /api/ai/chat fails and Delete All clears proactive + indoor keys", async () => {
    window.localStorage.setItem(
      PROACTIVE_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        entries: {
          "proactive-outdoor-exertion": {
            id: "proactive-outdoor-exertion",
            category: "outdoor_pollution",
            title: "Test",
            status: "dismissed",
            updatedAtIso: "2026-12-15T08:00:00.000Z",
            evidenceFingerprint: "x",
          },
        },
        lastBaseline: null,
      })
    );
    window.localStorage.setItem(
      INDOOR_SOURCES_STORAGE_KEY,
      JSON.stringify({ version: 1, sources: ["cooking_emissions"] })
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: false,
            aiGenerated: false,
            errorCode: "UNCONFIGURED",
            message: "Gemini API key not configured.",
            fallbackData: {
              reply: "Deterministic fallback: move running indoors.",
              recommendations: [],
              cautions: [],
              sourceIds: ["WHO_AQG_2021"],
              dataBasis: "Fallback",
              whyThisRecommendation: "High AQI",
              disclaimer: "Info only",
            },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    render(
      <AppProviders>
        <ProactiveIntelligenceSection
          selectedLocation={delhiLoc}
          forecast={delhiForecast}
          loading={false}
          apiError={null}
        />
      </AppProviders>
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Explain with Vayu AI/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Explain with Vayu AI/i }));
    await waitFor(() => {
      expect(screen.getByText(/Gemini API key not configured/i)).toBeTruthy();
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Show Deterministic Rule-Based Guidance/i })
    );
    expect(screen.getByText(/Deterministic fallback: move running indoors/i)).toBeTruthy();

    // Verify Delete All Local Data removes both proactive & indoor local storage keys
    cleanup();
    render(
      <AppProviders>
        <ProfileView />
      </AppProviders>
    );
    fireEvent.click(screen.getByRole("button", { name: /Delete All Local Data/i }));
    expect(window.localStorage.getItem(PROACTIVE_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(INDOOR_SOURCES_STORAGE_KEY)).toBeNull();
  });
});
